import { generatedCortexCases } from "./cortex-generated-oracles.ts";
import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import {
	compileCortexInputSql,
	type CortexSqlRecipe,
} from "@bonisoft3/pronto/cortex-machine.ts";
import {
	cortexFixture,
	type CortexPreparation,
	type CortexReport,
	prepareCortexFixture,
} from "./cortex-battery.ts";
import { type CortexCase } from "./cortex-cases.ts";
import {
	CortexIncrementalBattery,
	cortexRevision,
} from "./cortex-incremental.ts";
import { suite } from "./battery.ts";

const testCase = suite({
	id: "cortex-incremental",
	host: "pglite-cortex",
	origin: "authored",
});
const runtime = { profile: "snapcards-cortex-incremental-v1" };
const key = (mode: string, state: string, event: string) =>
	JSON.stringify(["CardArtMachine", "status", mode, state, "event", event]);

function editEvent(
	prepared: CortexPreparation,
	cellKey: string,
	change: (sql: string) => string,
): CortexPreparation {
	const result = structuredClone(prepared);
	const compiled = result.identity.compiled;
	const cell = compiled.cells.find((candidate) => candidate.key === cellKey);
	assert.ok(cell);
	const before = (cell.value as { sql: string }).sql;
	const after = change(before);
	assert.notEqual(after, before);
	assert.equal(
		compiled.sql.split(before).length,
		2,
		"edited event must identify one installed compiled body",
	);
	compiled.sql = compiled.sql.replace(before, after);
	cell.value = { sql: after };
	return result;
}

function addRefusedProbe(prepared: CortexPreparation): CortexPreparation {
	const result = structuredClone(prepared);
	const recipe: CortexSqlRecipe = {
		state: "failed",
		field: "status",
		mode: "dispatch",
		states: { failed: { entry: [], exit: [] } },
		transitions: [{
			event: "probe",
			key: "probe",
			index: 0,
			guard: "false",
			actions: [],
		}],
	};
	const source = `@PRONTO_XSTATE'${btoa(JSON.stringify(recipe))}'`;
	const compiled = compileCortexInputSql(source, {
		namespace: "CardArtMachine",
		trace: true,
	});
	const receipt = compiled.sql.split("\n")[0];
	assert.equal(result.identity.compiled.sql.split(receipt).length, 2);
	result.identity.compiled.sql = result.identity.compiled.sql.replace(
		receipt,
		compiled.sql.replace(/\nRETURN NULL;$/, ""),
	);
	result.identity.compiled.cells.push(...compiled.cells);
	result.identity.compiled.traces.push({
		machine: "CardArtMachine",
		table: "card_art",
		field: "status",
		state: "failed",
		event: "probe",
		branch: 0,
		key: "probe",
		index: 0,
		to: "failed",
	});
	result.machines.find((machine) => machine.name === "CardArtMachine")!.states!
		.failed.on!.probe = { guard: "false" };
	return result;
}

const semantic = (report: CortexReport) => ({
	code: report.code,
	cases: report.cases,
	scenarios: report.scenarios,
	rowReports: report.rowReports,
});

async function full(prepared: CortexPreparation, candidates: CortexCase[]) {
	const fixture = await cortexFixture(prepared);
	try {
		return await runCortexBattery(fixture, candidates);
	} finally {
		await fixture.session.close();
	}
}

