import assert from "node:assert/strict";
import {
  composedRowInventory,
  composedRowWalk,
} from "@bonisoft3/mecha/packages/machine-test/composed-row.ts";
import type { RowMachine } from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import type { CortexCase, SqlCaseStep } from "./cortex-cases.ts";

export type DeckProgressCommandInventory = {
  declared: readonly string[];
  observable: readonly string[];
  unwitnessable: string;
};

const sql = (
  id: string,
  statement: string,
  params?: unknown[],
): SqlCaseStep => ({
  id,
  sql: statement,
  ...(params === undefined ? {} : { params }),
});

function deckProgressMachine(machines: readonly RowMachine[]): RowMachine {
  const machine = machines.find((candidate) =>
    candidate.name === "DeckProgressMachine"
  );
  if (!machine) throw new Error("DeckProgressMachine is not declared");
  return machine;
}

export function deckProgressCommandInventory(
  machines: readonly RowMachine[],
): DeckProgressCommandInventory {
  const inventory = composedRowInventory(deckProgressMachine(machines));
  assert.deepEqual(
    inventory.unwitnessable,
    [JSON.stringify(["drafting", "drafting", 0])],
    "DeckProgress must expose only its same-state short-circuit as unwitnessable",
  );
  return {
    declared: inventory.declared,
    observable: inventory.observable,
    unwitnessable: inventory.unwitnessable[0],
  };
}

// The one deck the walk drives, with the cards its levels draw from.
const row = {
  table: "deck_progress",
  key: { id: "cortex-commands" },
  where: { run: "run-1" },
};
const seed = [
  sql(
    "seed-command-deck",
    `INSERT INTO card_set (id, name, category, locale, region, count, cover_emoji, device, audience_key)
     VALUES ('cortex-commands', 'Fruit', '#01 · Fruit', 'pt-BR', 'Brasil', 2, '🎨', '', 'diff_kids')`,
  ),
  sql(
    "seed-command-cards",
    `INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color)
     VALUES
       ('cortex-commands-1', 'cortex-commands', 'one', '', 'run-1', 'easy', '🍎', '#fed7aa'),
       ('cortex-commands-2', 'cortex-commands', 'two', '', 'run-1', 'easy', '🍐', '#fed7aa')`,
  ),
];

export function deckProgressCommandCases(
  machines: readonly RowMachine[],
): CortexCase[] {
  return composedRowWalk(deckProgressMachine(machines), row, {
    id: (ordinal) => `deck-progress-command-${String(ordinal).padStart(2, "0")}`,
  }).map((case_) => {
    const step = case_.steps.at(-1)!;
    return {
      id: case_.id,
      seed,
      steps: case_.steps,
      requires: case_.requires,
      assertions: [
        case_.trace,
        // A command moves the deck alone: no level row is drawn by a status change.
        {
          id: `${step.id}-row-invariant`,
          sql: `SELECT p.id, p.run, p.status, count(l.id)::integer AS level_count
        FROM deck_progress p
        LEFT JOIN deck_level l ON l.set_id = p.id AND l.run = p.run
        WHERE p.id=$1
        GROUP BY p.id, p.run, p.status`,
          params: [row.key.id],
          expected: [{
            id: row.key.id,
            run: row.where.run,
            status: case_.command.to,
            level_count: 0,
          }],
        },
      ],
    };
  });
}
