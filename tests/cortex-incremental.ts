import assert from "node:assert/strict";
import {
	canonicalInput,
	InputReadIndex,
} from "@bonisoft3/mecha/packages/machine-test/input-read-index.ts";
import type { InputRead } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import type { CortexTrace } from "@bonisoft3/mecha/packages/machine-test/cortex-session.ts";
import {
	checkCortexCase,
	type CortexCapturedCase,
	cortexCode,
	cortexCoverage,
	cortexFixture,
	cortexPlanningCost,
	type CortexPreparation,
	type CortexReport,
	validateCortexCases,
} from "./cortex-battery.ts";
import { type CortexCase, sqlOracleCount } from "./cortex-cases.ts";
import { cortexCases } from "./cortex-catalog.ts";
import { planCortexCases } from "@bonisoft3/mecha/packages/machine-test/cortex-planning.ts";
import { executeCortexPlan } from "./cortex-plan-execution.ts";
import { reconcileCortexPlan } from "./cortex-report.ts";

export function cortexRevision(
	prepared: CortexPreparation,
	opaqueRuntime: unknown,
) {
	const copy = structuredClone(prepared);
	const { compiled, ...opaque } = copy.identity;
	return {
		prepared: copy,
		definitions: copy.identity.compiled.cells,
		code: cortexCode(copy.identity),
		compatibility: cortexCode({
			...opaque,
			wrappers: compiled.compatibility,
			opaqueRuntime,
		}),
	};
}
export type CortexRevision = ReturnType<typeof cortexRevision>;
type Entry = CortexCapturedCase & {
	execution: string;
	oracle: string;
	executionCode: string;
	compatibility: string;
	reads: InputRead[];
};
export type CortexValidity = {
	id: string;
	kind: "executed" | "reused" | "rechecked";
	executionCode: string;
	validatedCode: string;
	compatibility: string;
	readKeys: string[];
};
export type CortexIncrementalReport = CortexReport & {
	incremental: {
		reused: number;
		rechecked: number;
		rerun: number;
		fuel: number;
		fuelBudget: number;
		planningMs: number;
		storageBudget: number;
		solver:
			| Awaited<ReturnType<typeof planCortexCases>>["plan"]["solver"]
			| null;
		definitionInvalidated: string[];
		dependencyReadersVisited: number;
		changedInputs: number;
		subscriptionUpdates: number;
		setupMs: number;
		totalMs: number;
		validity: CortexValidity[];
	};
};

export class CortexIncrementalBattery {
	#entries = new Map<string, Entry>();
	#index = new InputReadIndex();
	#closed = false;
	#busy = false;

	constructor(
		private readonly options: {
			storageBudget?: number;
			fuelBudget?: number;
		} = {},
	) {}

	async update(
		revision: CortexRevision,
		candidates: readonly CortexCase[] = cortexCases(revision.prepared.machines),
		budget: { fuelBudget?: number } = {},
	): Promise<CortexIncrementalReport> {
		if (this.#closed) throw new Error("incremental Cortex battery is closed");
		if (this.#busy) {
			throw new Error("incremental Cortex update is already running");
		}
		this.#busy = true;
		try {
			return await this.#update(
				structuredClone(revision),
				structuredClone(candidates),
				budget.fuelBudget ?? this.options.fuelBudget,
			);
		} finally {
			this.#busy = false;
		}
	}

