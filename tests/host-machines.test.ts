import assert from "node:assert/strict";
import { compileMachineCases } from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { planBudgetedExecution } from "@bonisoft3/mecha/packages/machine-test/budgeted-execution-planner.ts";
import { planNativeExecution } from "@bonisoft3/mecha/packages/machine-test/native-execution-planner.ts";
import { hostGeneratedFuel, hostMachineCatalog } from "./host-machines.ts";

Deno.test("host authored histories remain mandatory at zero exploration fuel", async () => {
  const path = Deno.env.get("CORTEX_Z3_EXECUTABLE");
  if (!path) throw Error("CORTEX_Z3_EXECUTABLE is required");
  const catalog = hostMachineCatalog();
  const compiled = compileMachineCases(catalog.machines, catalog.cases);
  const base = {
    cases: compiled.cases,
    obligations: [...new Set(compiled.cases.flatMap((test) => test.covers))]
      .map((id) => ({ id, weight: id.startsWith("transition:") ? 1 : 0 })),
    workers: 1,
    resources: {
      openFuel: 2,
      checkpointFuel: 1,
      checkpointSize: 1,
      storageBudget: 0,
    },
  };
  const solve = (input: Parameters<typeof planNativeExecution>[1]) =>
    planNativeExecution({ path, version: "4.15.4" }, input);
  const zero = await planBudgetedExecution(
    { ...base, generatedFuelBudget: 0 },
    solve,
  );
  assert.equal(zero.status, "sat");
  if (zero.status !== "sat") throw Error("Expected a mandatory plan");
  const required = compiled.cases.filter((test) =>
    test.selection === "mandatory"
  );
  for (const test of required) assert.ok(zero.cases.includes(test.id), test.id);
  assert.equal(zero.budget.generatedFuel, 0);
  assert.ok(zero.budget.mandatoryFuel > 0);
  assert.equal(
    zero.operations.opens,
    catalog.machines.length,
    "study checkpoints share one running history without browser snapshots",
  );
  const funded = await planBudgetedExecution({
    ...base,
    generatedFuelBudget: 8,
  }, solve);
  assert.equal(funded.status, "sat");
  if (funded.status !== "sat") throw Error("Expected a joint plan");
  assert.equal(funded.budget.mandatoryFuel, zero.budget.mandatoryFuel);
  assert.ok(funded.score > zero.score);
  assert.ok(
    funded.budget.generatedFuel > 0 && funded.budget.generatedFuel <= 8,
  );
  for (const test of required) {
    assert.ok(funded.cases.includes(test.id), test.id);
  }
});

Deno.test("host filtering and fuel reject accidental silent scope changes", () => {
  for (const value of ["", "-1", "1.5", "Infinity", "01", "9007199254740992"]) {
    assert.throws(() => hostGeneratedFuel(value), /Invalid/);
  }
  assert.equal(hostGeneratedFuel("0"), 0);
  assert.equal(hostGeneratedFuel(undefined), 8);
  assert.throws(() => hostMachineCatalog("unknown"), /Unknown acceptance/);
  const filtered = hostMachineCatalog("play-complete-and-progress");
  assert.equal(
    filtered.cases.filter((test) => test.selection === "mandatory").length,
    1,
  );
  assert.ok(filtered.omittedAuthored.includes("mobile-header-controls-fit"));
  assert.ok(filtered.cases.every((test) => test.machine === "study"));
});
