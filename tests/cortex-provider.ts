import type { PGlite } from "@electric-sql/pglite";
import {
  createEdgeAirlock,
  type EdgeEffects,
} from "@bonisoft3/mecha/packages/mecha-edge/src/airlock.ts";
import {
  type DispatchedRun,
  dispatchRun,
} from "@bonisoft3/mecha/packages/mecha-edge/src/dispatch.ts";
import { flagHost } from "@bonisoft3/mecha/packages/flagd/host.ts";
import type { Deployment } from "@bonisoft3/mecha/services/airlock/config.ts";
import type { Effect } from "@bonisoft3/mecha/services/airlock/reentry.ts";
import * as illustrate from "../effects/illustrate-card.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ProviderImageAnswer = string | { error: string };

export type ProviderStep = {
  id: string;
  provider: {
    texts: Record<string, Json>;
    images: Array<{ match: string; answers: ProviderImageAnswer[] }>;
    defaultImage: string;
    maxPasses: number;
    maxDispatches: number;
  };
};

type Database = Pick<PGlite, "exec" | "query">;
type Declarations = Record<string, Effect>;

class ScriptProviderFault extends Error {}

export const installProviderSql = `
  CREATE SCHEMA IF NOT EXISTS machine_test;
  CREATE TABLE IF NOT EXISTS machine_test.provider_calls (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    step_id text NOT NULL,
    dispatch integer NOT NULL,
    tier text NOT NULL,
    prompt text NOT NULL,
    model text,
    options jsonb NOT NULL,
    rule_position integer,
    answer_position integer,
    response jsonb NOT NULL,
    blob_key text,
    base64 text
  );
  CREATE TABLE IF NOT EXISTS machine_test.provider_blobs (
    key text PRIMARY KEY,
    call_id bigint NOT NULL REFERENCES machine_test.provider_calls(id),
    base64 text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS machine_test.provider_counters (
    step_id text NOT NULL,
    rule_position integer NOT NULL,
    consumed integer NOT NULL DEFAULT 0,
    PRIMARY KEY (step_id, rule_position)
  );
`;

export const providerProjections = [
  {
    name: "provider_calls",
    sql: `SELECT (to_jsonb(c) - 'created_at' - 'updated_at')::text AS row
            FROM machine_test.provider_calls c ORDER BY id`,
  },
  {
    name: "provider_blobs",
    sql:
      "SELECT to_jsonb(b)::text AS row FROM machine_test.provider_blobs b ORDER BY key",
  },
  {
    name: "provider_counters",
    sql:
      "SELECT to_jsonb(c)::text AS row FROM machine_test.provider_counters c ORDER BY step_id, rule_position",
  },
];

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const base64ToBytes = (base64: string) => {
  const binary = atob(base64);
  return Uint8Array.from(binary, (byte) => byte.charCodeAt(0));
};

async function recordCall(
  db: Database,
  call: {
    stepId: string;
    dispatch: number;
    tier: string;
    prompt: string;
    model?: string;
    options: Json;
    rulePosition?: number;
    answerPosition?: number;
    response: Json;
    base64?: string;
  },
) {
  const { rows } = await db.query<{ id: number }>(
    `
    INSERT INTO machine_test.provider_calls
      (step_id, dispatch, tier, prompt, model, options, rule_position, answer_position, response, base64)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10)
    RETURNING id
  `,
    [
      call.stepId,
      call.dispatch,
      call.tier,
      call.prompt,
      call.model ?? null,
      JSON.stringify(call.options),
      call.rulePosition ?? null,
      call.answerPosition ?? null,
      JSON.stringify(call.response),
      call.base64 ?? null,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error("provider call was not recorded");
  return row.id;
}

function assertStep(step: ProviderStep) {
  for (
    const [name, value] of Object.entries({
      maxPasses: step.provider.maxPasses,
      maxDispatches: step.provider.maxDispatches,
    })
  ) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`${step.id}: ${name} must be a positive safe integer`);
    }
  }
  if (step.provider.defaultImage === "") {
    throw new Error(`${step.id}: defaultImage must be explicit`);
  }
  for (const [index, rule] of step.provider.images.entries()) {
    if (rule.match === "" || rule.answers.length === 0) {
      throw new Error(
        `${step.id}: image rule ${index + 1} needs a match and answer`,
      );
    }
    for (const [answerIndex, answer] of rule.answers.entries()) {
      if (
        typeof answer !== "string" &&
        (answer === null || typeof answer !== "object" ||
          typeof answer.error !== "string")
      ) {
        throw new Error(
          `${step.id}: image rule ${index + 1} answer ${
            answerIndex + 1
          } is malformed`,
        );
      }
    }
  }
}

