import type { ProviderStep } from "./cortex-provider.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type SqlCaseStep = {
  id: string;
  sql: string;
  params?: unknown[];
  rejects?: { message: string; code?: string };
};

export type EffectCaseStep = {
  id: string;
  effect: string;
  selector: {
    row?: Record<string, Json>;
    input?: Record<string, Json>;
  };
  kind: "done" | "failed" | "unknown";
  data: Json;
};

export type CortexOracle =
  | (SqlCaseStep & { expected: unknown[]; cel?: never })
  | {
    id: string;
    cel: string;
    sql?: never;
    params?: never;
    expected?: never;
    rejects?: never;
  };

export type CortexCase = {
  id: string;
  seed: SqlCaseStep[];
  steps: Array<SqlCaseStep | EffectCaseStep | ProviderStep>;
  requires: CortexTraceRequirement[];
  assertions: CortexOracle[];
};

export const sqlOracleCount = (candidate: Pick<CortexCase, "assertions">) =>
  candidate.assertions.filter((oracle) => oracle.sql !== undefined).length;

export function cortexStepFuel(step: CortexCase["steps"][number]): number {
  if ("sql" in step) return 1;
  if ("provider" in step) {
    const { maxPasses, maxDispatches } = step.provider;
    if (
      !Number.isSafeInteger(maxPasses) || maxPasses < 1 ||
      !Number.isSafeInteger(maxDispatches) || maxDispatches < 1
    ) throw new Error(`${step.id}: provider work needs finite positive bounds`);
    return maxPasses + 4 * maxDispatches;
  }
  return 4;
}

export type CortexTraceRequirement = {
  machine: string;
  state?: string;
  key: string;
  index?: number;
  to?: string;
};

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const sql = (
  id: string,
  statement: string,
  params?: unknown[],
): SqlCaseStep => ({
  id,
  sql: statement,
  ...(params === undefined ? {} : { params }),
});
const settle = (
  id: string,
  effect: string,
  row: Record<string, Json>,
  kind: EffectCaseStep["kind"],
  data: Json,
): EffectCaseStep => ({ id, effect, selector: { row }, kind, data });

const cards = (deck: string) =>
  sql(
    `seed-${deck}-cards`,
    `
  INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color)
  VALUES
    ('${deck}-1', '${deck}', 'one', '', 'run-1', 'easy', '🍎', '#fed7aa'),
    ('${deck}-2', '${deck}', 'two', '', 'run-1', 'easy', '🍐', '#fed7aa')
`,
  );

const deck = (id: string, device = "") =>
  sql(
    `seed-${id}-deck`,
    `
  INSERT INTO card_set (id, name, category, locale, region, count, cover_emoji, device, audience_key)
  VALUES ('${id}', 'Fruit', '#01 · Fruit', 'pt-BR', 'Brasil', 2, '🎨', '${device}', 'diff_kids')
`,
  );

const arts = (id: string) =>
  sql(
    `seed-${id}-art`,
    `
  INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
  VALUES
    ('${id}-1:2', '${id}-1', '${id}', 'run-1', 2, 1, 'waiting', ''),
    ('${id}-2:2', '${id}-2', '${id}', 'run-1', 2, 2, 'waiting', ''),
    ('${id}-1:3', '${id}-1', '${id}', 'run-1', 3, 1, 'waiting', ''),
    ('${id}-2:3', '${id}-2', '${id}', 'run-1', 3, 2, 'waiting', '')
`,
  );

const level2Arts = (id: string) =>
  sql(
    `seed-${id}-level2-art`,
    `
  INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
  VALUES
    ('${id}-1:2', '${id}-1', '${id}', 'run-1', 2, 1, 'waiting', ''),
    ('${id}-2:2', '${id}-2', '${id}', 'run-1', 2, 2, 'waiting', '')
`,
  );

const textReceipt = JSON.stringify([
  { word: "Caju", emoji: "🍎" },
  { word: "Manga", emoji: "🥭" },
]);

const levelOutcomes: Array<{
  id: "complete" | "partial" | "failed";
  receipts: Array<[EffectCaseStep["kind"], Json]>;
}> = [
  {
    id: "complete",
    receipts: [["done", { image: png }], ["done", { image: png }]],
  },
  {
    id: "partial",
    receipts: [["done", { image: png }], ["failed", "refused"]],
  },
  { id: "failed", receipts: [["failed", "refused"], ["unknown", "timed out"]] },
];

