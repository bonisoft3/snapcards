import { suite } from "./battery.ts";
const testCase = suite({ id: "mecha-coverage.integration", host: "pglite", origin: "generated" });

import { reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readRootWitnesses } from "@bonisoft3/mecha/packages/machine-test/app.ts";
import { checkSqlApp } from "@bonisoft3/mecha/packages/machine-test/check-sql.ts";

testCase("row-only SQL coverage reaches both quote routes and delegates composed charts to Cortex", async (battery) => {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const report = await checkSqlApp(
    app,
    fileURLToPath(import.meta.resolve("@bonisoft3/pronto/")),
    fileURLToPath(import.meta.resolve("@bonisoft3/omnishell/")),
    await readRootWitnesses(app),
  );
  const serialized = reportJson(report);
  const sqlReport = Deno.env.get("MECHA_SQL_REPORT");
  if (sqlReport) {
    const target = resolve(app, sqlReport);
    await Deno.mkdir(dirname(target), { recursive: true });
    await Deno.writeTextFile(target, serialized);
  }
  battery.evidence("generated machine histories", JSON.parse(serialized));
  for (const machine of [...report.reports, ...report.rowReports]) {
    assert.deepEqual(machine.errors, [], machine.machine);
    for (const root of machine.roots) assert.deepEqual(root.coverage.failures, [], machine.machine);
  }
  const press = report.reports.find(machine => machine.machine === "deck_press")!;
  assert.equal(press.covered.length, 8);
  assert.deepEqual(press.gaps, []);
  const order = report.rowReports.find(machine => machine.machine === "PrintOrderMachine")!;
  assert.deepEqual(order.covered, ['["draft","quote",0]', '["draft","quote_br",0]']);
  assert(order.gaps.includes('["quoting","invoke:done",0]'));
  assert(order.gaps.includes('["quoting_br","invoke:done",0]'));
  for (const name of ["CardArtMachine", "CardRedrawMachine", "DeckLevelMachine", "DeckProgressMachine", "GenerationMachine"]) {
    const machine = report.rowReports.find(machine => machine.machine === name)!;
    assert(machine.declared.length > 0, `${name} must not appear fully covered as 0/0`);
    assert.deepEqual(machine.gaps, machine.declared);
    assert(machine.unsupported.includes("composed row chart requires a Cortex execution strategy"));
  }
});
