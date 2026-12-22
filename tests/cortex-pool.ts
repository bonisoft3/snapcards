import assert from "node:assert/strict";
import { createPlannedWorkerPool } from "@bonisoft3/mecha/packages/machine-test/planned-worker-pool.ts";
import {
	cortexCode,
	cortexCoverage,
	type CortexPreparation,
	type CortexReport,
} from "./cortex-battery.ts";
import { type CortexCase, scenarios } from "./cortex-cases.ts";
import { type CortexPlanOptions, planCortexCases } from "@bonisoft3/mecha/packages/machine-test/cortex-planning.ts";
import { reconcileCortexPlan } from "./cortex-report.ts";

export async function createCortexPool(options: {
	workers: number;
	prepared: CortexPreparation;
	rootImage?: Blob;
	signal?: AbortSignal;
}) {
	const { prepared, workers } = options;
	const code = cortexCode(prepared.identity);
	const pool = await createPlannedWorkerPool<
		{ prepared: CortexPreparation; rootImage?: Blob },
		CortexCase,
		CortexReport
	>({
		url: new URL("./cortex-pool-worker.ts", import.meta.url),
		workers: options.workers,
		init: { prepared, rootImage: options.rootImage },
		signal: options.signal,
	});
	return {
		async run(
			candidates = scenarios,
			options: CortexPlanOptions & {
				signal?: AbortSignal;
			} = {},
		) {
			const planningStarted = performance.now();
			const planned = await planCortexCases(candidates, workers, options);
			const planningMs = performance.now() - planningStarted;
			const started = performance.now();
			const { selected, jobs, reports } = await pool.run(
				candidates,
				planned.plan,
				options,
			);
			const results = new Map(reports.flatMap((report) => {
				assert.equal(report.code, code, "worker ran different Cortex code");
				assert.equal(report.cases.length, report.scenarios.length);
				return report.scenarios.map((scenario, index) =>
					[scenario.id, {
						scenario,
						test: report.cases[index],
					}] as const
				);
			}));
			assert.equal(results.size, selected.length, "pool omitted cases");
			const ordered = selected.map((test) => {
				const result = results.get(test.id);
				assert.ok(result, `pool omitted ${test.id}`);
				return result;
			});
			const cases = ordered.map((result) => result.test);
			const sum = (
				key:
					| "deliveries"
					| "forks"
					| "opens"
					| "checkpoints"
					| "assertions"
					| "oracleQueries"
					| "independentDeliveries"
					| "elapsedMs",
			) => reports.reduce((total, report) => total + report.execution[key], 0);
			const execution = {
				elapsedMs: performance.now() - started,
				deliveries: sum("deliveries"),
				forks: sum("forks"),
				opens: sum("opens"),
				checkpoints: sum("checkpoints"),
				assertions: sum("assertions"),
				oracleQueries: sum("oracleQueries"),
				independentDeliveries: sum("independentDeliveries"),
				workerExecutionMs: sum("elapsedMs"),
				workers,
				jobs: jobs.length,
			};
			reconcileCortexPlan(execution, planned.plan.operations);
			return {
				planning: {
					elapsedMs: planningMs,
					solver: planned.plan.solver,
					...(options.seed !== undefined ? { seed: options.seed } : {}),
					fuelBudget: planned.input.fuelBudget,
					fuel: planned.plan.fuel,
					budget: planned.plan.budget,
					score: planned.plan.score,
					snapshots: planned.plan.snapshots.length,
					workerFuel: planned.plan.workerFuel,
					selected: planned.plan.cases,
					skipped: candidates.filter((test) =>
						!planned.plan.cases.includes(test.id)
					).map((test) => test.id),
					operations: planned.plan.operations,
				},
				version: 1,
				host: "pglite-cortex-pool",
				code,
				rowReports: cortexCoverage(prepared.machines, cases),
				cases,
				scenarios: ordered.map((result) => result.scenario),
				execution,
			};
		},
		close: () => pool.close(),
	};
}
