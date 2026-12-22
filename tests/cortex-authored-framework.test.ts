import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import {
	assertCortexRequirements,
	cortexFixture,
	prepareCortexFixture,
	validateCortexCases,
} from "./cortex-battery.ts";
import {
	CortexIncrementalBattery,
	cortexRevision,
} from "./cortex-incremental.ts";
import { businessSqlCases } from "./cortex-authored-sql-reference.ts";
import { cortexPlanInput } from "@bonisoft3/mecha/packages/machine-test/cortex-planning.ts";
import type { CortexCase } from "./cortex-cases.ts";

Deno.test({
	name: "authored business oracles remain obligations without an arrow",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const rejectionOracle = {
			id: "rejected-write-leaves-no-row",
			sql: "SELECT value FROM machine_test.rejection_probe",
			expected: [],
		};
		const candidate: CortexCase = {
			id: "rejected-write",
			seed: [{
				id: "create-probe",
				sql:
					"CREATE TABLE machine_test.rejection_probe (value integer CHECK (value > 0))",
			}],
			steps: [{
				id: "reject-negative",
				sql: "INSERT INTO machine_test.rejection_probe VALUES (-1)",
				rejects: { message: "violates check constraint", code: "23514" },
			}],
			requires: [],
			assertions: [rejectionOracle],
		};
		const prepared = await prepareCortexFixture();
		const fixture = await cortexFixture(prepared);
		try {
			assert.throws(
				() => validateCortexCases(fixture, [{ ...candidate, assertions: [] }]),
				/no obligations/,
			);
			assert.throws(
				() =>
					validateCortexCases(fixture, [{
						...candidate,
						assertions: [candidate.assertions[0], candidate.assertions[0]],
					}]),
				/duplicate oracle/,
			);
			const input = cortexPlanInput([candidate], 1);
			assert.ok(
				input.obligations.some((o) =>
					o.id === "oracle:rejected-write:rejected-write-leaves-no-row" &&
					o.required
				),
			);
			const report = await runCortexBattery(fixture, [candidate]);
			assert.deepEqual(report.scenarios[0].obligations.covered, [
				"oracle:rejected-write:rejected-write-leaves-no-row",
			]);
			await assert.rejects(
				() =>
					runCortexBattery(fixture, [{
						...candidate,
						steps: [{
							...candidate.steps[0],
							sql: "INSERT INTO machine_test.rejection_probe VALUES (1)",
						}],
					}]),
				/expected SQL rejection/,
			);
			await assert.rejects(
				() =>
					runCortexBattery(fixture, [{
						...candidate,
						steps: [{ ...candidate.steps[0], sql: "SELECT 1/0" }],
					}]),
				/unexpected rejection/,
			);
			await assert.rejects(
				() =>
					runCortexBattery(fixture, [{
						...candidate,
						steps: [],
						assertions: [{
							...rejectionOracle,
							expected: [{ value: 1 }],
						}],
					}]),
				/rejected-write-leaves-no-row/,
			);
			assert.throws(
				() => assertCortexRequirements({ id: "vacuous", requires: [] }, []),
				/no required transitions or independent assertions/,
			);
		} finally {
			await fixture.session.close();
		}
		const battery = new CortexIncrementalBattery({ storageBudget: 8 });
		try {
			const original = cortexRevision(prepared, {
				profile: "rejection-regression",
			});
			await battery.update(original, [candidate]);
			const changed = structuredClone(prepared);
			const cell = changed.identity.compiled.cells.find((c) =>
				typeof c.value === "object" && c.value !== null && "sql" in c.value
			)!;
			assert.ok(cell);
			const sql = (cell.value as { sql: string }).sql;
			const replacement = sql + "\n-- rejection receipt invalidation probe\n";
			cell.value = { ...(cell.value as object), sql: replacement };
			changed.identity.compiled.sql = changed.identity.compiled.sql.replace(
				sql,
				replacement,
			);
			const edited = await battery.update(
				cortexRevision(changed, { profile: "rejection-regression" }),
				[candidate],
			);
			assert.equal(edited.incremental.rerun, 1);
			assert.equal(edited.incremental.reused, 0);
		} finally {
			await battery.close();
		}
	},
});

Deno.test({
	name: "rejected handler receipts invalidate their changed handler",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		const candidate = structuredClone(
			businessSqlCases.find((scenario) =>
				scenario.id === "business-unsettled-level3-is-not-redraw-terminal"
			)!,
		);
		const inputKey = JSON.stringify([
			"CardRedrawMachine",
			"redraw",
			"direct",
			"settled",
			"event",
			"direct:drawing",
		]);
		const prepared = await prepareCortexFixture();
		const battery = new CortexIncrementalBattery({ storageBudget: 8 });
		try {
			const first = await battery.update(
				cortexRevision(prepared, { profile: "rejected-handler" }),
				[candidate],
			);
			const rejected = first.cases[0].steps[candidate.seed.length + 1];
			assert.ok(rejected.outcome.reads?.some((read) => read.key === inputKey));

			const changed = structuredClone(prepared);
			const cell = changed.identity.compiled.cells.find((candidate) =>
				candidate.key === inputKey
			);
			assert.ok(cell);
			const sql = (cell.value as { sql: string }).sql;
			const replacement = `PERFORM 1;\n${sql}`;
			assert.equal(changed.identity.compiled.sql.split(sql).length, 2);
			cell.value = { sql: replacement };
			changed.identity.compiled.sql = changed.identity.compiled.sql.replace(
				sql,
				replacement,
			);
			const updated = await battery.update(
				cortexRevision(changed, { profile: "rejected-handler" }),
				[candidate],
			);
			assert.deepEqual(updated.incremental.definitionInvalidated, [
				candidate.id,
			]);
			assert.equal(updated.incremental.rerun, 1);
			assert.equal(updated.incremental.dependencyReadersVisited, 1);
		} finally {
			await battery.close();
		}
	},
});
