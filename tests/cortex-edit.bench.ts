import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import {
	cortexFixture,
	type CortexPreparation,
	prepareCortexFixture,
} from "./cortex-battery.ts";
import { cortexCases } from "./cortex-catalog.ts";
import {
	CortexIncrementalBattery,
	cortexRevision,
} from "./cortex-incremental.ts";

const began = performance.now();
const prepared = await prepareCortexFixture();
const preparationMs = performance.now() - began;
const candidates = cortexCases(prepared.machines);
const battery = new CortexIncrementalBattery({ storageBudget: 512 });
const runtime = { profile: "snapcards-cortex-declarative-v1" };
const results: unknown[] = [];
const summarize = (
	name: string,
	report: Awaited<ReturnType<typeof battery.update>>,
	totalMs: number,
) => {
	const { validity: _validity, ...incremental } = report.incremental;
	return {
		name,
		totalMs,
		code: report.code,
		execution: report.execution,
		incremental,
	};
};
const edit = (key: string): CortexPreparation => {
	const copy = structuredClone(prepared);
	const cell = copy.identity.compiled.cells.find((c) => c.key === key)!;
	const before = (cell.value as { sql: string }).sql;
	const after = `PERFORM 1;\n${before}`;
	assert.equal(copy.identity.compiled.sql.split(before).length, 2);
	cell.value = { sql: after };
	copy.identity.compiled.sql = copy.identity.compiled.sql.replace(
		before,
		after,
	);
	return copy;
};
try {
	let start = performance.now();
	const cold = await battery.update(
		cortexRevision(prepared, runtime),
		candidates,
	);
	results.push(summarize("cold", cold, performance.now() - start));
	const eligible = prepared.identity.compiled.cells.flatMap((cell) => {
		const value = cell.value as { sql?: string };
		if (
			!cell.key.includes('"event"') || typeof value.sql !== "string" ||
			!value.sql.trim() ||
			prepared.identity.compiled.sql.split(value.sql).length !== 2
		) return [];
		const readers = cold.incremental.validity.filter((v) =>
			v.readKeys.includes(cell.key)
		);
		return readers.length
			? [{
				key: cell.key,
				readers: readers.length,
				steps: readers.reduce((n, r) => {
					const c = candidates.find((c) => c.id === r.id)!;
					return n + c.seed.length + c.steps.length;
				}, 0),
			}]
			: [];
	}).sort((a, b) =>
		a.readers - b.readers || a.steps - b.steps || a.key.localeCompare(b.key)
	);
	assert.ok(eligible.length);
	for (
		const [name, chosen] of [["narrow-observed-edit", eligible[0]], [
			"broad-observed-edit",
			eligible.at(-1)!,
		]] as const
	) {
		await battery.update(cortexRevision(prepared, runtime), candidates);
		const changed = edit(chosen.key);
		start = performance.now();
		const report = await battery.update(
			cortexRevision(changed, runtime),
			candidates,
		);
		const measured = {
			...summarize(name, report, performance.now() - start),
			changed: chosen,
		};
		const fixture = await cortexFixture(changed);
		try {
			const fresh = await runCortexBattery(fixture, candidates);
			const expected = new Map(
				fresh.scenarios.map((s, i) => [s.id, fresh.cases[i]]),
			);
			report.scenarios.forEach((s, i) =>
				assert.deepEqual(
					report.cases[i],
					expected.get(s.id),
					`${name}: ${s.id}`,
				)
			);
			assert.deepEqual(report.rowReports, fresh.rowReports);
			results.push({
				...measured,
				freshExecution: fresh.execution,
				historiesMatchFresh: true,
			});
		} finally {
			await fixture.session.close();
		}
	}
	start = performance.now();
	const unchanged = await battery.update(
		cortexRevision(edit(eligible.at(-1)!.key), runtime),
		candidates,
	);
	results.push(summarize("unchanged", unchanged, performance.now() - start));
	console.log(
		JSON.stringify(
			{
				preparationMs,
				cases: candidates.length,
				oracleCount: candidates.reduce((n, c) => n + c.assertions.length, 0),
				runtime: Deno.version,
				platform: Deno.build,
				edit:
					"PERFORM 1 added to the least/most widely observed unique event body",
				results,
			},
			null,
			2,
		),
	);
} finally {
	await battery.close();
}
