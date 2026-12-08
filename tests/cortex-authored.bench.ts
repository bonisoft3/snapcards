import assert from "node:assert/strict";
import {
  executeCollectedDenoSuite,
  executeCollectedDenoSuites,
} from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";
import { assertBattery } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
  authoredCatalog,
  retainedAuthoredModules,
} from "./authored-catalog.ts";
import { prepareCortexFixture } from "./cortex-battery.ts";
import { createCortexPool } from "./cortex-pool.ts";

const mode = Deno.args[0] ?? "declarative";
const workers = Number(Deno.args[1] ?? 2);
const repeats = Number(Deno.args[2] ?? 3);
assert.ok(
  ["legacy", "declarative", "legacy-all", "replacement-all"].includes(mode),
);
assert.ok(Number.isSafeInteger(workers) && workers >= 0);
assert.ok(Number.isSafeInteger(repeats) && repeats > 0);
const preparationStarted = performance.now();
const results: unknown[] = [];
if (mode.startsWith("legacy")) {
  const entries = (await authoredCatalog()).filter(({ suite }) =>
    mode === "legacy-all" || [
      "snapcards/card-art",
      "snapcards/generation-lifecycle",
    ].includes(suite.options.id)
  );
  const preparationMs = performance.now() - preparationStarted;
  for (let repeat = 0; repeat < repeats; repeat++) {
    const started = performance.now();
    const reports = workers
      ? await executeCollectedDenoSuites(entries, { workers })
      : await (async () => {
        const reports = [];
        for (const entry of entries) {
          reports.push(
            await executeCollectedDenoSuite(entry.suite, { worker: false }),
          );
        }
        return reports;
      })();
    const elapsedMs = performance.now() - started;
    for (const report of reports) assertBattery(report);
    assert.equal(
      reports.reduce((n, r) => n + r.cases.length, 0),
      mode === "legacy-all" ? 28 : 17,
    );
    const result = {
      repeat,
      elapsedMs,
      suites: reports.map((report, i) => ({
        id: entries[i].suite.options.id,
        cases: report.cases.length,
        caseElapsedMs: report.cases.reduce((n, c) => n + c.elapsedMs, 0),
      })),
    };
    results.push(result);
    console.error(JSON.stringify(result));
  }
  console.log(
    JSON.stringify(
      {
        mode,
        workers,
        preparationMs,
        runtime: Deno.version,
        platform: Deno.build,
        results,
      },
      null,
      2,
    ),
  );
} else {
  const { authoredCortexCases, cortexCases } = await import(
    "./cortex-catalog.ts"
  );
  assert.ok(workers > 0);
  const prepared = await prepareCortexFixture();
  const preparationMs = performance.now() - preparationStarted;
  const poolStarted = performance.now();
  const pool = await createCortexPool({ workers, prepared });
  const setupMs = performance.now() - poolStarted;
  const candidates = mode === "replacement-all"
    ? cortexCases(prepared.machines)
    : authoredCortexCases;
  const retained = mode === "replacement-all"
    ? await authoredCatalog(retainedAuthoredModules)
    : [];

  try {
    for (let repeat = 0; repeat < repeats; repeat++) {
      const report = await pool.run(candidates);
      assert.equal(report.cases.length, candidates.length);
      const retainedStarted = performance.now();
      const retainedReports = retained.length
        ? await executeCollectedDenoSuites(retained, { workers })
        : [];
      for (const retainedReport of retainedReports) {
        assertBattery(retainedReport);
      }
      const retainedElapsedMs = retained.length
        ? performance.now() - retainedStarted
        : 0;
      const result = {
        repeat,
        ...report.execution,
        retainedCases: retainedReports.reduce((n, r) => n + r.cases.length, 0),
        retainedElapsedMs,
        combinedExecutionMs: report.execution.elapsedMs + retainedElapsedMs,
        planning: report.planning,
        coverage: report.rowReports.map((r) => ({
          machine: r.machine,
          covered: r.covered.length,
          declared: r.declared.length,
        })),
      };
      results.push(result);
      console.error(JSON.stringify(result));
    }
    console.log(
      JSON.stringify(
        {
          mode,
          runtime: Deno.version,
          platform: Deno.build,
          workers,
          preparationMs,
          setupMs,
          cases: candidates.length,
          oracles: candidates.reduce((n, c) => n + c.assertions.length, 0),
          results,
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.close();
  }
}
