import type { RowMachine } from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import { deckProgressCommandCases } from "./cortex-command-cases.ts";
import {
  type CortexCase,
  type CortexOracle,
  scenarios,
} from "./cortex-cases.ts";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const generation = "0000000000000001";

const only = (table: string, scope: string, predicate: string) =>
  `rows.${table}.filter(r, ${scope}).size() == 1 && rows.${table}.exists(r, ${scope} && ${predicate})`;
const levels = (set: string, level2: string, level3: string) =>
  `rows.deck_level.filter(l, l.set_id == "${set}").size() == 2 && rows.deck_level.exists(l, l.set_id == "${set}" && l.level == 2 && l.status == "${level2}") && rows.deck_level.exists(l, l.set_id == "${set}" && l.level == 3 && l.status == "${level3}")`;
const progress = (id: string, status: string) =>
  only(
    "deck_progress",
    `r.id == "${id}"`,
    `r.status == "${status}"`,
  );
const partition = (first: string, second: string) =>
  first == "complete" && second == "complete"
    ? "done"
    : first == "failed" && second == "failed"
    ? "failed"
    : "partial";

function scenarioPredicate(caseId: string, oracleId: string): string {
  if (caseId === "card-art-refuses-a-missing-word") {
    if (oracleId === "missing-word-failed") {
      return only(
        "card_art",
        `r.id == "cortex-art-missing-1:2"`,
        `r.status == "failed" && r.detail == "no usable word"`,
      );
    }
  }
  const provider = /^card-art-provider-(done|failed|unknown)$/.exec(caseId);
  if (provider) {
    const status = provider[1] === "done" ? "drawn" : provider[1];
    if (oracleId === "art-settled") {
      return only(
        "card_art",
        `r.id == "cortex-art-1:2"`,
        `r.status == "${status}"`,
      );
    }
    if (provider[1] === "done" && oracleId === "image-persisted") {
      return only("flashcard", `r.id == "cortex-art-1"`, `r.back == "${png}"`);
    }
  }
  const redraw = /^redraw-restarts-(done|failed|unknown)-art$/.exec(caseId);
  if (redraw) {
    if (oracleId === "redraw-uses-a-new-invocation") {
      return only(
        "card_art",
        `r.id == "cortex-redraw-1:3"`,
        `r.status == "drawn" && r.redraws == 1`,
      );
    }
    if (oracleId === "reader-command-settles") {
      return only(
        "flashcard",
        `r.id == "cortex-redraw-1"`,
        `r.redraw == "settled"`,
      );
    }
  }
  if (caseId === "complete-levels-redraw-through-the-reader-command") {
    if (oracleId === "levels-complete") {
      return levels("cortex-levels", "complete", "complete");
    }
    if (oracleId === "progress-done") {
      return only(
        "deck_progress",
        `r.id == "cortex-levels"`,
        `r.run == "run-1" && r.status == "done"`,
      );
    }
    if (oracleId === "redraw-settled") {
      return only(
        "flashcard",
        `r.id == "cortex-levels-1"`,
        `r.redraw == "settled"`,
      );
    }
  }
  const levelPair =
    /^levels-(complete|partial|failed)-(complete|partial|failed)$/.exec(caseId);
  if (levelPair) {
    const [first, second] = levelPair.slice(1);
    if (oracleId === "level-partition") {
      return levels("cortex-levels", first, second);
    }
    if (oracleId === "progress-partition") {
      return progress("cortex-levels", partition(first, second));
    }
  }
  const level2 = /^level2-(complete|partial|failed)-before-level3-exists$/.exec(
    caseId,
  );
  if (level2) {
    if (oracleId === "level2-terminal") {
      return only(
        "deck_level",
        `r.id == "cortex-level2-only:2"`,
        `r.status == "${level2[1]}"`,
      );
    }
    if (oracleId === "progress-before-level3") {
      return progress("cortex-level2-only", `drawn2_${level2[1]}`);
    }
  }
  const sequential =
    /^sequential-levels-(complete|partial|failed)-(complete|partial|failed)$/
      .exec(caseId);
  if (sequential) {
    const [first, second] = sequential.slice(1);
    if (oracleId === "sequential-levels-terminal") {
      return levels("cortex-sequential", first, second);
    }
    if (oracleId === "sequential-progress-terminal") {
      return progress("cortex-sequential", partition(first, second));
    }
  }
  const reopen = /^deck-level-(partial|failed)-reopens-on-a-real-redraw$/.exec(
    caseId,
  );
  if (reopen) {
    if (oracleId === "redraw-changes-terminal-partition") {
      return only(
        "deck_level",
        `r.id == "cortex-reopen:3"`,
        `r.status == "${reopen[1] === "partial" ? "complete" : "partial"}"`,
      );
    }
    if (oracleId === "redraw-settles") {
      return only(
        "flashcard",
        `r.id == "cortex-reopen-2"`,
        `r.redraw == "settled"`,
      );
    }
  }
  if (caseId === "generation-claims-both-slots-from-real-deck-facts") {
    if (oracleId === "both-slots-settled") {
      return `rows.generation_draft.filter(d, d.id.startsWith("${generation}:draft-")).size() == 2 && rows.generation_draft.exists(d, d.id == "${generation}:draft-cheap" && d.status == "done") && rows.generation_draft.exists(d, d.id == "${generation}:draft-heavy" && d.status == "done")`;
    }
    if (oracleId === "text-created-art") {
      return `rows.card_art.filter(a, a.set_id == "cortex-generation").size() == 4 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 2).size() == 2 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 3).size() == 2`;
    }
  }
  if (caseId === "generation-provider-failure-fans-out-a-real-deck") {
    if (oracleId === "cheap-failed") {
      return only(
        "generation_draft",
        `r.id == "${generation}:draft-cheap"`,
        `r.status == "failed"`,
      );
    }
    if (oracleId === "refusal-is-materialized") {
      return `rows.card_art.filter(a, a.set_id == "cortex-generation").size() == 2 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.status == "failed").size() == 2`;
    }
  }
  if (caseId === "generation-heavy-provider-failure-fans-out-a-real-deck") {
    if (oracleId === "heavy-failed") {
      return only(
        "generation_draft",
        `r.id == "${generation}:draft-heavy"`,
        `r.status == "failed"`,
      );
    }
    if (oracleId === "heavy-refusal-is-materialized") {
      return `rows.card_art.filter(a, a.set_id == "cortex-generation").size() == 4 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 2 && a.status == "pending").size() == 2 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 3 && a.status == "failed").size() == 2`;
    }
  }
  if (caseId === "generation-failed-claims-the-next-real-card-run") {
    if (oracleId === "next-run-is-pending") {
      return only(
        "generation_draft",
        `r.id == "${generation}:draft-cheap"`,
        `r.status == "drafting" && r.region == "Brasil :: run-2"`,
      );
    }
    if (oracleId === "next-run-has-a-pending-receipt") {
      return `rows.effects.filter(e, e.effect == "smollm3-draft" && e.outcome == null).size() == 1 && rows.effects.exists(e, e.effect == "smollm3-draft" && e.outcome == null && e.input.region == "Brasil :: run-2")`;
    }
  }
  if (caseId === "generation-done-claims-the-next-real-card-run") {
    if (oracleId === "second-run-failure-is-recorded") {
      return only(
        "generation_draft",
        `r.id == "${generation}:draft-cheap"`,
        `r.status == "failed" && r.region == "Brasil :: run-2"`,
      );
    }
    if (oracleId === "second-run-art-replaces-a-settled-first-run") {
      return `rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 2).size() == 2 && rows.card_art.filter(a, a.set_id == "cortex-generation" && a.level == 2 && a.run == "run-2").size() == 2`;
    }
  }
  throw new Error(`unknown generated scenario oracle ${caseId}:${oracleId}`);
}

