import { runCortexBattery } from "./cortex-reference.ts";
import assert from "node:assert/strict";
import {
  cortexFixture,
  prepareCortexFixture,
} from "./cortex-battery.ts";
import { deckProgressCommandCases } from "./cortex-command-cases.ts";
import type { CortexCase, CortexOracle, SqlCaseStep } from "./cortex-cases.ts";
import { scenarios } from "./cortex-cases.ts";
import {
  generatedCortexCases,
  generatedOracleParityCases,
} from "./cortex-generated-oracles.ts";

const findCase = (cases: readonly CortexCase[], id: string) => {
  const case_ = cases.find((candidate) => candidate.id === id);
  if (!case_) throw new Error(`missing generated case ${id}`);
  return case_;
};

const findOracle = (case_: CortexCase, id: string) => {
  const oracle = case_.assertions.find((candidate) => candidate.id === id);
  if (!oracle) throw new Error(`missing generated oracle ${case_.id}:${id}`);
  return oracle;
};

const falsified = (
  case_: CortexCase,
  oracle: CortexOracle,
  mutation: SqlCaseStep,
  kind: "sql" | "cel",
): CortexCase => ({
  ...structuredClone(case_),
  id: `${case_.id}-falsify-${mutation.id}-${kind}`,
  steps: [...structuredClone(case_.steps), structuredClone(mutation)],
  assertions: [structuredClone(oracle)],
});

async function rejectsBoth(
  fixture: Awaited<ReturnType<typeof cortexFixture>>,
  sqlCase: CortexCase,
  celCase: CortexCase,
  oracleId: string,
  mutation: SqlCaseStep,
) {
  const sqlOracle = findOracle(sqlCase, oracleId);
  const celOracle = findOracle(celCase, oracleId);
  await assert.rejects(
    () =>
      runCortexBattery(fixture, [
        falsified(sqlCase, sqlOracle, mutation, "sql"),
      ]),
    new RegExp(oracleId),
  );
  await assert.rejects(
    () =>
      runCortexBattery(fixture, [
        falsified(celCase, celOracle, mutation, "cel"),
      ]),
    new RegExp(oracleId),
  );
}

Deno.test({
  name:
    "snapcards generated SQL and CEL oracles agree and reject the same mutations",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const prepared = await prepareCortexFixture();
    const fixture = await cortexFixture(prepared);
    try {
      const cel = generatedCortexCases(prepared.machines);
      const parity = generatedOracleParityCases(prepared.machines);
      const baseline = await runCortexBattery(fixture, parity);
      assert.equal(baseline.scenarios.length, 103);
      assert.equal(
        baseline.scenarios.reduce(
          (count, scenario) => count + scenario.assertions,
          0,
        ),
        408,
      );

      await rejectsBoth(
        fixture,
        findCase(scenarios, "card-art-provider-done"),
        findCase(cel, "card-art-provider-done"),
        "art-settled",
        {
          id: "falsify-drawn-art-status",
          sql: `ALTER TABLE card_art DISABLE TRIGGER USER;
            UPDATE card_art SET status='waiting' WHERE id='cortex-art-1:2'`,
        },
      );

      const commands = deckProgressCommandCases(prepared.machines);
      const command = commands[0];
      if (!command) throw new Error("missing generated command case");
      const generatedCommand = findCase(cel, command.id);
      const requirement = command.requires[0];
      if (
        !requirement?.state || requirement.machine !== "DeckProgressMachine"
      ) {
        throw new Error(
          `unexpected generated command requirement ${command.id}`,
        );
      }
      const [trace, invariant] = command.assertions;
      if (!trace || !invariant) {
        throw new Error(
          `unexpected generated command assertions ${command.id}`,
        );
      }
      await rejectsBoth(
        fixture,
        command,
        generatedCommand,
        trace.id,
        {
          id: "falsify-command-trace",
          sql: `UPDATE machine_test.cortex_trace
            SET target='falsified'
            WHERE relation::regclass = 'public.deck_progress'::regclass
              AND row_key = to_jsonb('cortex-commands'::text)`,
        },
      );
      await rejectsBoth(
        fixture,
        command,
        generatedCommand,
        invariant.id,
        {
          id: "falsify-command-row",
          sql:
            "UPDATE deck_progress SET status=$1 WHERE id='cortex-commands' AND run='run-1'",
          params: [requirement.state],
        },
      );
    } finally {
      await fixture.session.close();
    }
  },
});
