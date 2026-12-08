import assert from "node:assert/strict";
import { scenarios } from "./cortex-cases.ts";
import { cortexPlanInput, planCortexCases } from "./cortex-planning.ts";

Deno.test("Cortex defaults to pinned native Z3", async () => {
	const candidates = scenarios.slice(0, 3);
	const worker = globalThis.Worker;
	const native = await planCortexCases(candidates, 2);
	assert.equal(native.input.objective, "fuel");
	assert.equal(native.plan.solver.backend, "native");
	assert.equal(native.plan.solver.version, "4.15.4");
	assert.equal(globalThis.Worker, worker);
	assert.deepEqual(native.plan.cases, candidates.map((test) => test.id));
	await assert.rejects(
		planCortexCases(candidates, 2, {
			executable: { path: native.plan.solver.executable, version: "0.0.0" },
		}),
		/version mismatch/,
	);
});

Deno.test("mandatory Cortex histories execute with zero exploration allowance", async () => {
	const candidates = scenarios.slice(0, 3);
	const native = await planCortexCases(candidates, 2, {
		generatedFuelBudget: 0,
	});
	assert.deepEqual(native.plan.cases, candidates.map((test) => test.id));
	assert.ok(native.plan.budget);
	assert.ok(native.plan.budget.mandatoryFuel > 0);
	assert.equal(native.plan.budget.generatedFuel, 0);
	assert.equal(native.plan.fuel, native.plan.budget.totalFuel);
	assert.equal(native.input.fuelBudget, native.plan.budget.mandatoryFuel);
	assert.equal(native.input.objective, "fuel");
	assert.deepEqual(
		native.input.requiredCases,
		candidates.map((test) => test.id),
	);
	const { evaluateExecution } = await import(
		"@bonisoft3/mecha/packages/machine-test/execution-planner.ts"
	);
	assert.ok(evaluateExecution(native.input, native.plan).feasible);
	await assert.rejects(
		planCortexCases(candidates, 2, { fuelBudget: 0 }),
		/planning failed: unsat/,
	);
});

Deno.test("Cortex exploration pays only beyond the explicitly required histories", async () => {
	const candidates = scenarios.slice(0, 3);
	const requiredCases = [candidates[0].id];
	const authoredOnly = await planCortexCases(candidates, 2, {
		requiredCases,
		generatedFuelBudget: 0,
	});
	assert.deepEqual(authoredOnly.plan.cases, requiredCases);
	assert.equal(authoredOnly.plan.budget?.generatedFuel, 0);
	const expanded = await planCortexCases(candidates, 2, {
		requiredCases,
		generatedFuelBudget: 200,
	});
	assert.deepEqual(expanded.plan.cases, candidates.map((test) => test.id));
	assert.ok(expanded.plan.budget);
	assert.equal(expanded.plan.budget.mandatoryFuel, authoredOnly.plan.fuel);
	assert.equal(
		expanded.plan.budget.generatedFuel,
		expanded.plan.fuel - authoredOnly.plan.fuel,
	);
	assert.equal(expanded.input.fuelBudget, authoredOnly.plan.fuel + 200);
});

Deno.test("Cortex rejects ambiguous or invalid budgets before solving", () => {
	const candidates = scenarios.slice(0, 1);
	assert.throws(
		() =>
			cortexPlanInput(candidates, 1, { fuelBudget: 1, generatedFuelBudget: 0 }),
		/mutually exclusive/,
	);

	for (
		const generatedFuelBudget of [
			-1,
			0.5,
			Infinity,
			Number.MAX_SAFE_INTEGER + 1,
		]
	) {
		assert.throws(
			() => cortexPlanInput(candidates, 1, { generatedFuelBudget }),
			/invalid generated fuel budget/,
		);
	}
});
