import assert from "node:assert/strict";
import {
  executeCollectedDenoSuite,
  executeCollectedDenoSuites,
} from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";
import {
  assertBattery,
  type BatteryReport,
} from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import { authoredCatalog, authoredModules } from "./authored-catalog.ts";

const workers = Number(Deno.args[0] ?? 0);
assert.ok(Number.isSafeInteger(workers) && workers >= 0);
const began = performance.now();
const entries = await authoredCatalog();
const preparationMs = performance.now() - began;
const started = performance.now();
const reports: BatteryReport[] = [];
if (workers) {
  reports.push(...await executeCollectedDenoSuites(entries, { workers }));
} else {for (const entry of entries) {
    reports.push(
      await executeCollectedDenoSuite(entry.suite, { worker: false }),
    );
  }}
const elapsedMs = performance.now() - started;
const results = reports.map((report, index) => ({
  name: authoredModules[index],
  report: assertBattery(report),
}));
assert.equal(
  results.reduce((n, result) => n + result.report.cases.length, 0),
  28,
);
console.log(
  JSON.stringify({ workers, preparationMs, elapsedMs, results }, null, 2),
);
