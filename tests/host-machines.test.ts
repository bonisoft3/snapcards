import assert from "node:assert/strict";
import { planHostMachines } from "@bonisoft3/mecha/packages/machine-test/host-machine-battery.ts";
import {
  hostGeneratedFuel,
  hostMachineCatalog,
  hostWorkers,
} from "./host-machines.ts";
import { partitionHostCatalog } from "./host-tier.ts";

Deno.test("host authored histories remain mandatory at zero exploration fuel", async () => {
  const path = Deno.env.get("MECHA_Z3_EXECUTABLE");
  if (!path) throw Error("MECHA_Z3_EXECUTABLE is required");
  const catalog = hostMachineCatalog();
  const options = {
    executable: { path, version: "4.15.4" },
    seed: "host-machines",
    workers: 1,
    obligationWeight: (id: string) => id.startsWith("transition:") ? 1 : 0,
  };
  const { compiled, plan: zero } = await planHostMachines(catalog, {
    ...options, generatedFuelBudget: 0,
  });
  assert.equal(zero.status, "sat");
  if (zero.status !== "sat" || !zero.budget) throw Error("Expected a mandatory plan");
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
  const { plan: funded } = await planHostMachines(catalog, {
    ...options, generatedFuelBudget: 8,
  });
  assert.equal(funded.status, "sat");
  if (funded.status !== "sat" || !funded.budget) throw Error("Expected a joint plan");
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
  const path = Deno.env.get("MECHA_Z3_EXECUTABLE");
  if (!path) throw Error("MECHA_Z3_EXECUTABLE is required");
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

  const options = {
    executable: { path, version: "4.15.4" },
    seed: "host-tiers",
    workers: hostWorkers(undefined),
    obligationWeight: (id: string) => /^(transition|visual|parity):/.test(id) ? 1 : 0,
  };
  const { plan: zero } = await planHostMachines(partitioned.playwright, {
    ...options, generatedFuelBudget: 0,
  });
  assert.equal(zero.status, "sat");
  if (zero.status !== "sat" || !zero.budget) throw Error("Expected mandatory Playwright plan");
  assert.equal(zero.cases.length, 49);
  assert.equal(zero.operations.opens, 13);
  assert.ok(
    zero.workers.filter((worker) => worker.groups.length > 0).length > 1,
    "multi-worker Playwright planning spreads independent machines across workers",
  );
  assert.equal(zero.budget.generatedFuel, 0);

  const { plan: funded } = await planHostMachines(partitioned.playwright, {
    ...options, generatedFuelBudget: 8,
  });
  assert.equal(funded.status, "sat");
  if (funded.status !== "sat" || !funded.budget) throw Error("Expected funded Playwright plan");
  assert.ok(
    funded.budget.generatedFuel > 0 && funded.budget.generatedFuel <= 8,
  );

  const single = partitionHostCatalog(
    hostMachineCatalog("mobile-header-controls-fit"),
  ).playwright;
  const { plan: singlePlan } = await planHostMachines(single, {
    ...options, requiredCase: "mobile-header-controls-fit", generatedFuelBudget: 0,
  });
  assert.equal(singlePlan.status, "sat");
  if (singlePlan.status !== "sat") throw Error("Expected filtered Playwright plan");
  assert.equal(
    singlePlan.workers.filter((worker) => worker.groups.length > 0).length,
    1,
  );
});
