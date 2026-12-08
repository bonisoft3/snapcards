import * as checkEffect from "../effects/print-check.js";
import * as sessionEffect from "../effects/print-session.js";
import "./pdf-endowment.ts";
import { createSimulator } from "./simulator.ts";
import Stripe from "stripe";

type Operation = "create" | "pay" | "read";
type Faults = {
  request?: "pass" | "drop" | "duplicate";
  response?: "pass" | "drop";
};
type Webhook = { id: string; sessionId: string; paymentId: string };
type QueuedWebhook = {
  url: string;
  headers: [string, string][];
  body: string;
};
type Observation = {
  sessionId: string;
  paymentId: string;
  providerPaid: boolean;
};
type Result = {
  delivered: boolean;
  clientPaid: boolean | null;
  commits: Operation[];
  receipts: Observation[];
  observation: Observation;
  webhookCount: number;
};
type Adapter = {
  webhooks: Webhook[];
  issue(operation: Operation, faults?: Faults): Promise<Result>;
  deliverWebhook(
    action: "pass" | "drop" | "duplicate" | "hold" | "release",
  ): Promise<number>;
  close(): Promise<void>;
};
export type Handler = (
  input: unknown,
  sink: unknown,
  secrets?: Record<string, string>,
) => Promise<{ done?: unknown; failed?: unknown }>;
type Simulator = ReturnType<typeof createSimulator>;
type Transport = (request: Request) => Promise<Response>;

const fixedNow = 1_700_000_000_000;
const orderId = "11111111-1111-4111-8111-111111111111";
const secretKey = "sk_test_payment_adapter";
const webhookSecret = "whsec_payment_adapter";
const session = sessionEffect.issue as Handler;
const defaultCheck = checkEffect.issue as Handler;

class InjectedDrop extends Error {
  constructor(readonly stage: "request" | "response") {
    super(`injected payment ${stage} drop`);
  }
}

async function verifiedWebhook(request: Request) {
  const raw = await request.text();
  const signature = request.headers.get("Stripe-Signature");
  if (!signature) {
    return new Response("missing Stripe-Signature", { status: 400 });
  }
  let event: Stripe.Event;
  try {
    event = await Stripe.webhooks.constructEventAsync(
      raw,
      signature,
      webhookSecret,
      0,
      Stripe.createSubtleCryptoProvider(),
      fixedNow,
    );
  } catch {
    return new Response("invalid webhook", { status: 400 });
  }
  const object = event.data.object as {
    id?: unknown;
    payment_intent?: unknown;
  };
  if (typeof event.id !== "string" || typeof object?.id !== "string") {
    return new Response("invalid webhook", { status: 400 });
  }
  return new Response(null, { status: 200 });
}

