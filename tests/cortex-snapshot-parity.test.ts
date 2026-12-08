import { suite } from "./battery.ts";
const testCase = suite({
  id: "cortex-snapshot-parity",
  host: "reducer",
  origin: "authored",
});

import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import type { CortexChart } from "@bonisoft3/pronto/cortex-sources.ts";

testCase(
  "immutable cutover matches current compiled Cortex machine and source SQL",
  async () => {
    const { compileCortexSql } = await import(
      "@bonisoft3/pronto/cortex-machine.ts"
    );
    const { compileCortexSources } = await import(
      "@bonisoft3/pronto/cortex-sources.ts"
    );
    const pronto = fileURLToPath(import.meta.resolve("@bonisoft3/pronto/"));
    // The program's inputs go to cue as a file on stdin, bound to `_input`: an
    // argument carrying them exceeds Linux's per-argument limit.
    const cue = async (cwd: string, input: unknown, expression: string) => {
      const child = new Deno.Command("cue", {
        args: ["export", ".", "-", "-e", expression, "--out", "json"],
        cwd,
        stdin: "piped",
        stdout: "piped",
        stderr: "piped",
      }).spawn();
      const writer = child.stdin.getWriter();
      await writer.write(
        new TextEncoder().encode(
          `package pronto\n_input: ${JSON.stringify(input)}\n`,
        ),
      );
      await writer.close();
      const result = await child.output();
      assert.ok(result.success, new TextDecoder().decode(result.stderr));
      return JSON.parse(new TextDecoder().decode(result.stdout));
    };
    const input = JSON.parse(
      await Deno.readTextFile(
        new URL("../.pronto/check-inputs.json", import.meta.url),
      ),
    );
    const effects = input.effects;
    assert.ok(effects, "generated effects are required");
    const cutover = await Deno.readTextFile(
      new URL("../migrations/20261105_cortex_generation.sql", import.meta.url),
    );
    // The provisioning reducers are restated since, with the origin of a write
    // on its event (20261113_origin_reducers, then 20261113_trigger_origin_reducers);
    // each earlier migration keeps what it ran.
    const snapshot = cutover + "\n" +
      await Deno.readTextFile(
        new URL(
          "../migrations/20261113_trigger_origin_reducers.sql",
          import.meta.url,
        ),
      );
    // The machines are restated since with a seed's restore, as the emitter
    // spells them now (20261121_seed_restore_machines), and a deck's conversion
    // reducer added (20261127_conversion_reducers).
    const restated = await Deno.readTextFile(
      new URL(
        "../migrations/20261121_seed_restore_machines.sql",
        import.meta.url,
      ),
    ) + "\n" +
      await Deno.readTextFile(
        new URL(
          "../migrations/20261127_conversion_reducers.sql",
          import.meta.url,
        ),
      );
    // An entity added after the cutover ships its machine in the migration that
    // adds the entity, compiled from the program itself (20261106_print_order,
    // 20261127_conversion).
    const after = new Set(["PrintOrder", "Conversion"]);
    // The cutover's triggers take the job key's digest through the bounded
    // enqueue they are wrapped in (20261028, 20261105's tail, 20261113), where the
    // emitter now spells it in the call itself (mecha's airlock.job_key).
    const asCutover = (sql: string) =>
      sql.replace(
        /job_key => airlock\.job_key\((.*?)\), max_attempts/g,
        "job_key => $1, max_attempts",
      );
    const machines = (Object.values(input.machines) as { entity: string }[])
      .filter((machine) =>
        input.entities[machine.entity]?.server && !after.has(machine.entity)
      );
    const compiledMachines: string[] = await cue(
      pronto,
      { entities: input.entities, effects, machines },
      "[for m in _input.machines {(#mechaMachineSql & {machine: m, entities: _input.entities, effects: _input.effects, runtime: false}).out}]",
    );
    for (const [index, machine] of machines.entries()) {
      const compiled = compileCortexSql(compiledMachines[index]).trim();
      assert.ok(
        restated.includes(compiled) || snapshot.includes(asCutover(compiled)),
        `cutover lacks the compiled ${machine.entity} machine`,
      );
    }
    const sources = {
      entities: input.entities,
      charts: Object.entries(
        input.cortex as Record<string, CortexChart["config"]>,
      ).filter(([, c]) =>
        c.meta?.host === "mecha" && c.meta?.migration === "019_deck_advance.sql"
      ).map(([name, config]) => ({
        config,
        setup: input.cortexImplementations[name],
      })),
    };
    assert.ok(
      snapshot.includes(
        compileCortexSources(sources.charts, sources.entities).trim(),
      ),
      "cutover lacks the compiled Cortex sources",
    );
  },
);