export async function executeProviderStep(
  db: Database,
  declarations: Declarations,
  deployment: Deployment,
  step: ProviderStep,
) {
  assertStep(step);
  await db.exec(installProviderSql);
  let dispatches = 0;
  let harnessFailure: Error | undefined;
  const fail = (error: Error) => {
    harnessFailure ??= error;
    throw error;
  };
  const textIssue = (effect: string) => async () => {
    const answer = step.provider.texts[effect];
    if (answer === undefined) {
      return fail(
        new Error(`${step.id}: no scripted text outcome for ${effect}`),
      );
    }
    await recordCall(db, {
      stepId: step.id,
      dispatch: dispatches,
      tier: "text",
      prompt: effect,
      options: {},
      response: answer,
    });
    return answer;
  };
  const effect = (
    name: string,
    issue: EdgeEffects[string]["issue"],
  ): EdgeEffects[string] => {
    const declaration = declarations[name];
    if (declaration === undefined) {
      throw new Error(`${step.id}: effects.json lacks ${name}`);
    }
    return { declaration, issue };
  };
  const effects: EdgeEffects = {
    "smollm3-draft": effect("smollm3-draft", textIssue("smollm3-draft")),
    "heavy-draft": effect("heavy-draft", textIssue("heavy-draft")),
    "illustrate-card": effect("illustrate-card", illustrate.issue),
  };
  const asked = (tier: "cheap" | "heavy", prompt: string) =>
    `${tier} ${prompt.replace(/^Subject: a single /, "")}`;
  const imageAnswer = async (
    tier: "cheap" | "heavy",
    prompt: string,
    model: string,
    options: Json,
  ) => {
    const rulePosition = step.provider.images.findIndex((rule) =>
      prompt.includes(rule.match)
    );
    if (rulePosition < 0) {
      await recordCall(db, {
        stepId: step.id,
        dispatch: dispatches,
        tier,
        prompt,
        model,
        options,
        response: { base64: step.provider.defaultImage },
        base64: step.provider.defaultImage,
      });
      return step.provider.defaultImage;
    }
    const { rows } = await db.query<{ consumed: number }>(
      `
      INSERT INTO machine_test.provider_counters (step_id, rule_position, consumed)
      VALUES ($1, $2, 1)
      ON CONFLICT (step_id, rule_position)
      DO UPDATE SET consumed = machine_test.provider_counters.consumed + 1
      RETURNING consumed
    `,
      [step.id, rulePosition + 1],
    );
    const consumed = rows[0]?.consumed;
    if (consumed === undefined) {
      return fail(new Error("provider script counter was not recorded"));
    }
    const answer = step.provider.images[rulePosition].answers[consumed - 1];
    if (answer === undefined) {
      return fail(
        new Error(
          `${step.id}: provider image rule ${
            rulePosition + 1
          } exhausted at answer ${consumed}`,
        ),
      );
    }
    const base64 = typeof answer === "string" ? answer : undefined;
    await recordCall(db, {
      stepId: step.id,
      dispatch: dispatches,
      tier,
      prompt,
      model,
      options,
      rulePosition: rulePosition + 1,
      answerPosition: consumed,
      response: typeof answer === "string" ? { base64: answer } : answer,
      base64,
    });
    return answer;
  };
  const AI = {
    run: async (
      model: string,
      input: {
        prompt: string;
        guidance?: number;
        messages?: Array<{ role: string; content: string }>;
      },
    ) => {
      try {
        if (input.messages) {
          const words = JSON.parse(input.messages.at(-1)?.content ?? "");
          if (words.description) {
            words.description = `English for ${words.description}`;
          }
          const response = JSON.stringify(words);
          await recordCall(db, {
            stepId: step.id,
            dispatch: dispatches,
            tier: "translation",
            prompt: input.messages.at(-1)?.content ?? "",
            model,
            options: { messages: input.messages },
            response: { response },
          });
          return { response };
        }
        const prompt = asked("cheap", input.prompt);
        const answer = await imageAnswer(
          "cheap",
          prompt,
          model,
          { guidance: input.guidance ?? null },
        );
        if (typeof answer !== "string") {
          throw new ScriptProviderFault(answer.error);
        }
        return { image: answer };
      } catch (error) {
        if (error instanceof ScriptProviderFault) throw error;
        return fail(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
  const fetcher = async (url: string, init: { body: string }) => {
    try {
      const body = JSON.parse(init.body) as {
        contents: Array<{ parts: Array<{ text: string }> }>;
        generationConfig?: { imageConfig?: { aspectRatio?: string } };
      };
      const model = new URL(url).pathname.split("/").at(-1)?.split(":")[0];
      if (!model) throw new Error(`${step.id}: Gemini URL has no model`);
      const prompt = asked("heavy", body.contents[0]?.parts[0]?.text ?? "");
      const answer = await imageAnswer(
        "heavy",
        prompt,
        model,
        {
          aspectRatio: body.generationConfig?.imageConfig?.aspectRatio ?? null,
        },
      );
      return typeof answer === "string"
        ? Response.json({
          candidates: [{
            content: {
              parts: [{ inlineData: { mimeType: "image/png", data: answer } }],
            },
          }],
        })
        : new Response(
          JSON.stringify({ error: { message: answer.error } }),
          { status: 400 },
        );
    } catch (error) {
      return fail(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const blobs = {
    put: async (key: string, bytes: Uint8Array) => {
      try {
        const base64 = bytesToBase64(bytes);
        const { rows } = await db.query<{ id: number }>(
          `
        SELECT id FROM machine_test.provider_calls
         WHERE step_id = $1 AND tier IN ('cheap', 'heavy') AND blob_key IS NULL
         ORDER BY id DESC LIMIT 1
      `,
          [step.id],
        );
        const call = rows[0];
        if (!call) {
          throw new Error(`${step.id}: blob ${key} has no provider call`);
        }
        await db.query(
          `INSERT INTO machine_test.provider_blobs (key, call_id, base64) VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET base64=EXCLUDED.base64`,
          [key, call.id, base64],
        );
        await db.query(
          "UPDATE machine_test.provider_calls SET blob_key=$1, base64=$2 WHERE id=$3",
          [key, base64, call.id],
        );
      } catch (error) {
        return fail(error instanceof Error ? error : new Error(String(error)));
      }
    },
    get: async (key: string) => {
      const { rows } = await db.query<{ base64: string }>(
        "SELECT base64 FROM machine_test.provider_blobs WHERE key=$1",
        [key],
      );
      const blob = rows[0];
      if (!blob) {
        throw new Error(`${step.id}: blob ${key} is not in provider_blobs`);
      }
      return base64ToBytes(blob.base64);
    },
    url: (key: string) =>
      `/img/insecure/plain/s3://machine-test-provider/${key}`,
  };
  const host = flagHost();
  const effectFlags = async () => {
    const { rows } = await db.query<
      { key: string; definition: unknown; evaluators: unknown }
    >(
      "SELECT key, pronto_flags.effective(d) AS definition, evaluators FROM pronto_flags.definitions d WHERE definition #>> '{metadata,flagSetId}' IS NULL",
    );
    return Object.fromEntries(
      rows.map(({ key, definition, evaluators }) => {
        const doc = { flags: { [key]: definition }, $evaluators: evaluators };
        const { value } = host.execute({ doc, key, subject: null }) as {
          value: unknown;
        };
        return [key, value];
      }),
    );
  };
  for (let pass = 0; pass < step.provider.maxPasses; pass++) {
    const { rows: owed } = await db.query<{ owed: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM airlock.external_effect_ledger WHERE outcome IS NULL) AS owed",
    );
    if (!owed[0]?.owed) return;
    await db.exec(
      "UPDATE graphile_worker._private_jobs SET run_at = now() WHERE locked_at IS NULL AND run_at > now()",
    );
    const queued: DispatchedRun[] = [];
    const airlock = createEdgeAirlock({
      db: db as PGlite,
      serialize: <T>(fn: () => Promise<T>) => fn(),
      effects,
      deployment,
      dispatch: (run: DispatchedRun) => {
        queued.push(run);
        return Promise.resolve();
      },
      log: () => {},
    });
    await airlock.drain();
    const cluster = {
      effectClaim: airlock.claim,
      effectAnswer: airlock.answer,
      effectFlags,
    };
    for (const run of queued) {
      dispatches++;
      if (dispatches > step.provider.maxDispatches) {
        throw new Error(
          `${step.id}: provider dispatch limit ${step.provider.maxDispatches} exceeded`,
        );
      }
      await dispatchRun(cluster, effects, run, deployment, {}, {
        env: { AI, GEMINI_API_KEY: "test" },
        fetcher: fetcher as never,
        log: () => {},
        blobs,
      });
      if (harnessFailure) throw harnessFailure;
    }
  }
  const { rows } = await db.query<{ owed: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM airlock.external_effect_ledger WHERE outcome IS NULL) AS owed",
  );
  if (rows[0]?.owed) {
    throw new Error(
      `${step.id}: effects still owed after ${step.provider.maxPasses} passes`,
    );
  }
}
