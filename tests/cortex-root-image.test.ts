import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import { ForkableDatabase } from "@bonisoft3/mecha/packages/machine-test/snapshot.ts";
import {
	cortexFixture,
	cortexRootImage,
	prepareCortexFixture,
} from "./cortex-battery.ts";
import { scenarios } from "./cortex-cases.ts";
import { createCortexPool } from "./cortex-pool.ts";

Deno.test("prepared Cortex roots preserve histories and isolate descendant forks", async () => {
	const prepared = await prepareCortexFixture();
	const image = await cortexRootImage(prepared);
	const fresh = await cortexFixture(prepared);
	try {
		const loaded = await cortexFixture(prepared, image);
		try {
			assert.deepEqual(
				await loaded.session.observe(),
				await fresh.session.observe(),
			);
			const candidates = [scenarios[0]];
			const expected = await runCortexBattery(fresh, candidates);
			const actual = await runCortexBattery(loaded, candidates);
			assert.deepEqual(actual.cases, expected.cases);
			assert.deepEqual(actual.scenarios, expected.scenarios);
			const pool = await createCortexPool({
				workers: 1,
				prepared,
				rootImage: image,
			});
			try {
				const pooled = await pool.run(candidates);
				assert.deepEqual(pooled.cases, expected.cases);
			} finally {
				await pool.close();
			}
			const child = await loaded.session.fork();
			try {
				await child.query("CREATE TABLE image_probe(value integer)");
				await child.query("INSERT INTO image_probe VALUES (42)");
				const descendant = await child.fork();
				try {
					assert.deepEqual(
						await descendant.query("SELECT * FROM image_probe"),
						[{ value: 42 }],
					);
					await descendant.query("UPDATE image_probe SET value=43");
					assert.deepEqual(await child.query("SELECT * FROM image_probe"), [{
						value: 42,
					}]);
				} finally {
					await descendant.close();
				}
				const sibling = await loaded.session.fork();
				try {
					assert.deepEqual(
						await sibling.query(
							"SELECT to_regclass('image_probe') AS relation",
						),
						[{ relation: null }],
					);
				} finally {
					await sibling.close();
				}
			} finally {
				await child.close();
			}
		} finally {
			await loaded.session.close();
		}
	} finally {
		await fresh.session.close();
	}
});

Deno.test("Cortex root initialization failures close their database", async () => {
	const prepared = await prepareCortexFixture();
	prepared.identity.compiled.sql = "SELECT missing_root_initializer()";
	const close = ForkableDatabase.prototype.close;
	let closed = 0;
	ForkableDatabase.prototype.close = async function () {
		await close.call(this);
		closed++;
	};
	try {
		await assert.rejects(
			() => cortexRootImage(prepared),
			/missing_root_initializer/,
		);
		assert.equal(closed, 1);
		await assert.rejects(
			() => cortexFixture(prepared),
			/missing_root_initializer/,
		);
		assert.equal(closed, 2);
	} finally {
		ForkableDatabase.prototype.close = close;
	}
});