	async #update(
		revision: CortexRevision,
		candidates: readonly CortexCase[],
		requestedFuel?: number,
	): Promise<CortexIncrementalReport> {
		const started = performance.now();
		const capacity = this.options.storageBudget ?? 64;
		assert.ok(
			Number.isInteger(capacity) && capacity >= 0,
			"snapshot capacity must be a nonnegative integer",
		);
		assert.equal(
			cortexCode(revision.prepared.identity),
			revision.code,
			"revision code does not describe its prepared database",
		);
		assert.equal(
			canonicalInput(revision.definitions),
			canonicalInput(revision.prepared.identity.compiled.cells),
			"revision definitions differ from installed compiler inputs",
		);
		validateCortexCases(
			{ traces: revision.prepared.identity.compiled.traces },
			candidates,
		);
		const changes = this.#index.compare(revision.definitions);
		const affected = changes.affected;
		const next = new Map<string, Entry>();
		const rerun: CortexCase[] = [];
		const updated = new Set<string>();
		const validity: CortexValidity[] = [];
		const evidence = (entry: Entry, kind: CortexValidity["kind"]) => {
			validity.push({
				id: entry.id,
				kind,
				executionCode: entry.executionCode,
				validatedCode: revision.code,
				compatibility: revision.compatibility,
				readKeys: [...new Set(entry.reads.map((read) => read.key))].sort(),
			});
		};
		const executionInputs = (scenario: CortexCase) =>
			canonicalInput({
				seed: scenario.seed,
				steps: scenario.steps,
				requires: scenario.requires,
			});
		const oracleInputs = (scenario: CortexCase) =>
			canonicalInput(scenario.assertions);
		let reused = 0, rechecked = 0, setupMs = 0;
		for (const scenario of candidates) {
			const previous = this.#entries.get(scenario.id);
			if (
				!previous || previous.compatibility !== revision.compatibility ||
				previous.execution !== executionInputs(scenario) ||
				affected.has(scenario.id) || sqlOracleCount(scenario) > 0
			) {
				rerun.push(scenario);
				continue;
			}
			if (previous.oracle === oracleInputs(scenario)) {
				next.set(scenario.id, previous);
				evidence(previous, "reused");
				reused++;
				continue;
			}
			// A CEL oracle reads only the retained observations, so a changed
			// predicate is re-evaluated where the case already stands; the
			// database and its replay are for changed inputs.
			const entry: Entry = {
				...previous,
				checked: await checkCortexCase(
					{ code: revision.code },
					scenario,
					previous.checked.test.steps,
					previous.checked.test.initial,
				),
				oracle: oracleInputs(scenario),
			};
			next.set(scenario.id, entry);
			evidence(entry, "rechecked");
			rechecked++;
		}
		const fuelBudget = requestedFuel ??
			candidates.reduce(
				(sum, scenario) => sum + cortexPlanningCost(scenario),
				0,
			);
		assert.ok(
			Number.isInteger(fuelBudget) && fuelBudget >= 0,
			"fuel budget must be a nonnegative integer",
		);
		const planningStarted = performance.now();
		const planned = rerun.length
			? await planCortexCases(rerun, 1, {
				fuelBudget,
				storageBudget: capacity,
			})
			: undefined;
		const planningMs = performance.now() - planningStarted;
		assert.ok(
			(planned?.plan.fuel ?? 0) <= fuelBudget,
			"planned work exceeds the update fuel budget",
		);

		let execution: CortexReport["execution"] = {
			elapsedMs: 0,
			deliveries: 0,
			forks: 0,
			opens: 0,
			checkpoints: 0,
			assertions: 0,
			oracleQueries: 0,
			independentDeliveries: 0,
		};
		if (rerun.length) {
			const setupStarted = performance.now();
			const fixture = await cortexFixture(revision.prepared);
			setupMs = performance.now() - setupStarted;
			try {
				const byId = new Map(rerun.map((scenario) => [scenario.id, scenario]));
				const result = await executeCortexPlan(
					fixture,
					{
						candidates: rerun,
						groups: planned!.plan.workers.flatMap((worker) => worker.groups),
					},
					{
						capture: (captured) => {
							const scenario = byId.get(captured.id);
							assert.ok(scenario, "executor captured an unrequested case");
							assert.ok(
								!next.has(captured.id),
								"executor captured a case twice",
							);
							const reads = captured.checked.test.steps.flatMap((step) => {
								assert.ok(
									step.outcome.reads,
									"Cortex step did not provide explicit input receipts",
								);
								return step.outcome.reads;
							});
							const entry: Entry = {
								...captured,
								execution: executionInputs(scenario),
								oracle: oracleInputs(scenario),
								reads,
								executionCode: revision.code,
								compatibility: revision.compatibility,
							};
							next.set(captured.id, entry);
							updated.add(captured.id);
							evidence(entry, "executed");
						},
					},
				);
				execution = result.execution;
				reconcileCortexPlan(execution, planned!.plan.operations);
			} finally {
				await fixture.session.close();
			}
		}
		assert.equal(
			next.size,
			candidates.length,
			"executor did not retain every requested case",
		);
		const cases = candidates.map((scenario) => ({
			...next.get(scenario.id)!.checked.test,
			code: revision.code,
		}));
		for (const test of cases) {
			for (const step of test.steps) {
				for (const trace of step.outcome.trace as CortexTrace[]) {
					assert.ok(
						revision.prepared.identity.compiled.traces.some((declared) =>
							declared.machine === trace.machine &&
							declared.state === trace.state &&
							declared.key === trace.key && declared.index === trace.index &&
							declared.to === trace.to
						),
						"retained trace is not declared by the current compiler",
					);
				}
			}
		}
		const report: CortexIncrementalReport = {
			version: 1,
			host: "pglite-cortex",
			code: revision.code,
			cases,
			scenarios: candidates.map((scenario) =>
				next.get(scenario.id)!.checked.scenario
			),
			rowReports: cortexCoverage(revision.prepared.machines, cases),
			execution: {
				...execution,
				independentDeliveries: candidates.reduce(
					(sum, scenario) => sum + scenario.seed.length + scenario.steps.length,
					0,
				),
			},
			incremental: {
				reused,
				rechecked,
				rerun: rerun.length,
				fuel: planned?.plan.fuel ?? 0,
				fuelBudget,
				planningMs,
				storageBudget: capacity,
				solver: planned?.plan.solver ?? null,
				definitionInvalidated: candidates.filter((scenario) =>
					affected.has(scenario.id)
				).map((scenario) => scenario.id),
				dependencyReadersVisited: changes.readersVisited,
				changedInputs: changes.changedKeys.length,
				subscriptionUpdates: updated.size,
				setupMs,
				totalMs: 0,
				validity: candidates.map((scenario) =>
					validity.find((entry) => entry.id === scenario.id)!
				),
			},
		};
		this.#index.commit(
			revision.definitions,
			[...updated].map((id) => ({ id, reads: next.get(id)!.reads })),
			[...this.#entries.keys()].filter((id) => !next.has(id)),
		);
		this.#entries = next;
		const result = structuredClone(report);
		result.incremental.totalMs = performance.now() - started;
		return result;
	}

	close(): void {
		if (this.#closed) {
			throw new Error("incremental Cortex battery is already closed");
		}
		if (this.#busy) {
			throw new Error("cannot close an active incremental Cortex update");
		}
		this.#closed = true;
		this.#entries.clear();
		this.#index.clear();
	}
}
