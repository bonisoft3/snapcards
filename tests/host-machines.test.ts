import assert from "node:assert/strict";
import { compileMachineCases } from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { planBudgetedExecution } from "@bonisoft3/mecha/packages/machine-test/budgeted-execution-planner.ts";
import { planNativeExecution } from "@bonisoft3/mecha/packages/machine-test/native-execution-planner.ts";
import {
  hostGeneratedFuel,
  hostMachineCatalog,
  hostWorkers,
} from "./host-machines.ts";
import { partitionHostCatalog } from "./host-tier.ts";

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
  for (const value of ["", "0", "-1", "1.5", "Infinity", "01", "9007199254740992"]) {
    assert.throws(() => hostWorkers(value), /Invalid HOST_WORKERS/);
  }
  assert.equal(hostWorkers(undefined), 3);
  assert.equal(hostWorkers("1"), 1);
  assert.equal(hostWorkers("4"), 4);
  assert.throws(() => hostMachineCatalog("unknown"), /Unknown acceptance/);
  const filtered = hostMachineCatalog("play-complete-and-progress");
  assert.equal(
    filtered.cases.filter((test) => test.selection === "mandatory").length,
    1,
  );
  assert.ok(filtered.omittedAuthored.includes("mobile-header-controls-fit"));
  assert.ok(filtered.cases.every((test) => test.machine === "study"));
});

Deno.test("host tier partition separates linkedom and playwright catalogs with parity obligations", async () => {
  const path = Deno.env.get("CORTEX_Z3_EXECUTABLE");
  if (!path) throw Error("CORTEX_Z3_EXECUTABLE is required");
  const partitioned = partitionHostCatalog(hostMachineCatalog());
  const linkedomMandatory = partitioned.linkedom.cases
    .filter((test) => test.selection === "mandatory")
    .map((test) => test.id)
    .sort();
  assert.deepEqual(linkedomMandatory, [
    "library-gallery-search",
    "library-history-and-shelves",
    "play-complete-and-progress",
    "play-next-progress",
    "play-screen-controls",
    "seeded-card-deeplink-and-flip",
    "seeded-card-navigation-and-fullscreen",
  ]);
  const playwrightMandatory = partitioned.playwright.cases.filter((test) =>
    test.selection === "mandatory"
  );
  assert.equal(playwrightMandatory.length, 49);
  assert.ok(
    !partitioned.linkedom.cases.some((test) =>
      test.machine === "generation" || test.machine === "print-layout"
    ),
    "data-hatch screens (/generate, /print) stay out of linkedom catalog",
  );
  assert.deepEqual(
    [...partitioned.playwright.demoted].sort(),
    linkedomMandatory,
  );
  for (const id of linkedomMandatory) {
    const demotedCase = partitioned.playwright.cases.find((test) => test.id === id);
    assert.ok(demotedCase, `Missing demoted parity case ${id}`);
    assert.equal(demotedCase.selection, "budgeted");
    assert.deepEqual(demotedCase.covers, [`parity:${id}`]);
  }

  const compiled = compileMachineCases(
    partitioned.playwright.machines,
    partitioned.playwright.cases,
  );
  const required = compiled.cases.filter((test) =>
    test.selection === "mandatory"
  );
  const base = {
    cases: compiled.cases,
    obligations: [...new Set(compiled.cases.flatMap((test) => test.covers))]
      .map((id) => ({
        id,
        weight: id.startsWith("transition:") ||
            id.startsWith("visual:") ||
            id.startsWith("parity:")
          ? 1
          : 0,
      })),
    workers: hostWorkers(undefined),
    resources: {
      openFuel: 2,
      checkpointFuel: 1,
      checkpointSize: 1,
      storageBudget: 0,
    },
    requiredCases: required.map((test) => test.id),
  };
  const solve = (input: Parameters<typeof planNativeExecution>[1]) =>
    planNativeExecution({ path, version: "4.15.4" }, input);

  const zero = await planBudgetedExecution(
    { ...base, generatedFuelBudget: 0 },
    solve,
  );
  assert.equal(zero.status, "sat");
  if (zero.status !== "sat") throw Error("Expected mandatory Playwright plan");
  assert.equal(zero.cases.length, 49);
  assert.equal(zero.operations.opens, 13);
  assert.ok(
    zero.workers.filter((worker) => worker.groups.length > 0).length > 1,
    "multi-worker Playwright planning spreads independent machines across workers",
  );
  assert.equal(zero.budget.generatedFuel, 0);

  const funded = await planBudgetedExecution(
    { ...base, generatedFuelBudget: 8 },
    solve,
  );
  assert.equal(funded.status, "sat");
  if (funded.status !== "sat") throw Error("Expected funded Playwright plan");
  assert.ok(
    funded.budget.generatedFuel > 0 && funded.budget.generatedFuel <= 8,
  );

  const single = partitionHostCatalog(
    hostMachineCatalog("mobile-header-controls-fit"),
  ).playwright;
  const singleCompiled = compileMachineCases(single.machines, single.cases);
  const singlePlan = await planBudgetedExecution(
    {
      cases: singleCompiled.cases,
      obligations: [...new Set(singleCompiled.cases.flatMap((t) => t.covers))]
        .map((id) => ({ id, weight: id.startsWith("transition:") ? 1 : 0 })),
      workers: hostWorkers(undefined),
      resources: {
        openFuel: 2,
        checkpointFuel: 1,
        checkpointSize: 1,
        storageBudget: 0,
      },
      requiredCases: ["mobile-header-controls-fit"],
      generatedFuelBudget: 0,
    },
    solve,
  );
  assert.equal(singlePlan.status, "sat");
  if (singlePlan.status !== "sat") throw Error("Expected filtered Playwright plan");
  assert.equal(
    singlePlan.workers.filter((worker) => worker.groups.length > 0).length,
    1,
  );
});
