import { assertBattery } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import { planHostMachines, reportHostMachines } from "@bonisoft3/mecha/packages/machine-test/host-machine-battery.ts";
import { batterySeed } from "@bonisoft3/mecha/packages/machine-test/seed.ts";
import { executeMachineSchedule } from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { createHostLinkedomAdapter } from "./host-linkedom-adapter.ts";
import { hostGeneratedFuel, hostMachineCatalog } from "./host-machines.ts";
import { partitionHostCatalog } from "./host-tier.ts";

Deno.test("host linkedom UI machines satisfy mandatory and sampled contracts offline", async () => {
  const started = performance.now();
  const executable = Deno.env.get("MECHA_Z3_EXECUTABLE");
  if (!executable) {
    throw Error("MECHA_Z3_EXECUTABLE is required");
  }
  const { seed, source } = batterySeed();
  const generatedFuelBudget = hostGeneratedFuel(
    Deno.env.get("HOST_GENERATED_FUEL"),
  );
  const catalog = partitionHostCatalog(hostMachineCatalog()).linkedom;
  const { compiled, plan } = await planHostMachines(catalog, {
    workers: 1,
    generatedFuelBudget,
    seed,
    executable: { path: executable, version: "4.15.4" },
    obligationWeight: (id) => id.startsWith("transition:") ? 1 : 0,
  });
  if (plan.status !== "sat") throw Error(`Linkedom planning ${plan.status}`);

  const adapter = createHostLinkedomAdapter({
    appDir: new URL("../", import.meta.url),
  });
  const execution = await executeMachineSchedule(
    plan,
    compiled,
    () => adapter,
  );
  const report = reportHostMachines({ compiled, plan }, catalog.cases, execution, {
    seed,
    host: "linkedom",
    isolation: "isolated",
  });
  assertBattery(report);
  const elapsedMs = Math.round(performance.now() - started);
  console.log(
    `host-linkedom: ${report.statuses.passed}/${plan.cases.length} PASS (${catalog.cases.filter((test) => test.selection === "mandatory").length} mandatory; seed ${seed} (${source}); ${elapsedMs} ms)`,
  );
});