function commandPredicates(case_: CortexCase): Record<string, string> {
  const requirement = case_.requires[0];
  if (
    !requirement || case_.requires.length !== 1 ||
    requirement.machine !== "DeckProgressMachine" ||
    requirement.state === undefined || requirement.index === undefined ||
    requirement.to === undefined
  ) {
    throw new Error(`unknown generated command template ${case_.id}`);
  }
  const [trace, invariant] = case_.assertions;
  if (
    !trace || !invariant || case_.assertions.length !== 2 ||
    !trace.id.endsWith("-trace") || !invariant.id.endsWith("-row-invariant")
  ) {
    throw new Error(`unknown generated command oracle ${case_.id}`);
  }
  return {
    [trace.id]:
      `rows.cortex_trace.filter(t, t.deck_progress && t.row_key == "cortex-commands").size() == 1 && rows.cortex_trace.exists(t, t.deck_progress && t.row_key == "cortex-commands" && t.state == "${requirement.state}" && t.key == "${requirement.key}" && t.index == ${requirement.index} && t.target == "${requirement.to}")`,
    [invariant.id]:
      `rows.deck_progress.filter(p, p.id == "cortex-commands").size() == 1 && rows.deck_progress.exists(p, p.id == "cortex-commands" && p.run == "run-1" && p.status == "${requirement.to}") && rows.deck_level.filter(l, l.set_id == "cortex-commands" && l.run == "run-1").size() == 0`,
  };
}

function celAssertions(
  case_: CortexCase,
  predicates: Record<string, string>,
): CortexOracle[] {
  return case_.assertions.map((oracle) => {
    const cel = predicates[oracle.id];
    if (cel === undefined) {
      throw new Error(`unknown generated oracle ${case_.id}:${oracle.id}`);
    }
    return { id: oracle.id, cel };
  });
}

function generatedCases(machines: readonly RowMachine[]) {
  const commandCases = deckProgressCommandCases(machines);
  return [
    ...scenarios.map((case_) => ({
      ...structuredClone(case_),
      assertions: celAssertions(
        case_,
        Object.fromEntries(
          case_.assertions.map((
            oracle,
          ) => [oracle.id, scenarioPredicate(case_.id, oracle.id)]),
        ),
      ),
    })),
    ...commandCases.map((case_) => ({
      ...structuredClone(case_),
      assertions: celAssertions(case_, commandPredicates(case_)),
    })),
  ];
}

export function generatedCortexCases(
  machines: readonly RowMachine[],
): CortexCase[] {
  const cases = generatedCases(machines);
  if (
    cases.reduce((count, case_) => count + case_.assertions.length, 0) !== 204
  ) {
    throw new Error("generated Cortex oracle inventory changed");
  }
  return cases;
}

export function generatedOracleParityCases(
  machines: readonly RowMachine[],
): CortexCase[] {
  const cel = generatedCases(machines);
  const sql = [...scenarios, ...deckProgressCommandCases(machines)];
  if (cel.length !== sql.length) {
    throw new Error("generated Cortex case inventory changed");
  }
  return sql.map((case_, index) => {
    const predicates = cel[index].assertions;
    if (predicates.length !== case_.assertions.length) {
      throw new Error(
        `generated Cortex oracle inventory changed for ${case_.id}`,
      );
    }
    return {
      ...structuredClone(case_),
      assertions: [
        ...case_.assertions.map((oracle) => ({
          ...oracle,
          id: `sql:${oracle.id}`,
        })),
        ...predicates,
      ],
    };
  });
}