testCase(
	"explicit input edits invalidate only affected CEL cases and match fresh execution",
	async (context) => {
		let prepared = await prepareCortexFixture();
		const inventory = generatedCortexCases(prepared.machines);
		const candidates = structuredClone([
			inventory.find((c) => c.id === "card-art-refuses-a-missing-word")!,
			inventory.find((c) => c.id === "card-art-provider-done")!,
		]);
		candidates[0].steps.push({
			id: "missing-dispatch",
			sql:
				"SELECT cortex_runtime.dispatch_card_art('cortex-art-missing-1:2','probe','{}'::jsonb)",
		});
		const battery = new CortexIncrementalBattery({ storageBudget: 0 });
		const evidence: unknown[] = [];
		const verify = async (label: string, opaque = runtime) => {
			const report = await battery.update(
				cortexRevision(prepared, opaque),
				candidates,
			);
			assert.deepEqual(
				semantic(report),
				semantic(await full(prepared, candidates)),
				label,
			);
			evidence.push({
				label,
				incremental: report.incremental,
				execution: report.execution,
			});
			return report;
		};
		try {
			const first = await verify("initial");
			assert.equal(first.incremental.rerun, 2);
			assert.equal(first.execution.checkpoints, 0);
			assert.ok(
				first.cases[0].steps.some((step) =>
					step.outcome.reads?.some((read) =>
						read.key === key("dispatch", "failed", "probe") && !read.present
					)
				),
			);
			const unchanged = await verify("unchanged");
			assert.equal(unchanged.incremental.reused, 2);
			assert.equal(unchanged.execution.deliveries, 0);
			assert.equal(unchanged.incremental.subscriptionUpdates, 0);
			assert.equal(unchanged.execution.elapsedMs, 0);
			candidates[0].assertions.push({
				id: "row-count",
				cel: "rows.card_art.size() == 1",
			});
			const oracle = await verify("oracle only");
			assert.equal(oracle.incremental.rerun, 0);
			assert.equal(oracle.incremental.reused, 1);
			assert.equal(oracle.incremental.rechecked, 1);
			assert.equal(oracle.execution.opens, 0);
			assert.equal(oracle.execution.deliveries, 0);
			// The recheck evaluates the new predicate where the case stands: a
			// predicate that cannot be evaluated fails the update as a replay would,
			// and the battery keeps its last validated state.
			const failing = structuredClone(candidates);
			failing[0].assertions[0] = { id: "divides-by-zero", cel: "1 / 0 == 0" };
			await assert.rejects(
				() => battery.update(cortexRevision(prepared, runtime), failing),
				/divides-by-zero/,
			);
			const overBudget = structuredClone(candidates);
			overBudget[1].steps.push({ id: "force-execution", sql: "SELECT 1" });
			await assert.rejects(
				() =>
					battery.update(cortexRevision(prepared, runtime), overBudget, {
						fuelBudget: 0,
					}),
				/planning failed: unsat/,
			);
			candidates[0].steps.push({ id: "extra-input", sql: "SELECT 1" });
			const inputs = await verify("explicit case input");
			assert.equal(inputs.incremental.rerun, 1);
			assert.equal(inputs.incremental.reused, 1);
			prepared = editEvent(
				prepared,
				key("dispatch", "waiting", "refuse"),
				(body) => `PERFORM 1;\n${body}`,
			);
			const unrelated = await verify("unobserved action");
			assert.equal(unrelated.incremental.reused, 2);
			assert.equal(unrelated.execution.deliveries, 0);
			assert.equal(unrelated.incremental.dependencyReadersVisited, 0);
			assert.ok(
				unrelated.incremental.validity.every((entry) =>
					entry.executionCode !== entry.validatedCode
				),
			);
			const original = candidates[0].assertions[0];
			assert.ok(original.cel);
			candidates[0].assertions[0] = {
				id: original.id,
				cel: `(${original.cel}) && true`,
			};
			const predicate = await verify("new predicate after code change");
			assert.equal(predicate.incremental.rerun, 0);
			assert.equal(predicate.incremental.rechecked, 1);
			prepared = editEvent(
				prepared,
				key("direct", "pending", "outcome:done:drawn"),
				(body) =>
					body.replace(
						"NEW.\"detail\" := '';",
						"NEW.\"detail\" := 'incremental action';",
					),
			);
			const action = await verify("observed action");
			assert.deepEqual(action.incremental.definitionInvalidated, [
				candidates[1].id,
			]);
			assert.equal(action.incremental.rerun, 1);
			assert.equal(action.incremental.reused, 1);
			prepared = editEvent(
				prepared,
				key("dispatch", "waiting", "facts.art"),
				(body) =>
					body.replace(
						"cortex_payload->>'detail' <> ''",
						"cortex_payload->>'detail' <> '' OR false",
					),
			);
			const guard = await verify("observed guard");
			assert.equal(guard.incremental.rerun, 2);
			assert.equal(guard.incremental.dependencyReadersVisited, 2);
			prepared = addRefusedProbe(prepared);
			const added = await verify("formerly absent handler");
			assert.deepEqual(added.incremental.definitionInvalidated, [
				candidates[0].id,
			]);
			assert.equal(added.incremental.rerun, 1);
			assert.equal(added.incremental.reused, 1);
			assert.ok(
				added.cases[0].steps.some((step) =>
					step.outcome.reads?.some((read) =>
						read.key === key("dispatch", "failed", "probe") && read.present
					)
				),
			);
			const changedRuntime = { profile: "snapcards-cortex-incremental-v2" };
			assert.equal(
				(await verify("opaque runtime", changedRuntime)).incremental.rerun,
				2,
			);
			prepared.identity.bounded +=
				"\nCREATE TABLE incremental_schema_revision(id integer);";
			const schema = await verify("schema", changedRuntime);
			assert.equal(schema.incremental.rerun, 2);
			const badOracle = structuredClone(candidates);
			badOracle[0].assertions[0] = { id: "deliberately-false", cel: "false" };
			await assert.rejects(
				() =>
					battery.update(cortexRevision(prepared, changedRuntime), badOracle),
				/deliberately-false/,
			);
			const afterFailure = await battery.update(
				cortexRevision(prepared, changedRuntime),
				candidates,
			);
			assert.deepEqual(semantic(afterFailure), semantic(schema));
			assert.equal(afterFailure.incremental.reused, 2);
			const empty = await battery.update(
				cortexRevision(prepared, changedRuntime),
				[],
			);
			assert.equal(empty.execution.opens, 0);
			assert.equal(
				(await battery.update(
					cortexRevision(prepared, changedRuntime),
					candidates,
				)).incremental.rerun,
				2,
			);
			context.evidence(
				"incremental validity and fresh equivalence",
				JSON.parse(JSON.stringify(evidence)),
			);
		} finally {
			battery.close();
		}
		await assert.rejects(
			() => battery.update(cortexRevision(prepared, runtime), candidates),
			/closed/,
		);
	},
);

