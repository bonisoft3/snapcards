import { verification } from "@bonisoft3/pronto/verification-files.ts";
import { suite } from "./battery.ts";
const testCase = suite({ id: "mecha-coverage", host: "reducer", origin: "generated" });

import { parseReportJson, reportJson } from "@bonisoft3/mecha/packages/machine-test/history.ts";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { type AppReducer, coverAppReducer, type MachineCoverage, readRootWitnesses } from "@bonisoft3/mecha/packages/machine-test/app.ts";
import { replay } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import { ReducerSession } from "@bonisoft3/mecha/packages/machine-test/reducer-session.ts";
import { executeMecha } from "@bonisoft3/omnishell/test/mecha-local.ts";
import { fileURLToPath } from "node:url";

testCase("deck press tours every declared transition and replays from its initializer", async (battery) => {
  const app = fileURLToPath(new URL("../", import.meta.url));
  const source = Deno.env.get("MECHA_COVERAGE_SOURCE");
  let report: MachineCoverage;
  if (source) {
    const parsed = parseReportJson<{ reports: MachineCoverage[] }>(await Deno.readTextFile(resolve(app, source)));
    report = parsed.reports.find(entry => entry.machine === "deck_press")!;
    assert(report, "missing deck_press in MECHA_COVERAGE_SOURCE");
    assert(report.roots.some(root => root.coverage.cases.some(test => test.initial.phase === "active")));
  } else {
    const { declaration: spec, compiled: artifact } = await (await verification(app)).reducer<AppReducer>("deck_press");
    const roots = await readRootWitnesses(app);
    const execute = (input: unknown) => executeMecha(artifact.source, spec.fuel, input);
    report = await coverAppReducer(spec, artifact, execute, { roots: roots.deck_press });
    for (const { witness, coverage } of report.roots) {
      const root = await ReducerSession.initialize(spec, execute, witness.payload, { viewers: witness.seats });
      try {
        for (const test of coverage.cases) {
          const session = await root.fork();
          try { await replay(test, session, { machine: spec.name, code: artifact.engine.sha256 }); }
          finally { await session.close(); }
        }
        assert.equal((await root.observe()).phase, "active");
      } finally { await root.close(); }
    }
  }
  battery.evidence("generated machine histories", JSON.parse(reportJson(report)));
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.gaps, []);
  assert.equal(report.covered.length, 8);
  for (const { coverage } of report.roots) {
    assert.deepEqual(coverage.failures, []);
    assert(coverage.cases.some(test => test.steps.some(step => step.outcome.observation.phase === "completed")));
  }
});
