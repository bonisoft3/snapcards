import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import type { InputRead } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import type { SqlCaseStep } from "./cortex-cases.ts";

const noticeTag = "machine_test.cortex_read";

const inputRead = (value: unknown): InputRead => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw Error("invalid Cortex read receipt");
  }
  const receipt = value as Record<string, unknown>;
  if (
    Object.keys(receipt).length !== 3 || !Object.hasOwn(receipt, "key") ||
    !Object.hasOwn(receipt, "present") || !Object.hasOwn(receipt, "value") ||
    typeof receipt.key !== "string" || typeof receipt.present !== "boolean"
  ) throw Error("invalid Cortex read receipt");
  return { key: receipt.key, present: receipt.present, value: receipt.value };
};

export async function executeRejectedSql(
  db: PGlite,
  step: SqlCaseStep,
): Promise<InputRead[]> {
  if (!step.rejects) {
    throw Error(`${step.id}: rejected SQL needs an expected rejection`);
  }
  const details: string[] = [];
  await db.exec("SET machine_test.notice_reads = 'on'");
  try {
    let rejection: unknown;
    try {
      await db.query(step.sql, step.params, {
        onNotice(notice) {
          if (notice.message === noticeTag) {
            if (notice.detail === undefined) {
              throw Error("Cortex read notice has no detail");
            }
            details.push(notice.detail);
          }
        },
      });
    } catch (error) {
      rejection = error;
    }
    if (rejection === undefined) {
      throw Error(`${step.id}: expected SQL rejection`);
    }
    assert.ok(
      rejection instanceof Error,
      `${step.id}: SQL rejection is not an Error`,
    );
    assert.ok(
      rejection.message.includes(step.rejects.message),
      `${step.id}: unexpected rejection ${rejection.message}`,
    );
    if (step.rejects.code !== undefined) {
      assert.equal(
        (rejection as Error & { code?: string }).code,
        step.rejects.code,
        `${step.id}: unexpected rejection code`,
      );
    }
    const recovered = new Map<string, InputRead>();
    for (const detail of details) {
      const receipt = inputRead(JSON.parse(detail));
      recovered.set(receipt.key, receipt);
    }
    for (const receipt of recovered.values()) {
      await db.query(
        `INSERT INTO machine_test.cortex_reads(key, present, value)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (key) DO UPDATE
           SET present = EXCLUDED.present, value = EXCLUDED.value`,
        [
          receipt.key,
          receipt.present,
          receipt.present ? JSON.stringify(receipt.value) : null,
        ],
      );
    }
    return [...recovered.values()];
  } finally {
    await db.exec("RESET machine_test.notice_reads");
  }
}
