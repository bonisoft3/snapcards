import assert from "node:assert/strict";
import { executeCollectedDenoSuites } from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";
import { assertBattery } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
  authoredCatalog,
  retainedAuthoredModules,
} from "./authored-catalog.ts";

Deno.test({
  name: "snapcards/managed-authored",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn(context) {
    const entries = await authoredCatalog(retainedAuthoredModules);
    const reports = await executeCollectedDenoSuites(entries, { workers: 2 });
    assert.equal(reports.length, entries.length);
    assert.equal(reports.reduce((n, report) => n + report.cases.length, 0), 10);
    for (const [index, report] of reports.entries()) {
      const id = entries[index].suite.options.id;
      await entries[index].suite.options.onReport?.(report);
      await context.step(id, () => {
        assertBattery(report);
      });
    }
  },
});
