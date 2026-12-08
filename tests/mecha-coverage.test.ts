import { suite } from "./battery.ts";
const testCase = suite({ id: "mecha-coverage", host: "reducer", origin: "generated" });

import { reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import assert from "node:assert/strict";
import { coverAppReducer, readRootWitnesses } from "@bonisoft3/mecha/packages/machine-test/app.ts";
import { replay } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import { ReducerSession } from "@bonisoft3/mecha/packages/machine-test/reducer-session.ts";
import { executeMecha } from "@bonisoft3/omnishell/test/mecha-local.ts";
import { fileURLToPath } from "node:url";

testCase("deck press tours every declared transition and replays from its initializer", async (battery) => {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const { reducers } = JSON.parse(await Deno.readTextFile(`${app}/.pronto/check-inputs.json`));
  const artifacts = JSON.parse(await Deno.readTextFile(`${app}/.pronto/mecha-reducers.json`));
  const spec = reducers.deck_press, artifact = artifacts.deck_press;
  const roots = await readRootWitnesses(app);
  const execute = (input: unknown) => executeMecha(artifact.source, spec.fuel, input);
  const report = await coverAppReducer(spec, artifact, execute, { roots: roots.deck_press });
  battery.evidence("generated machine histories", JSON.parse(reportJson(report)));
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.gaps, []);
  assert.equal(report.covered.length, 8);
  for (const { witness, coverage } of report.roots) {
    assert.deepEqual(coverage.failures, []);
    const root = await ReducerSession.initialize(spec, execute, witness.payload, { viewers: witness.seats });
    try {
      for (const test of coverage.cases) {
        const session = await root.fork();
        try { await replay(test, session, { machine: spec.name, code: artifact.engine.sha256 }); }
        finally { await session.close(); }
      }
      assert.equal((await root.observe()).phase, "active");
      assert(coverage.cases.some(test => test.steps.some(step => step.outcome.observation.phase === "completed")));
    } finally { await root.close(); }
  }
});
