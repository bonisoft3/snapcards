import assert from "node:assert/strict";
import { suite } from "./battery.ts";
import { cortexRootImage, prepareCortexFixture } from "./cortex-battery.ts";
import { authoredCortexCases, cortexCases } from "./cortex-catalog.ts";
import { createCortexPool } from "./cortex-pool.ts";
import { reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import { batterySeed } from "@bonisoft3/mecha/packages/machine-test/seed.ts";

function cortexFastGeneratedFuel(value: string | undefined): number {
  if (value === undefined || value === "") return 120;
  if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("Invalid CORTEX_FAST_GENERATED_FUEL");
  }
  return Number(value);
}

const risks = {
  "missing-word": "card-art-refuses-a-missing-word",
  "art-timeout": "card-art-provider-unknown",
  "partial-first-level": "levels-partial-failed",
  "generation-refusal": "generation-provider-failure-fans-out-a-real-deck",
  "heavy-generation-refusal":
    "generation-heavy-provider-failure-fans-out-a-real-deck",
  "local-refusal-and-retry":
    "provider-refusal-is-local-and-capacity-retries-one-card",
  "device-isolation": "provider-keeps-two-devices-on-their-own-calls",
  "redraw-incarnation-and-refusal":
    "provider-second-redraw-changes-blob-and-refusal-retains-it",
  "idempotent-advance": "business-advance-claims-on-last-card-once",
  "translation-incarnation": "translation-restart-uses-a-new-region",
  "delete-recounts": "business-deleted-card-recounts-without-extra-write",
  "owner-local-numbering":
    "business-deck-numbers-are-owner-local-and-monotonic",
  "progress-command-wiring": "deck-progress-command-02",
};
const testCase = suite({
  id: "cortex-fast",
  host: "pglite-cortex",
  origin: "authored",
});

testCase(
  "risk portfolio executes real cascades and provider boundaries",
  async (context) => {
    const start = performance.now();
    const { seed, source } = batterySeed();
    const generatedFuelBudget = cortexFastGeneratedFuel(
      Deno.env.get("CORTEX_FAST_GENERATED_FUEL"),
    );
    const prepared = await prepareCortexFixture();
    const inventory = cortexCases(prepared.machines);
    const required = [...new Set([...Object.values(risks), ...authoredCortexCases.map(c => c.id)])];
    const mandatoryCount = inventory.filter((c) => required.includes(c.id))
      .length;
    assert.equal(
      mandatoryCount,
      required.length,
      "risk portfolio references missing cases",
    );
    const rootImage = await cortexRootImage(prepared);
    const pool = await createCortexPool({
      workers: 3,
      prepared,
      rootImage,
    });
    try {
      const report = await pool.run(inventory, {
        requiredCases: required,
        generatedFuelBudget,
        budgetedPoolLimit: 12,
        seed,
      });
      const selected = report.scenarios.map((c) => c.id);
      for (const id of required) {
        assert.ok(selected.includes(id), `missing required risk case ${id}`);
      }
      assert.equal(report.planning?.seed, seed);
      assert.ok(report.planning?.budget);
      assert.equal(
        report.planning.budget.generatedFuelBudget,
        generatedFuelBudget,
      );
      assert.ok(report.planning.budget.generatedFuel <= generatedFuelBudget);
      assert.equal(report.planning.budget.totalFuel, report.planning.fuel);
      assert.ok(report.planning.budget.mandatoryFuel > 0);
      if (
        Deno.env.get("CORTEX_FAST_GENERATED_FUEL") === undefined &&
        generatedFuelBudget > 0
      ) {
        assert.ok(selected.length > required.length);
        assert.ok(report.planning.budget.generatedFuel > 0);
      }
      assert.equal(
        report.rowReports.reduce((n, m) => n + m.declared.length, 0),
        207,
      );
      assert.ok(
        report.rowReports.reduce((n, m) => n + m.covered.length, 0) >= 33,
      );
      for (const name of ["CardArtMachine", "GenerationMachine"]) {
        const invoke = report.rowReports.find((m) => m.machine === name)!
          .categories.find((c) => c.category === "invoke")!;
        assert.equal(
          invoke.covered,
          invoke.declared,
          `${name} lost a provider outcome`,
        );
      }
      const extraSelected = selected.filter((id) => !required.includes(id));
      context.evidence("risk portfolio", {
        risks,
        seed,
        seedSource: source,
        generatedFuelBudget,
        candidates: inventory.length,
        selected,
        extraSelected,
        assertions: report.scenarios.reduce((n, s) => n + s.assertions, 0),
        omitted: inventory.filter((c) => !selected.includes(c.id)).map((c) =>
          c.id
        ),
      });
      context.evidence("Cortex coverage", JSON.parse(reportJson(report)));
      context.evidence("advisory timings", {
        totalMs: performance.now() - start,
      });
    } finally {
      await pool.close();
    }
  },
);
