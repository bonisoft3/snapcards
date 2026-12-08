import assert from "node:assert/strict";
import { suite } from "./battery.ts";
import { cortexRootImage, prepareCortexFixture } from "./cortex-battery.ts";
import { cortexCases } from "./cortex-catalog.ts";
import { createCortexPool } from "./cortex-pool.ts";
import { reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";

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
    const prepared = await prepareCortexFixture();
    const inventory = cortexCases(prepared.machines);
    const required = Object.values(risks);
    const candidates = inventory.filter((c) => required.includes(c.id));
    assert.equal(
      candidates.length,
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
      const report = await pool.run(candidates, { generatedFuelBudget: 0 });
      assert.deepEqual(
        new Set(report.scenarios.map((c) => c.id)),
        new Set(required),
      );
      assert.ok(report.planning?.budget);
      assert.equal(report.planning.budget.generatedFuel, 0);
      assert.equal(report.planning.budget.totalFuel, report.planning.fuel);
      assert.ok(report.planning.budget.mandatoryFuel > 0);
      assert.equal(
        report.rowReports.reduce((n, m) => n + m.declared.length, 0),
        183,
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
      context.evidence("risk portfolio", {
        risks,
        candidates: inventory.length,
        selected: candidates.length,
        assertions: candidates.reduce((n, c) => n + c.assertions.length, 0),
        omitted: inventory.filter((c) => !required.includes(c.id)).map((c) =>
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
