import { verification } from "@bonisoft3/pronto/verification-files.ts";
import assert from "node:assert/strict";
import type { RowMachine } from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import { scenarios } from "./cortex-cases.ts";
import { cortexCases } from "./cortex-catalog.ts";
import { cortexPlanInput, planCortexCases } from "@bonisoft3/mecha/packages/machine-test/cortex-planning.ts";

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

Deno.test("seeded Cortex planning rotates budgeted extra cases across runs without altering mandatory baseline", async () => {
	const machines = Object.values(
		await (await verification(new URL("../", import.meta.url))).rows(),
	).filter((m) => (m as RowMachine).cortex) as RowMachine[];
	const inventory = cortexCases(machines);
	const required = scenarios.slice(0, 6).map((c) => c.id);
	const seenExtra = new Set<string>();
	let maxSingleExtra = 0;
	let baselineFuel: number | undefined;
	for (const seed of ["s1", "s2", "s3", "s4", "s5"]) {
		const opts = {
			requiredCases: required,
			generatedFuelBudget: 120,
			budgetedPoolLimit: 12,
			seed,
		};
		const first = await planCortexCases(inventory, 3, opts);
		const second = await planCortexCases(inventory, 3, opts);
		assert.deepEqual(first.plan.cases, second.plan.cases);
		assert.equal(first.plan.fuel, second.plan.fuel);
		assert.deepEqual(first.plan.budget, second.plan.budget);
		assert.ok(first.plan.budget);
		if (baselineFuel === undefined) baselineFuel = first.plan.budget.mandatoryFuel;
		assert.equal(first.plan.budget.mandatoryFuel, baselineFuel);
		assert.ok(first.plan.budget.generatedFuel <= 120);
		for (const id of required) {
			assert.ok(first.plan.cases.includes(id), `missing required ${id}`);
		}
		const extra = first.plan.cases.filter((id) => !required.includes(id));
		maxSingleExtra = Math.max(maxSingleExtra, extra.length);
		for (const id of extra) seenExtra.add(id);
	}
	assert.ok(
		seenExtra.size > maxSingleExtra,
		`expected distinct seeds to accumulate more extra cases (${seenExtra.size}) than one run (${maxSingleExtra})`,
	);
});