const settleLevel = (
  level: 2 | 3,
  deck: string,
  receipts: Array<[EffectCaseStep["kind"], Json]>,
) =>
  receipts.map(([kind, data], index) =>
    settle(
      `settle-level${level}-card${index + 1}`,
      "illustrate-card",
      { id: `${deck}-${index + 1}:${level}` },
      kind,
      data,
    )
  );

const cardArtReceipt = (kind: EffectCaseStep["kind"]): CortexTraceRequirement =>
  kind === "done"
    ? {
      machine: "CardArtMachine",
      state: "pending",
      key: "invoke:done",
      to: "drawn",
    }
    : kind === "unknown"
    ? {
      machine: "CardArtMachine",
      state: "pending",
      key: "invoke:error",
      to: "unknown",
    }
    : {
      machine: "CardArtMachine",
      state: "pending",
      key: "invoke:error",
      to: "failed",
    };

// Fixtures create initial rows; provider receipts require queued invocations.
// Required arrows are checked against traces independently of SQL assertions.
export const scenarios: CortexCase[] = [
  {
    id: "card-art-refuses-a-missing-word",
    seed: [deck("cortex-art-missing"), cards("cortex-art-missing")],
    steps: [sql(
      "create-refused-art",
      `
      INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
      VALUES ('cortex-art-missing-1:2', 'cortex-art-missing-1', 'cortex-art-missing', 'run-1', 2, 1, 'waiting', 'no usable word')
    `,
    )],
    requires: [{
      machine: "CardArtMachine",
      state: "waiting",
      key: "facts.art",
      to: "failed",
    }],
    assertions: [
      {
        id: "missing-word-failed",
        sql:
          "SELECT status, detail FROM card_art WHERE id='cortex-art-missing-1:2'",
        expected: [{ status: "failed", detail: "no usable word" }],
      },
    ],
  },
  ...(["done", "failed", "unknown"] as const).map((kind): CortexCase => {
    const id = "cortex-art";
    const expected = kind === "done" ? "drawn" : kind;
    return {
      id: `card-art-provider-${kind}`,
      seed: [deck(id), cards(id)],
      steps: [
        sql(
          "create-art",
          `
        INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
        VALUES ('${id}-1:2', '${id}-1', '${id}', 'run-1', 2, 1, 'waiting', '')
      `,
        ),
        settle(
          "settle-provider",
          "illustrate-card",
          { id: `${id}-1:2` },
          kind,
          kind === "done" ? { image: png } : "provider refused",
        ),
      ],
      requires: [cardArtReceipt(kind)],
      assertions: [
        {
          id: "art-settled",
          sql: `SELECT status FROM card_art WHERE id='${id}-1:2'`,
          expected: [{ status: expected }],
        },
        ...(kind === "done"
          ? [{
            id: "image-persisted",
            sql: `SELECT back FROM flashcard WHERE id='${id}-1'`,
            expected: [{ back: png }],
          }]
          : []),
      ],
    };
  }),
  ...(["done", "failed", "unknown"] as const).map((kind): CortexCase => ({
    id: `redraw-restarts-${kind}-art`,
    seed: [deck("cortex-redraw"), cards("cortex-redraw")],
    steps: [
      sql(
        "create-level3-art",
        `
        INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
        VALUES ('cortex-redraw-1:3', 'cortex-redraw-1', 'cortex-redraw', 'run-1', 3, 1, 'waiting', '')
      `,
      ),
      settle(
        "settle-first-art",
        "illustrate-card",
        { id: "cortex-redraw-1:3" },
        kind,
        kind === "done" ? { image: png } : "provider refused",
      ),
      sql(
        "reader-requests-redraw",
        "UPDATE flashcard SET description='a ripe caju', redraw='drawing' WHERE id='cortex-redraw-1'",
      ),
      settle(
        "settle-redraw",
        "illustrate-card",
        { id: "cortex-redraw-1:3" },
        "done",
        { image: png },
      ),
    ],
    requires: [{
      machine: "CardRedrawMachine",
      state: "drawing",
      key: "facts.redraw",
      to: "settled",
    }],
    assertions: [
      {
        id: "redraw-uses-a-new-invocation",
        sql:
          "SELECT status, redraws FROM card_art WHERE id='cortex-redraw-1:3'",
        expected: [{ status: "drawn", redraws: 1 }],
      },
      {
        id: "reader-command-settles",
        sql: "SELECT redraw FROM flashcard WHERE id='cortex-redraw-1'",
        expected: [{ redraw: "settled" }],
      },
    ],
  })),
  {
    id: "complete-levels-redraw-through-the-reader-command",
    seed: [deck("cortex-levels"), cards("cortex-levels")],
    steps: [
      arts("cortex-levels"),
      sql("drain-started-levels", "SELECT snapcards_count_art()"),
      settle(
        "draw-level2-card1",
        "illustrate-card",
        { id: "cortex-levels-1:2" },
        "done",
        { image: png },
      ),
      settle(
        "draw-level2-card2",
        "illustrate-card",
        { id: "cortex-levels-2:2" },
        "done",
        { image: png },
      ),
      sql("drain-level2", "SELECT snapcards_count_art()"),
      settle(
        "draw-level3-card1",
        "illustrate-card",
        { id: "cortex-levels-1:3" },
        "done",
        { image: png },
      ),
      settle(
        "draw-level3-card2",
        "illustrate-card",
        { id: "cortex-levels-2:3" },
        "done",
        { image: png },
      ),
      sql("drain-complete-levels", "SELECT snapcards_count_art()"),
      // This is the public reader command. Its redraw chart action returns the
      // level-three art to waiting and creates a new ledger key via redraws.
      sql(
        "reader-requests-redraw",
        "UPDATE flashcard SET description='a ripe caju', redraw='drawing' WHERE id='cortex-levels-1'",
      ),
      sql("drain-reopened-level", "SELECT snapcards_count_art()"),
      settle(
        "redraw-card1",
        "illustrate-card",
        { id: "cortex-levels-1:3" },
        "done",
        { image: png },
      ),
      sql("drain-redraw", "SELECT snapcards_count_art()"),
    ],
    requires: [
      {
        machine: "CardRedrawMachine",
        state: "drawing",
        key: "facts.redraw",
        to: "settled",
      },
      {
        machine: "DeckLevelMachine",
        state: "complete",
        key: "facts.level",
        to: "running",
      },
      {
        machine: "DeckProgressMachine",
        state: "drawing3_complete",
        key: "facts.progress",
        to: "done",
      },
    ],
    assertions: [
      {
        id: "levels-complete",
        sql:
          "SELECT level, status FROM deck_level WHERE set_id='cortex-levels' ORDER BY level",
        expected: [{ level: 2, status: "complete" }, {
          level: 3,
          status: "complete",
        }],
      },
      {
        id: "progress-done",
        sql: "SELECT run, status FROM deck_progress WHERE id='cortex-levels'",
        expected: [{ run: "run-1", status: "done" }],
      },
      {
        id: "redraw-settled",
        sql: "SELECT redraw FROM flashcard WHERE id='cortex-levels-1'",
        expected: [{ redraw: "settled" }],
      },
    ],
  },
  ...levelOutcomes.flatMap((level2) =>
    levelOutcomes.map((level3): CortexCase => {
      const progress = level2.id === "complete" && level3.id === "complete"
        ? "done"
        : level2.id === "failed" && level3.id === "failed"
        ? "failed"
        : "partial";
      return {
        id: `levels-${level2.id}-${level3.id}`,
        seed: [deck("cortex-levels"), cards("cortex-levels")],
        steps: [
          arts("cortex-levels"),
          sql("drain-started-levels", "SELECT snapcards_count_art()"),
          ...settleLevel(2, "cortex-levels", level2.receipts),
          sql("drain-level2", "SELECT snapcards_count_art()"),
          ...settleLevel(3, "cortex-levels", level3.receipts),
          sql("drain-level3", "SELECT snapcards_count_art()"),
        ],
        requires: [
          {
            machine: "DeckLevelMachine",
            state: "running",
            key: "facts.level",
            to: level2.id,
          },
          {
            machine: "DeckProgressMachine",
            state: `drawing3_${level2.id}`,
            key: "facts.progress",
            to: progress,
          },
        ],
        assertions: [
          {
            id: "level-partition",
            sql:
              "SELECT level, status FROM deck_level WHERE set_id='cortex-levels' ORDER BY level",
            expected: [{ level: 2, status: level2.id }, {
              level: 3,
              status: level3.id,
            }],
          },
          {
            id: "progress-partition",
            sql: "SELECT status FROM deck_progress WHERE id='cortex-levels'",
            expected: [{ status: progress }],
          },
        ],
      };
    })
  ),
  ...levelOutcomes.map((level): CortexCase => ({
    id: `level2-${level.id}-before-level3-exists`,
    seed: [deck("cortex-level2-only"), cards("cortex-level2-only")],
    steps: [
      level2Arts("cortex-level2-only"),
      sql("drain-started-level2", "SELECT snapcards_count_art()"),
      ...settleLevel(2, "cortex-level2-only", level.receipts),
      sql("drain-terminal-level2", "SELECT snapcards_count_art()"),
    ],
    requires: [{
      machine: "DeckProgressMachine",
      state: "drawing2",
      key: "facts.progress",
      to: `drawn2_${level.id}`,
    }],
    assertions: [
      {
        id: "level2-terminal",
        sql: "SELECT status FROM deck_level WHERE id='cortex-level2-only:2'",
        expected: [{ status: level.id }],
      },
      {
        id: "progress-before-level3",
        sql: "SELECT status FROM deck_progress WHERE id='cortex-level2-only'",
        expected: [{ status: `drawn2_${level.id}` }],
      },
    ],
  })),
  ...levelOutcomes.flatMap((level2) =>
    levelOutcomes.map((level3): CortexCase => {
      const progress = level2.id === "complete" && level3.id === "complete"
        ? "done"
        : level2.id === "failed" && level3.id === "failed"
        ? "failed"
        : "partial";
      return {
        id: `sequential-levels-${level2.id}-${level3.id}`,
        seed: [deck("cortex-sequential"), cards("cortex-sequential")],
        steps: [
          level2Arts("cortex-sequential"),
          sql("drain-started-level2", "SELECT snapcards_count_art()"),
          ...settleLevel(2, "cortex-sequential", level2.receipts),
          sql("drain-terminal-level2", "SELECT snapcards_count_art()"),
          sql(
            "create-level3-art",
            `
          INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
          VALUES
            ('cortex-sequential-1:3', 'cortex-sequential-1', 'cortex-sequential', 'run-1', 3, 1, 'waiting', ''),
            ('cortex-sequential-2:3', 'cortex-sequential-2', 'cortex-sequential', 'run-1', 3, 2, 'waiting', '')
        `,
          ),
          sql("drain-started-level3", "SELECT snapcards_count_art()"),
          ...settleLevel(3, "cortex-sequential", level3.receipts),
          sql("drain-terminal-level3", "SELECT snapcards_count_art()"),
        ],
        requires: [
          {
            machine: "DeckProgressMachine",
            state: `drawn2_${level2.id}`,
            key: "facts.progress",
            to: `drawing3_${level2.id}`,
          },
          {
            machine: "DeckProgressMachine",
            state: `drawing3_${level2.id}`,
            key: "facts.progress",
            to: progress,
          },
        ],
        assertions: [
          {
            id: "sequential-levels-terminal",
            sql:
              "SELECT level, status FROM deck_level WHERE set_id='cortex-sequential' ORDER BY level",
            expected: [{ level: 2, status: level2.id }, {
              level: 3,
              status: level3.id,
            }],
          },
          {
            id: "sequential-progress-terminal",
            sql:
              "SELECT status FROM deck_progress WHERE id='cortex-sequential'",
            expected: [{ status: progress }],
          },
        ],
      };
    })
  ),
  ...(["partial", "failed"] as const).map((initial): CortexCase => {
    const first = initial === "partial"
      ? levelOutcomes[1].receipts
      : levelOutcomes[2].receipts;
    return {
      id: `deck-level-${initial}-reopens-on-a-real-redraw`,
      seed: [deck("cortex-reopen"), cards("cortex-reopen")],
      steps: [
        sql(
          "create-level3-art",
          `
          INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail)
          VALUES
            ('cortex-reopen-1:3', 'cortex-reopen-1', 'cortex-reopen', 'run-1', 3, 1, 'waiting', ''),
            ('cortex-reopen-2:3', 'cortex-reopen-2', 'cortex-reopen', 'run-1', 3, 2, 'waiting', '')
        `,
        ),
        ...settleLevel(3, "cortex-reopen", first),
        sql("drain-terminal-level3", "SELECT snapcards_count_art()"),
        sql(
          "reader-requests-redraw",
          "UPDATE flashcard SET description='a ripe caju', redraw='drawing' WHERE id='cortex-reopen-2'",
        ),
        sql("drain-reopened-level3", "SELECT snapcards_count_art()"),
        settle(
          "settle-redraw",
          "illustrate-card",
          { id: "cortex-reopen-2:3" },
          "done",
          { image: png },
        ),
        sql("drain-redrawn-level3", "SELECT snapcards_count_art()"),
      ],
      requires: [{
        machine: "DeckLevelMachine",
        state: initial,
        key: "facts.level",
        to: "running",
      }],
      assertions: [
        {
          id: "redraw-changes-terminal-partition",
          sql: "SELECT status FROM deck_level WHERE id='cortex-reopen:3'",
          expected: [{
            status: initial === "partial" ? "complete" : "partial",
          }],
        },
        {
          id: "redraw-settles",
          sql: "SELECT redraw FROM flashcard WHERE id='cortex-reopen-2'",
          expected: [{ redraw: "settled" }],
        },
      ],
    };
  }),
  {
    id: "generation-claims-both-slots-from-real-deck-facts",
    seed: [deck("cortex-generation", "0000000000000001")],
    steps: [
      cards("cortex-generation"),
      settle(
        "cheap-text",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "done",
        { cards_json: textReceipt },
      ),
      sql("advance-heavy-after-fan-out", "SELECT snapcards_advance_decks()"),
      settle(
        "heavy-text",
        "heavy-draft",
        { id: "0000000000000001:draft-heavy" },
        "done",
        { cards_json: textReceipt },
      ),
    ],
    requires: [
      {
        machine: "GenerationMachine",
        state: "idle",
        key: "facts.text",
        to: "drafting",
      },
      {
        machine: "GenerationMachine",
        state: "illustrating",
        key: "invoke:done",
        to: "done",
      },
    ],
    assertions: [
      {
        id: "both-slots-settled",
        sql:
          "SELECT id, status FROM generation_draft WHERE id LIKE '0000000000000001:draft-%' ORDER BY id",
        expected: [{ id: "0000000000000001:draft-cheap", status: "done" }, {
          id: "0000000000000001:draft-heavy",
          status: "done",
        }],
      },
      {
        id: "text-created-art",
        sql:
          "SELECT level, count(*)::integer AS count FROM card_art WHERE set_id='cortex-generation' GROUP BY level ORDER BY level",
        expected: [{ level: 2, count: 2 }, { level: 3, count: 2 }],
      },
    ],
  },
  {
    id: "generation-provider-failure-fans-out-a-real-deck",
    seed: [deck("cortex-generation", "0000000000000001")],
    steps: [
      cards("cortex-generation"),
      settle(
        "cheap-text",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "failed",
        "refused",
      ),
      sql("drain-failed-text-art", "SELECT snapcards_count_art()"),
    ],
    requires: [
      {
        machine: "GenerationMachine",
        state: "drafting",
        key: "invoke:error",
        to: "failed",
      },
      {
        machine: "CardArtMachine",
        state: "waiting",
        key: "facts.art",
        to: "failed",
      },
    ],
    assertions: [
      {
        id: "cheap-failed",
        sql:
          "SELECT status FROM generation_draft WHERE id='0000000000000001:draft-cheap'",
        expected: [{ status: "failed" }],
      },
      {
        id: "refusal-is-materialized",
        sql:
          "SELECT status, count(*)::integer AS count FROM card_art WHERE set_id='cortex-generation' GROUP BY status",
        expected: [{ status: "failed", count: 2 }],
      },
    ],
  },
  {
    id: "generation-heavy-provider-failure-fans-out-a-real-deck",
    seed: [deck("cortex-generation", "0000000000000001")],
    steps: [
      cards("cortex-generation"),
      settle(
        "cheap-text",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "done",
        { cards_json: textReceipt },
      ),
      sql("advance-heavy-after-fan-out", "SELECT snapcards_advance_decks()"),
      settle(
        "heavy-text",
        "heavy-draft",
        { id: "0000000000000001:draft-heavy" },
        "failed",
        "refused",
      ),
    ],
    requires: [
      {
        machine: "GenerationMachine",
        state: "illustrating",
        key: "invoke:error",
        to: "failed",
      },
      {
        machine: "CardArtMachine",
        state: "waiting",
        key: "facts.art",
        to: "failed",
      },
    ],
    assertions: [
      {
        id: "heavy-failed",
        sql:
          "SELECT status FROM generation_draft WHERE id='0000000000000001:draft-heavy'",
        expected: [{ status: "failed" }],
      },
      {
        id: "heavy-refusal-is-materialized",
        sql:
          "SELECT level, status, count(*)::integer AS count FROM card_art WHERE set_id='cortex-generation' GROUP BY level, status ORDER BY level, status",
        expected: [{ level: 2, status: "pending", count: 2 }, {
          level: 3,
          status: "failed",
          count: 2,
        }],
      },
    ],
  },
  {
    id: "generation-failed-claims-the-next-real-card-run",
    seed: [deck("cortex-generation", "0000000000000001")],
    steps: [
      cards("cortex-generation"),
      settle(
        "cheap-text",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "failed",
        "refused",
      ),
      sql(
        "start-next-card-run",
        "UPDATE flashcard SET hint='run-2' WHERE set_id='cortex-generation'",
      ),
      sql("advance-next-card-run", "SELECT snapcards_advance_decks()"),
    ],
    requires: [{
      machine: "GenerationMachine",
      state: "failed",
      key: "facts.text",
      to: "drafting",
    }],
    assertions: [
      {
        id: "next-run-is-pending",
        sql:
          "SELECT status, region FROM generation_draft WHERE id='0000000000000001:draft-cheap'",
        expected: [{ status: "drafting", region: "Brasil :: run-2" }],
      },
      {
        id: "next-run-has-a-pending-receipt",
        sql:
          "SELECT input->>'region' AS region FROM airlock.external_effect_ledger WHERE effect='smollm3-draft' AND outcome IS NULL",
        expected: [{ region: "Brasil :: run-2" }],
      },
    ],
  },
  {
    id: "generation-done-claims-the-next-real-card-run",
    seed: [deck("cortex-generation", "0000000000000001")],
    steps: [
      cards("cortex-generation"),
      settle(
        "cheap-text",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "done",
        { cards_json: textReceipt },
      ),
      sql("advance-heavy-after-fan-out", "SELECT snapcards_advance_decks()"),
      settle(
        "heavy-text",
        "heavy-draft",
        { id: "0000000000000001:draft-heavy" },
        "done",
        { cards_json: textReceipt },
      ),
      // A later run cannot displace an image invocation still owed for this
      // card. Settle this run through the normal effect path before advancing.
      settle(
        "draw-first-run-level2-card1",
        "illustrate-card",
        { id: "cortex-generation-1:2" },
        "done",
        { image: png },
      ),
      settle(
        "draw-first-run-level2-card2",
        "illustrate-card",
        { id: "cortex-generation-2:2" },
        "done",
        { image: png },
      ),
      sql("drain-first-run-level2", "SELECT snapcards_count_art()"),
      settle(
        "draw-first-run-level3-card1",
        "illustrate-card",
        { id: "cortex-generation-1:3" },
        "done",
        { image: png },
      ),
      settle(
        "draw-first-run-level3-card2",
        "illustrate-card",
        { id: "cortex-generation-2:3" },
        "done",
        { image: png },
      ),
      sql("drain-first-run-level3", "SELECT snapcards_count_art()"),
      // A generated deck's next run is named by its persisted card hints; this
      // is the same durable fact the advance hatch reads, not a slot-state edit.
      sql(
        "start-next-card-run",
        "UPDATE flashcard SET hint='run-2' WHERE set_id='cortex-generation'",
      ),
      sql("advance-next-card-run", "SELECT snapcards_advance_decks()"),
      settle(
        "cheap-next-run-failed",
        "smollm3-draft",
        { id: "0000000000000001:draft-cheap" },
        "failed",
        "refused",
      ),
    ],
    requires: [
      {
        machine: "GenerationMachine",
        state: "done",
        key: "facts.text",
        to: "drafting",
      },
      {
        machine: "GenerationMachine",
        state: "drafting",
        key: "invoke:error",
        to: "failed",
      },
    ],
    assertions: [
      {
        id: "second-run-failure-is-recorded",
        sql:
          "SELECT status, region FROM generation_draft WHERE id='0000000000000001:draft-cheap'",
        expected: [{ status: "failed", region: "Brasil :: run-2" }],
      },
      {
        id: "second-run-art-replaces-a-settled-first-run",
        sql:
          "SELECT run, count(*)::integer AS count FROM card_art WHERE set_id='cortex-generation' AND level=2 GROUP BY run ORDER BY run",
        expected: [{ run: "run-2", count: 2 }],
      },
    ],
  },
];
