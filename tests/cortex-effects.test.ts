import assert from "node:assert/strict";
import type { CortexSession } from "@bonisoft3/mecha/packages/machine-test/cortex-session.ts";
import { suite } from "./battery.ts";
import { scenarios } from "./cortex-cases.ts";
import { cortexFixture } from "./cortex-battery.ts";

const testCase = suite({
  id: "cortex-effects",
  host: "pglite-cortex",
  origin: "authored",
});

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const deliver = async (
  session: CortexSession,
  payload: unknown,
) => {
  const delivered = await session.step({
    kind: "event",
    event: "deliver",
    payload,
  });
  assert.equal(delivered.kind, "accepted");
  return delivered;
};

testCase(
  "real queued receipts select once and snapshots isolate their outcomes",
  async (battery) => {
    const fixture = await cortexFixture();
    const scenario = scenarios.find((candidate) =>
      candidate.id === "complete-levels-redraw-through-the-reader-command"
    );
    if (scenario === undefined) {
      throw new Error("Cortex card-art setup scenario is missing");
    }
    const session = await fixture.session.fork();
    try {
      for (const step of [...scenario.seed, scenario.steps[0]]) {
        await deliver(session, step);
      }
      await assert.rejects(
        () =>
          deliver(session, {
            effect: "illustrate-card",
            kind: "done",
            data: { image: png },
          }),
        /selector names 2 queued pending invocations, expected exactly one/,
      );
      await assert.rejects(
        () =>
          deliver(session, {
            effect: "illustrate-card",
            selector: { row: { id: "no-such-card-art" } },
            kind: "done",
            data: { image: png },
          }),
        /selector names 0 queued pending invocations, expected exactly one/,
      );

      const snapshot = await session.snapshot();
      const left = await snapshot.fork();
      const right = await snapshot.fork();
      try {
        await deliver(left, {
          effect: "illustrate-card",
          selector: { row: { id: "cortex-levels-1:2" } },
          kind: "done",
          data: { image: png },
        });
        await assert.rejects(
          () =>
            deliver(left, {
              effect: "illustrate-card",
              selector: { row: { id: "cortex-levels-1:2" } },
              kind: "done",
              data: { image: png },
            }),
          /selector names 0 queued pending invocations, expected exactly one/,
        );
        await deliver(right, {
          effect: "illustrate-card",
          selector: { row: { id: "cortex-levels-2:2" } },
          kind: "failed",
          data: "provider refused",
        });
        const read = (at: typeof left) =>
          at.query<{
            id: string;
            status: string;
            entered: number;
            kind: string | null;
          }>(`
				SELECT a.id, a.status, l.entered, l.outcome->>'kind' AS kind
				  FROM card_art a
				  JOIN airlock.external_effect_ledger l ON l.row->>'id' = a.id
				 WHERE a.id IN ('cortex-levels-1:2', 'cortex-levels-2:2')
				 ORDER BY a.id`);
        assert.deepEqual(await read(left), [
          {
            id: "cortex-levels-1:2",
            status: "drawn",
            entered: 1,
            kind: "done",
          },
          {
            id: "cortex-levels-2:2",
            status: "pending",
            entered: 0,
            kind: null,
          },
        ]);
        assert.deepEqual(await read(right), [
          {
            id: "cortex-levels-1:2",
            status: "pending",
            entered: 0,
            kind: null,
          },
          {
            id: "cortex-levels-2:2",
            status: "failed",
            entered: 1,
            kind: "failed",
          },
        ]);
        battery.evidence("isolated receipts", {
          left: await read(left),
          right: await read(right),
        });
      } finally {
        await left.close();
        await right.close();
      }
    } finally {
      await session.close();
      await fixture.session.close();
    }
  },
);
