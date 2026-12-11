import assert from "node:assert/strict";
import {
  assertBattery,
  type BatteryCaseDefinition,
  reportBattery,
} from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import { machineCaseOutcomes } from "@bonisoft3/mecha/packages/machine-test/machine-report.ts";
import { batterySeed } from "@bonisoft3/mecha/packages/machine-test/seed.ts";
import { planSolverExecution } from "@bonisoft3/mecha/packages/machine-test/solver-execution-planner.ts";
import {
  compileMachineCases,
  executeMachineSchedule,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { createHostLinkedomAdapter } from "./host-linkedom-adapter.ts";
import { hostGeneratedFuel, hostMachineCatalog } from "./host-machines.ts";
import { partitionHostCatalog } from "./host-tier.ts";

Deno.test("host linkedom UI machines satisfy mandatory and sampled contracts offline", async () => {
  const started = performance.now();
  const executable =
    Deno.env.get("CORTEX_Z3_EXECUTABLE") ??
    Deno.env.get("HOST_Z3_EXECUTABLE");
  if (!executable) {
    throw Error("CORTEX_Z3_EXECUTABLE or HOST_Z3_EXECUTABLE is required");
  }
  const { seed, source } = batterySeed();
  const generatedFuelBudget = hostGeneratedFuel(
    Deno.env.get("HOST_GENERATED_FUEL"),
  );
  const catalog = partitionHostCatalog(hostMachineCatalog()).linkedom;
  const compiled = compileMachineCases(catalog.machines, catalog.cases);
  const required = compiled.cases.filter((test) =>
    test.selection === "mandatory"
  );
  const plan = await planSolverExecution(
    {
      cases: compiled.cases,
      obligations: [...new Set(compiled.cases.flatMap((test) => test.covers))]
        .map((id) => ({
          id,
          weight: id.startsWith("transition:") ? 1 : 0,
        })),
      workers: 1,
      resources: {
        openFuel: 2,
        checkpointFuel: 1,
        checkpointSize: 1,
        storageBudget: 0,
      },
      requiredCases: required.map((test) => test.id),
    },
    {
      generatedFuelBudget,
      seed,
      executable: { path: executable, version: "4.15.4" },
    },
  );
  assert.equal(plan.status, "sat", `Linkedom planning ${plan.status}`);
  if (plan.status !== "sat") throw Error(`Linkedom planning ${plan.status}`);

  const adapter = createHostLinkedomAdapter({
    appDir: new URL("../", import.meta.url),
  });
  const execution = await executeMachineSchedule(
    plan,
    compiled,
    () => adapter,
  );
  const selected = new Set(plan.cases);
  const batteryCases: BatteryCaseDefinition[] = compiled.cases.map((test) => ({
    id: test.id,
    title: test.id,
    origin: test.selection === "mandatory" ? "authored" : "generated",
    host: "linkedom",
    isolation: "isolated",
    planningCost: test.steps.reduce(
      (sum, step) => sum + step.fuel,
      test.checkFuel + 2,
    ),
    obligations: test.covers,
    reuse: "explicit",
  }));
  const outcomes = machineCaseOutcomes(plan, catalog.cases, execution);
  const report = reportBattery(batteryCases, {
    seed,
    filter: (test) => selected.has(test.id),
    requiredObligations: [
      ...new Set(required.flatMap((test) => test.covers)),
    ],
  }, outcomes);
  assertBattery(report);
  const elapsedMs = Math.round(performance.now() - started);
  console.log(
    `host-linkedom: ${report.statuses.passed}/${plan.cases.length} PASS (${required.length} mandatory; seed ${seed} (${source}); ${elapsedMs} ms)`,
  );
});
