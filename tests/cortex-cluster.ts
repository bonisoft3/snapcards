import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { edgeDatabase } from "@bonisoft3/mecha/packages/machine-test/workerd.ts";
import { pljsTier } from "@bonisoft3/mecha/packages/mecha-browser/fence.ts";
import {
  databaseFixture,
  type FixtureDatabase,
} from "@bonisoft3/mecha/packages/machine-test/database-fixture.ts";
import { releaseFiles } from "@bonisoft3/pronto/bundle/edge-scripts.ts";

const app = fileURLToPath(new URL("../", import.meta.url));
const mecha = fileURLToPath(import.meta.resolve("@bonisoft3/mecha/"));

let boundedSqlResult: Promise<string> | undefined;

export function boundedSql(): Promise<string> {
  return boundedSqlResult ??= compileBoundedSql();
}

async function compileBoundedSql(): Promise<string> {
  const result = await new Deno.Command("cue", {
    args: [
      "export",
      "effect-queue.cue",
      "-e",
      'code.state.migrations["20261028_bounded_effect_jobs"].operations[0].sql.up',
      "--out",
      "text",
    ],
    cwd: app,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assert.ok(result.success, new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout);
}

type Script = { name: string; sql: string };

let baselineScriptsResult: Promise<Script[]> | undefined;

export function baselineScripts(): Promise<Script[]> {
  return baselineScriptsResult ??= loadBaselineScripts();
}

async function loadBaselineScripts(): Promise<Script[]> {
  const shell = JSON.parse(
    await Deno.readTextFile(new URL("../.pronto/shell/index.json", import.meta.url)),
  );
  const baseline = new Set([
    "003_rls.sql",
    "010_machines.sql",
    "017_card_art_fan_out.sql",
    "018_deck_level.sql",
    "019_deck_advance.sql",
  ]);
  return await Promise.all(
    (await releaseFiles(app, mecha, shell.migrations)).map(async (
      { name, sql },
    ) => ({
      name,
      sql: baseline.has(name)
        ? await Deno.readTextFile(
          new URL(`../migrations/baseline/${name}`, import.meta.url),
        )
        : sql,
    })),
  );
}

async function prepareBaseline(db: FixtureDatabase) {
  for (const { sql } of await baselineScripts()) {
    await db.exec(pljsTier(sql));
  }
  await db.exec(pljsTier(await boundedSql()));
}

export async function upgradeScripts(): Promise<string[]> {
  return await Promise.all([
    "20261105_cortex_generation.sql",
    "20261113_origin_reducers.sql",
    "20261113_trigger_origin_reducers.sql",
    "20261114_card_count_bound.sql",
    "20261129_deck_created_at.sql",
    "20261221_atomic_deck_and_liveness.sql",
  ].map(name => Deno.readTextFile(new URL(`../migrations/${name}`, import.meta.url))));
}

export async function upgrade(db: Pick<FixtureDatabase, "exec">) {
  for (const sql of await upgradeScripts()) await db.exec(pljsTier(sql));
}

const baseline = databaseFixture(edgeDatabase, prepareBaseline);
const upgraded = databaseFixture(edgeDatabase, async (db) => {
  await prepareBaseline(db);
  await upgrade(db);
});

export function baselineCluster() {
  return baseline.fork();
}

export function cluster() {
  return upgraded.fork();
}
