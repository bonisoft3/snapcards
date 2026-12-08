import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import { replay } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import { suite } from "./battery.ts";
import { assertCortexRequirements, cortexFixture } from "./cortex-battery.ts";
import { scenarios } from "./cortex-cases.ts";
import { createCortexPool } from "./cortex-pool.ts";

const testCase = suite({
	id: "cortex-framework",
	host: "pglite-cortex",
	origin: "authored",
});

testCase(
	"planned workers preserve serial histories, budgets and replay",
	async (context) => {
		const candidates = scenarios.slice(1, 4);
		const fixture = await cortexFixture();
		try {
			const forbidden = new Proxy(fixture.session, {
				get() {
					throw new Error("database touched before requirement preflight");
				},
			});
			await assert.rejects(
				() =>
					runCortexBattery({ ...fixture, session: forbidden }, [{
						...candidates[0],
						requires: [{
							...candidates[0].requires[0],
							to: "not-a-declared-target",
						}],
					}]),
				/undeclared required transition/,
			);
			const serial = await runCortexBattery(fixture, candidates);
			const expected = new Map(
				serial.scenarios.map((test, i) => [test.id, serial.cases[i]]),
			);
			const pool = await createCortexPool({
				workers: 2,
				prepared: { identity: fixture.identity, machines: fixture.machines },
			});
			try {
				for (const order of [candidates, [...candidates].reverse()]) {
					const report = await pool.run(order);
					assert.deepEqual(
						report.scenarios.map((test) => test.id),
						order.map((test) => test.id),
					);
					assert.deepEqual(
						report.cases,
						order.map((test) => expected.get(test.id)),
					);
					assert.deepEqual(report.rowReports, serial.rowReports);
				}
				await assert.rejects(
					() => pool.run(candidates, { fuelBudget: 0 }),
					/planning failed: unsat/,
				);
				const sampled = await pool.run(candidates, {
					fuelBudget: 35,
					requiredCases: [],
				});
				assert.ok(
					sampled.cases.length > 0 && sampled.cases.length < candidates.length,
				);
				assert.ok(sampled.planning && sampled.planning.fuel <= 35);
				assert.deepEqual(
					sampled.cases,
					sampled.scenarios.map((test) => expected.get(test.id)),
				);
				context.evidence("budgeted execution", {
					selected: sampled.planning.selected,
					fuel: sampled.planning.fuel,
					operations: sampled.execution,
				});
			} finally {
				await pool.close();
			}
			await assert.rejects(() => pool.run(candidates), /closed/);
			const witness = serial.cases[1];
			assert.throws(() =>
				assertCortexRequirements({
					id: "unwitnessed requirement",
					requires: [{
						machine: "CardArtMachine",
						key: "not-an-executed-event",
					}],
				}, witness.steps), /missing required transition/);
			const branch = await fixture.session.fork();
			try {
				await assert.rejects(() =>
					replay(witness, branch, {
						machine: "snapcards-cortex",
						code: `${fixture.session.code}-changed`,
					}), /code/);
				await replay(witness, branch, {
					machine: "snapcards-cortex",
					code: fixture.session.code,
				});
			} finally {
				await branch.close();
			}
		} finally {
			await fixture.session.close();
		}
	},
);

Deno.test("reference execution retains the primary failure when cleanup also fails", async () => {
	const primary = Error("delivery failed");
	const cleanup = Error("close failed");
	const fixture = {
		traces: [],
		session: {
			observe: () =>
				Promise.resolve({ phase: "composition", state: {}, timers: [] }),
			fork: () =>
				Promise.resolve({
					step() {
						throw primary;
					},
					close() {
						throw cleanup;
					},
				}),
		},
	} as unknown as Awaited<ReturnType<typeof cortexFixture>>;
	await assert.rejects(() =>
		runCortexBattery(fixture, [{
			id: "failure",
			seed: [],
			steps: [{ id: "fail", sql: "SELECT 1" }],
			requires: [],
			assertions: [{ id: "true", cel: "true" }],
		}]), (error: unknown) => {
		assert.ok(error instanceof AggregateError);
		assert.deepEqual(error.errors, [primary, cleanup]);
		return true;
	});
});