export async function createPaymentAdapter(
  mode: "in-process" | "http",
  options: { check?: Handler } = {},
): Promise<Adapter> {
  const webhooks: Webhook[] = [];
  const pendingWebhooks: QueuedWebhook[] = [];
  const heldWebhooks: QueuedWebhook[] = [];
  const queueWebhook = async (request: Request) => {
    const body = await request.text();
    const event = JSON.parse(body) as {
      id?: unknown;
      data?: { object?: { id?: unknown; payment_intent?: unknown } };
    };
    const object = event.data?.object;
    if (typeof event.id !== "string" || typeof object?.id !== "string") {
      throw new Error("simulator sent an invalid webhook");
    }
    webhooks.push({
      id: event.id,
      sessionId: object.id,
      paymentId: typeof object.payment_intent === "string"
        ? object.payment_intent
        : "",
    });
    pendingWebhooks.push({
      url: request.url,
      headers: [...request.headers],
      body,
    });
    return new Response(null, { status: 200 });
  };
  const check = options.check ?? defaultCheck;
  let simulator: Simulator;
  let transport: Transport;
  let shutdown: () => Promise<void>;
  let providerOrigin: string;
  if (mode === "in-process") {
    const origin = "http://payment-adapter.test";
    providerOrigin = origin;
    simulator = createSimulator({
      secretKey,
      webhookSecret,
      webhookUrl: "http://payment-webhook.test/stripe",
      checkoutOrigin: origin,
      now: () => fixedNow,
      webhookFetch: queueWebhook,
    });
    transport = (request) => simulator.fetch(request);
    shutdown = async () => {};
  } else {
    const hookServer = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      verifiedWebhook,
    );
    let providerServer: Deno.HttpServer<Deno.NetAddr> | undefined;
    try {
      const webhookUrl = `http://127.0.0.1:${hookServer.addr.port}/stripe`;
      providerServer = Deno.serve(
        { hostname: "127.0.0.1", port: 0, onListen() {} },
        (request) => simulator.fetch(request),
      );
      const provider = providerServer;
      const origin = `http://127.0.0.1:${provider.addr.port}`;
      providerOrigin = origin;
      simulator = createSimulator({
        secretKey,
        webhookSecret,
        webhookUrl,
        checkoutOrigin: origin,
        now: () => fixedNow,
        webhookFetch: queueWebhook,
      });
      transport = (request) => fetch(request);
      shutdown = async () => {
        try {
          await provider.shutdown();
        } finally {
          await hookServer.shutdown();
        }
      };
    } catch (error) {
      try {
        await providerServer?.shutdown();
      } finally {
        await hookServer.shutdown();
      }
      throw error;
    }
  }

  let providerSessionId = "";
  let clientSessionId = "";
  let closed = false;
  const deliver = async (entry: QueuedWebhook): Promise<number> => {
    const request = new Request(entry.url, {
      method: "POST",
      headers: entry.headers,
      body: entry.body,
    });
    const response = mode === "in-process"
      ? await verifiedWebhook(request)
      : await fetch(request);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`webhook receiver answered ${response.status}`);
    }
    await response.body?.cancel();
    return 1;
  };
  const takePending = () => {
    const entry = pendingWebhooks.shift();
    if (!entry) throw new Error("no queued webhook to deliver");
    return entry;
  };
  const deliverWebhook = async (
    action: "pass" | "drop" | "duplicate" | "hold" | "release",
  ): Promise<number> => {
    if (closed) throw new Error("payment adapter is closed");
    if (action === "hold") {
      heldWebhooks.push(takePending());
      return 0;
    }
    if (action === "release") {
      const entry = heldWebhooks.shift();
      if (!entry) throw new Error("no held webhook to release");
      return await deliver(entry);
    }
    const entry = takePending();
    if (action === "drop") return 0;
    if (action === "duplicate") {
      return await deliver(entry) + await deliver(entry);
    }
    return await deliver(entry);
  };
  const observe = async (id = providerSessionId): Promise<Observation> => {
    if (!id) return { sessionId: "", paymentId: "", providerPaid: false };
    const response = await transport(
      new Request(
        `${providerOrigin}/v1/checkout/sessions/${id}?expand%5B%5D=payment_intent`,
        {
          headers: {
            Authorization: `Bearer ${secretKey}`,
            "Stripe-Version": "2026-09-30.endive",
          },
        },
      ),
    );
    if (!response.ok) throw new Error(`Stripe answered ${response.status}`);
    const value = await response.json() as {
      id: string;
      payment_status: string;
      payment_intent: { id: string } | null;
    };
    return {
      sessionId: value.id,
      paymentId: value.payment_intent?.id ?? "",
      providerPaid: value.payment_status === "paid",
    };
  };

  const issue = async (
    operation: Operation,
    faults: Faults = {},
  ): Promise<Result> => {
    if (closed) throw new Error("payment adapter is closed");
    const commits: Operation[] = [];
    const receipts: Observation[] = [];
    const requestFault = faults.request ?? "pass";
    const responseFault = faults.response ?? "pass";
    let delivered = true;
    let clientPaid: boolean | null = null;
    const sink = {
      key: `print-${operation}:${orderId}`,
      origin: "https://app.example",
      blob: (key: string) => Promise.reject(new Error(`no blob ${key}`)),
      async fetch(
        path: string,
        init: {
          method?: string;
          body?: unknown;
          headers?: Record<string, string>;
        } = {},
      ) {
        if (requestFault === "drop") throw new InjectedDrop("request");
        const method = init.method ?? "GET";
        const body = init.body === undefined ? undefined : String(init.body);
        const headers = {
          ...init.headers,
          Authorization: `Bearer ${secretKey}`,
          "Idempotency-Key": `print-${operation}:${orderId}`,
          ...(body === undefined
            ? {}
            : { "Content-Type": "application/x-www-form-urlencoded" }),
        };
        const calls = requestFault === "duplicate" ? 2 : 1;
        let answer: { status: number; body: unknown } | undefined;
        for (let call = 0; call < calls; call += 1) {
          const response = await transport(
            new Request(`${providerOrigin}${path}`, {
              method,
              headers,
              ...(body === undefined ? {} : { body }),
            }),
          );
          if (response.status >= 500) {
            await response.body?.cancel();
            throw new Error(`Stripe answered ${response.status}`);
          }
          commits.push(operation);
          const raw = await response.text();
          const parsed =
            (response.headers.get("content-type") ?? "").includes("json")
              ? JSON.parse(raw)
              : raw;
          if (
            operation === "create" && response.ok &&
            typeof parsed === "object" && parsed !== null && "id" in parsed &&
            typeof parsed.id === "string"
          ) {
            providerSessionId = parsed.id;
          }
          receipts.push(await observe());
          answer = { status: response.status, body: parsed };
        }
        if (responseFault === "drop") throw new InjectedDrop("response");
        return answer!;
      },
    };
    try {
      if (operation === "create") {
        const answer = await session(
          {
            id: orderId,
            total: 100,
            currency: "usd",
            title: "Payment adapter",
            artwork: [],
            opened_epoch: fixedNow / 1000,
          },
          sink,
          { STRIPE_PUBLISHABLE_KEY: "pk_test_payment_adapter" },
        );
        if (
          answer.done && typeof answer.done === "object" &&
          "id" in answer.done && typeof answer.done.id === "string"
        ) {
          clientSessionId = answer.done.id;
        }
      } else if (operation === "pay") {
        if (!clientSessionId) {
          throw new Error("payment session has not been created");
        }
        await sink.fetch(`/c/pay/${clientSessionId}`, {
          method: "POST",
          body: "email=buyer%40example.test&action=pay&embedded=1",
        });
      } else {
        if (!clientSessionId) {
          throw new Error("payment session has not been created");
        }
        const answer = await check({
          id: orderId,
          session_id: clientSessionId,
          total: 100,
          currency: "usd",
        }, sink);
        clientPaid = "done" in answer;
      }
    } catch (error) {
      if (!(error instanceof InjectedDrop)) throw error;
      delivered = false;
    }
    await simulator.settled();
    return {
      delivered,
      clientPaid,
      commits,
      receipts,
      observation: await observe(),
      webhookCount: webhooks.length,
    };
  };

  return {
    webhooks,
    issue,
    deliverWebhook,
    async close() {
      if (closed) return;
      closed = true;
      await simulator.settled();
      await shutdown();
    },
  };
}