Deno.test("SQL oracles rerun against current code without retained images", async () => {
	let prepared = await prepareCortexFixture();
	const candidate = structuredClone(
		generatedCortexCases(prepared.machines).find((c) =>
			c.id === "card-art-provider-done"
		)!,
	);
	const battery = new CortexIncrementalBattery({ storageBudget: 0 });
	const update = () =>
		battery.update(cortexRevision(prepared, runtime), [candidate]);
	try {
		await update();
		candidate.assertions.push({
			id: "current-definition",
			sql:
				"SELECT value->>'sql' LIKE 'PERFORM 1;%' AS revised FROM machine_test.cortex_definitions WHERE key=$1",
			params: [key("dispatch", "waiting", "refuse")],
			expected: [{ revised: false }],
		});
		const sql = await update();
		assert.equal(sql.incremental.rerun, 1);
		assert.equal(sql.execution.checkpoints, 0);
		const unchanged = await update();
		assert.equal(unchanged.incremental.rerun, 1);
		assert.ok(unchanged.execution.deliveries > 0);
		assert.deepEqual(
			semantic(unchanged),
			semantic(await full(prepared, [candidate])),
		);
		prepared = editEvent(
			prepared,
			key("dispatch", "waiting", "refuse"),
			(body) => `PERFORM 1;\n${body}`,
		);
		await assert.rejects(update, /current-definition/);
		candidate.assertions.at(-1)!.expected = [{ revised: true }];
		const revised = await update();
		assert.deepEqual(
			semantic(revised),
			semantic(await full(prepared, [candidate])),
		);
		const valid = structuredClone(candidate.assertions);
		candidate.assertions = [{
			id: "write-forbidden",
			sql: "UPDATE card_art SET detail='oracle mutation' RETURNING status",
			expected: [],
		}];
		await assert.rejects(update, /read-only transaction/);
		candidate.assertions = valid;
		assert.deepEqual(semantic(await update()), semantic(revised));
		candidate.assertions = candidate.assertions.filter((oracle) =>
			oracle.cel !== undefined
		);
		// Dropping the SQL oracles leaves CEL predicates over the observations
		// the last run retained: rechecked, then reused.
		const celOnly = await update();
		assert.equal(celOnly.incremental.rerun, 0);
		assert.equal(celOnly.incremental.rechecked, 1);
		assert.equal((await update()).incremental.reused, 1);
	} finally {
		battery.close();
	}
});
