import { verification } from "@bonisoft3/pronto/verification-files.ts";
import { composedRowInventory } from "@bonisoft3/mecha/packages/machine-test/composed-row.ts";
import { suite } from "./battery.ts";
const testCase = suite({ id: "mecha-coverage.integration", host: "pglite", origin: "generated" });

import { parseReportJson, reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readRootWitnesses } from "@bonisoft3/mecha/packages/machine-test/app.ts";
import { checkSqlApp, type SqlAppReport } from "@bonisoft3/mecha/packages/machine-test/check-sql.ts";

testCase("SQL witnesses cover both quote routes and every observable deck progress command", async (battery) => {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const source = Deno.env.get("MECHA_SQL_SOURCE");
  const report = source ? parseReportJson<SqlAppReport>(await Deno.readTextFile(resolve(app, source))) : await checkSqlApp(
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
  for (const event of ["quote", "quote_br"]) assert(order.covered.includes(JSON.stringify(["draft", event, 0])));
  const machines = await (await verification(app)).rows();
  const progress = report.rowReports.find(machine => machine.machine === "DeckProgressMachine")!;
  const inventory = composedRowInventory(machines.DeckProgressMachine);
  assert(inventory.observable.length > 0);
  assert.deepEqual(progress.covered, inventory.observable.sort());
  for (const selfWrite of inventory.unwitnessable) assert(progress.gaps.includes(selfWrite));
  for (const name of ["CardArtMachine", "CardRedrawMachine", "DeckLevelMachine", "GenerationMachine"]) {
    const machine = report.rowReports.find(machine => machine.machine === name)!;
    assert(machine.declared.length > 0, `${name} must not appear fully covered as 0/0`);
    assert.deepEqual([...machine.covered, ...machine.gaps].sort(), [...machine.declared].sort());
    if (!machine.roots.length) assert(machine.unsupported.length, `${name} must explain why it produced no witnesses`);
  }
});
