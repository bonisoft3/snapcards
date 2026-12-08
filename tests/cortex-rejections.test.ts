import assert from "node:assert/strict";
import { PGlite } from "npm:@electric-sql/pglite@0.5.17";
import { installCortexInputSql } from "@bonisoft3/pronto/cortex-machine.ts";
import { suite } from "./battery.ts";
import { executeRejectedSql } from "./cortex-rejections.ts";

const testCase = suite({
  id: "cortex-rejections",
  host: "pglite",
  origin: "authored",
  worker: { module: import.meta.url, size: 2 },
});

testCase(
  "rejected Cortex writes retain input receipts without invalidating unrelated edits",
  async () => {
    const db = new PGlite();
    const read = async () =>
      (await db.query(
        "SELECT key,present,value FROM machine_test.cortex_reads ORDER BY key",
      ))
        .rows;
    try {
      await db.exec(
        `${installCortexInputSql([{ key: "defined", value: { version: 1 } }])}
      CREATE TABLE unrelated_edits (id text PRIMARY KEY, value text NOT NULL);
      CREATE FUNCTION rejected_read(input_key text) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN
        RAISE NOTICE 'unrelated framework notice';
        PERFORM machine_test.cortex_read(input_key);
        RAISE EXCEPTION 'Cortex write refused' USING ERRCODE = 'check_violation';
      END;
      $$;`,
      );

      assert.deepEqual(
        await executeRejectedSql(db, {
          id: "rejected-defined-read",
          sql: "SELECT rejected_read('defined')",
          rejects: { message: "Cortex write refused", code: "23514" },
        }),
        [{ key: "defined", present: true, value: { version: 1 } }],
      );
      assert.deepEqual(await read(), [{
        key: "defined",
        present: true,
        value: { version: 1 },
      }]);

      assert.deepEqual(
        await executeRejectedSql(db, {
          id: "rejected-missing-read",
          sql: "SELECT rejected_read('missing')",
          rejects: { message: "Cortex write refused", code: "23514" },
        }),
        [{ key: "missing", present: false, value: null }],
      );
      await db.query(
        "INSERT INTO unrelated_edits VALUES ('edited', 'without a Cortex read')",
      );
      assert.deepEqual(await read(), [
        { key: "defined", present: true, value: { version: 1 } },
        { key: "missing", present: false, value: null },
      ]);

      await db.exec("DELETE FROM machine_test.cortex_reads");
      assert.deepEqual(
        await executeRejectedSql(db, {
          id: "rejected-without-input-read",
          sql: "SELECT 1 / 0",
          rejects: { message: "division by zero", code: "22012" },
        }),
        [],
      );
      assert.deepEqual(await read(), []);
    } finally {
      await db.close();
    }
  },
);
