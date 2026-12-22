import { verification } from "@bonisoft3/pronto/verification-files.ts";
import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import { suite } from "./battery.ts";
import { reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import {
  assertCortexRequirements,
  cortexFixture,
  cortexPlanningCost,
} from "./cortex-battery.ts";

import {
  deckProgressCommandCases,
  deckProgressCommandInventory,
} from "./cortex-command-cases.ts";
import { scenarios } from "./cortex-cases.ts";
import { authoredCortexCases, cortexCases } from "./cortex-catalog.ts";
import type { RowMachine } from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import { createCortexPool } from "./cortex-pool.ts";

const inputMachines = Object.values(
  await (await verification(new URL("../", import.meta.url))).rows(),
).filter((machine) => (machine as RowMachine).cortex) as RowMachine[];
const candidates = cortexCases(inputMachines);
const planningCost = candidates.reduce(
  (sum, scenario) => sum + cortexPlanningCost(scenario),
  0,
);
const testCase = suite({
  id: "cortex-coverage",
  host: "pglite-cortex",
  origin: "generated",
  planningCost,
  budget: planningCost,
});
testCase(
  "real source changes and effect receipts cover composed charts",
  async (context) => {
    assert.equal(authoredCortexCases.length, 32);
    assert.equal(
      authoredCortexCases.reduce((n, c) => n + c.assertions.length, 0),
      86,
    );
    assert.equal(candidates.length, 149);
    assert.equal(candidates.reduce((n, c) => n + c.assertions.length, 0), 300);
    const started = performance.now();
    const fixture = await cortexFixture();
    const setupMs = performance.now() - started;
    try {
      const commandInventory = deckProgressCommandInventory(fixture.machines);
      const commandCases = deckProgressCommandCases(fixture.machines);
      assert.equal(commandInventory.declared.length, 73);
      assert.equal(commandCases.length, 72);
      const forbidden = new Proxy(fixture.session, {
        get() {
          throw new Error("database touched before requirement preflight");
        },
      });
      await assert.rejects(
        () =>
          runCortexBattery({ ...fixture, session: forbidden }, [{
            ...scenarios[0],
            requires: [{
              ...scenarios[0].requires[0],
              to: "not-a-declared-target",
            }],
          }]),
        /undeclared required transition/,
      );
      const poolStarted = performance.now();
      const pool = await createCortexPool({
        workers: 2,
        prepared: { identity: fixture.identity, machines: fixture.machines },
      });
      const poolSetupMs = performance.now() - poolStarted;
      let report: Awaited<ReturnType<typeof pool.run>>;
      try {
        report = await pool.run(candidates);
        assert.equal(report.cases.length, candidates.length);
        assert.ok(
          report.planning && report.planning.fuel <= report.planning.fuelBudget,
        );
      } finally {
        await pool.close();
      }
      await assert.rejects(() => pool.run(), /closed/);
      context.evidence("Cortex coverage", JSON.parse(reportJson(report)));
      const minimum = new Map([
        ["CardArtMachine", 8],
        ["CardRedrawMachine", 2],
        ["DeckLevelMachine", 6],
        ["DeckProgressMachine", 89],
        ["GenerationMachine", 12],
      ]);
      assert.equal(report.rowReports.length, minimum.size);
      const declared = new Map([
        ["CardArtMachine", [2, 3, 5]],
        ["CardRedrawMachine", [1, 0, 2]],
        ["DeckLevelMachine", [6, 0, 6]],
        ["DeckProgressMachine", [73, 0, 73]],
        ["GenerationMachine", [6, 4, 12]],
      ]);
      for (const machine of report.rowReports) {
        assert.deepEqual(
          machine.categories.map((category) => category.declared),
          declared.get(machine.machine),
          `${machine.machine} declaration inventory changed`,
        );
      }
      assert.equal(
        report.rowReports.reduce(
          (sum, machine) => sum + machine.declared.length,
          0,
        ),
        207,
      );
      for (const machine of report.rowReports) {
        assert.ok(
          machine.covered.length >= minimum.get(machine.machine)!,
          `${machine.machine} lost witnessed coverage`,
        );
        if (
          ["CardArtMachine", "CardRedrawMachine", "DeckLevelMachine"].includes(
            machine.machine,
          )
        ) {
          const facts = machine.categories.find((category) =>
            category.category === "facts"
          )!;
          assert.equal(
            facts.covered,
            facts.declared,
            `${machine.machine} must exercise every fact branch`,
          );
        }
      }
      for (const name of ["CardArtMachine", "GenerationMachine"]) {
        const invokes = report.rowReports.find((machine) =>
          machine.machine === name
        )!
          .categories.find((category) => category.category === "invoke")!;
        assert.equal(
          invokes.covered,
          invokes.declared,
          `${name} must exercise every receipt branch`,
        );
      }
      const progress = report.rowReports.find((machine) =>
        machine.machine === "DeckProgressMachine"
      )!;
      const commands = progress.categories.find((category) =>
        category.category === "command"
      )!;
      assert.equal(commands.covered, 67);
      assert.deepEqual(
        progress.gaps.filter((gap) =>
          commandInventory.declared.includes(gap.arrow)
        ).map((gap) => gap.arrow),
        [commandInventory.unwitnessable],
      );
      const commandResults = report.cases.slice(
        scenarios.length,
        scenarios.length + commandCases.length,
      );
      assert.equal(commandResults.length, commandCases.length);
      for (const result of commandResults) {
        assert.equal(
          result.steps.at(-1)!.outcome.trace.length,
          1,
          "each command ends at one traced DeckProgress arrow",
        );
      }
      assert.ok(
        report.execution.deliveries < report.execution.independentDeliveries,
        "shared prefixes must execute once",
      );
      assert.ok(
        report.execution.opens < candidates.length,
        "prefix sharing must not open more engines than independent cases",
      );
      const witness = report.cases.find((test) =>
        test.steps.some((step) =>
          step.outcome.trace.some((trace) => trace.key === "invoke:error")
        )
      );
      assert.ok(
        witness,
        "an actual rejected provider outcome must reach its guarded branch",
      );
      assert.throws(() =>
        assertCortexRequirements({
          id: "unwitnessed requirement",
          requires: [{
            machine: "CardArtMachine",
            key: "not-an-executed-event",
          }],
        }, witness.steps), /missing required transition/);
      context.evidence("advisory timings", {
        setupMs,
        poolSetupMs,
        executionMs: report.execution.elapsedMs,
        totalMs: performance.now() - started,
      });
    } finally {
      await fixture.session.close();
    }
  },
);
