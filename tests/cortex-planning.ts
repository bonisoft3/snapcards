import type { NativeZ3Executable } from "@bonisoft3/mecha/packages/machine-test/native-execution-planner.ts";
import assert from "node:assert/strict";
import type { ExecutionPlanInput } from "@bonisoft3/mecha/packages/machine-test/execution-planner.ts";
import {
	type ExecutionBudget,
} from "@bonisoft3/mecha/packages/machine-test/budgeted-execution-planner.ts";
import {
	type ExecutionSolverProvenance,
	planSolverExecution,
	type SolverExecutionPlan,
} from "@bonisoft3/mecha/packages/machine-test/solver-execution-planner.ts";
import { type CortexCase, cortexStepFuel } from "./cortex-cases.ts";

export type CortexSolverProvenance = ExecutionSolverProvenance;
type CortexExecutionPlan = SolverExecutionPlan & { budget?: ExecutionBudget };
export type CortexPlanOptions = {
	executable?: NativeZ3Executable;
	fuelBudget?: number;
	generatedFuelBudget?: number;
	budgetedPoolLimit?: number;
	seed?: string;
	requiredCases?: readonly string[];
	storageBudget?: number;
};

export function cortexPlanInput(
	candidates: readonly CortexCase[],
	workers: number,
	options: CortexPlanOptions = {},
): ExecutionPlanInput {
	if (options.generatedFuelBudget !== undefined) {
		if (options.fuelBudget !== undefined) {
			throw new Error(
				"generated fuel budget and total fuel budget are mutually exclusive",
			);
		}
		if (
			!Number.isSafeInteger(options.generatedFuelBudget) ||
			options.generatedFuelBudget < 0
		) {
			throw new Error("invalid generated fuel budget");
		}
	}
	const required = new Set(
		options.requiredCases ?? candidates.map((test) => test.id),
	);
	for (const id of required) {
		assert.ok(
			candidates.some((test) => test.id === id),
			`unknown required case ${id}`,
		);
	}
	const resources = {
		openFuel: 20,
		checkpointFuel: 1,
		checkpointSize: 1,
		storageBudget: options.storageBudget ?? 64,
	};
	const obligations = new Map<
		string,
		{ id: string; weight: number; required: boolean }
	>();
	const cases = candidates.map((test) => {
		const own = `case:${test.id}`;
		obligations.set(own, {
			id: own,
			weight: 1,
			required: required.has(test.id),
		});
		const oracleIds = test.assertions.map((oracle) =>
			`oracle:${test.id}:${oracle.id}`
		);
		const covers = [
			own,
			...test.requires.map((requirement) =>
				`trace:${JSON.stringify(requirement)}`
			),
		];
		for (const id of covers.slice(1)) {
			obligations.set(id, { id, weight: 8, required: false });
		}
		for (const id of oracleIds) {
			obligations.set(id, { id, weight: 1, required: required.has(test.id) });
		}
		covers.push(...oracleIds);
		return {
			id: test.id,
			steps: [...test.seed, ...test.steps].map((step) => ({
				key: JSON.stringify(step),
				fuel: cortexStepFuel(step),
			})),
			covers,
			checkFuel: test.assertions.length + test.requires.length,
		};
	});
	return {
		cases,
		obligations: [...obligations.values()],
		resources,
		workers,
		objective: "fuel",
		...(options.generatedFuelBudget !== undefined
			? { requiredCases: [...required] }
			: {}),
		fuelBudget: options.fuelBudget ??
			cases.reduce(
				(sum, test) =>
					sum + resources.openFuel + test.checkFuel +
					test.steps.reduce((n, step) => n + step.fuel, 0),
				0,
			),
	};
}

export async function planCortexCases(
	candidates: readonly CortexCase[],
	workers: number,
	options: CortexPlanOptions = {},
) {
	const input = cortexPlanInput(candidates, workers, options);
	const request = options.generatedFuelBudget !== undefined
		? (({ fuelBudget: _, ...rest }) => rest)(input)
		: input;
	const plan: CortexExecutionPlan = await planSolverExecution(request, {
		executable: options.executable,
		generatedFuelBudget: options.generatedFuelBudget,
		budgetedPoolLimit: options.budgetedPoolLimit,
		seed: options.seed,
		native: { environment: "CORTEX_Z3_EXECUTABLE", version: "4.15.4" },
	});
	if (plan.status !== "sat") {
		throw new Error(`Cortex planning failed: ${plan.status}`);
	}
	return {
		input: plan.budget
			? {
				...input,
				objective: "fuel" as const,
				fuelBudget: plan.budget.mandatoryFuel + plan.budget.generatedFuelBudget,
			}
			: input,
		plan,
	};
}
