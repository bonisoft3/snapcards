import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import {
  cortexFixture,
  prepareCortexFixture,
} from "./cortex-battery.ts";
import { createCortexPool } from "./cortex-pool.ts";
import { scenarios } from "./cortex-cases.ts";
import { deckProgressCommandCases } from "./cortex-command-cases.ts";

const began = performance.now();
const prepared = await prepareCortexFixture();
const preparationMs = performance.now() - began;
const candidates = [
  ...scenarios,
  ...deckProgressCommandCases(prepared.machines),
];
const setup = performance.now();
const fixture = await cortexFixture(prepared);
const serialSetupMs = performance.now() - setup;
let reference: Awaited<ReturnType<typeof runCortexBattery>>;
try {
  reference = await runCortexBattery(fixture, candidates);
} finally {
  await fixture.session.close();
}
const results: unknown[] = [{
  mode: "serial",
  setupMs: serialSetupMs,
  ...reference.execution,
}];
console.log(JSON.stringify(results[0]));
for (const workers of [1, 2, 4]) {
  const start = performance.now();
  const pool = await createCortexPool({ workers, prepared });
  const setupMs = performance.now() - start;
  try {
    for (let iteration = 0; iteration < 2; iteration++) {
      const report = await pool.run(candidates);
      const expected = new Map(
        reference.scenarios.map((
          scenario,
          i,
        ) => [scenario.id, { scenario, test: reference.cases[i] }]),
      );
      for (const [i, scenario] of report.scenarios.entries()) {
        assert.deepEqual(
          { scenario, test: report.cases[i] },
          expected.get(scenario.id),
          `worker history differs: ${scenario.id}`,
        );
      }
      assert.deepEqual(report.rowReports, reference.rowReports);
      const result = {
        mode: "pool",
        iteration,
        setupMs,
        planning: report.planning,
        ...report.execution,
      };
      results.push(result);
      console.log(JSON.stringify(result));
    }
  } finally {
    await pool.close();
  }
}
console.log(
  JSON.stringify(
    {
      preparationMs,
      code: reference.code,
      runtime: Deno.version,
      platform: Deno.build,
      cases: reference.cases.length,
      covered: reference.rowReports.reduce((n, r) => n + r.covered.length, 0),
      results,
    },
    null,
    2,
  ),
);
