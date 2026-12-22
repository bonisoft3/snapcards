import assert from "node:assert/strict";
import type { Browser, BrowserContext, Page } from "playwright";
import { createHostBrowserAdapter } from "./host-browser-adapter.ts";
import type { CommerceSession } from "./host-commerce-adapter.ts";
Deno.test("host histories close all actors and release provider holds before closing their sessions", async () => {
  const events: string[] = [];
  const checkoutCalls: [string, string][] = [];
  let serial = 0;
  const browser = {
    async newContext() {
      const id = ++serial;
      let closed = false;
      const page = {
        on() {},
        async addInitScript() {},
        async evaluate() {},
      } as unknown as Page;
      return {
        setDefaultTimeout() {},
        async newPage() {
          return page;
        },
        async close() {
          closed = true;
          events.push(`close:${id}`);
        },
        get closed() {
          return closed;
        },
      } as unknown as BrowserContext;
    },
  } as unknown as Browser;
  const adapter = createHostBrowserAdapter({
    visualFloors: { touch: 24 },
    browser: () => Promise.resolve(browser),
    base: "https://localhost:24469",
    api: "https://caddy:8443",
    ready: () => Promise.resolve(),
    checkout: (_page, base, api) => {
      checkoutCalls.push([base, api]);
      return Promise.resolve({
        control(path: string) {
          events.push(path);
          return Promise.resolve(null);
        },
      } as unknown as CommerceSession);
    },
  });
  const machine = {
    id: "fixture",
    input: { locale: "en", viewport: { width: 800, height: 600 } },
    initial: "empty",
    states: { empty: {} },
    transitions: [],
  };
  const step = (operation: { kind: string; name?: string }) =>
    adapter.transition(operation, { id: operation.kind, from: "empty", to: "empty", fuel: 1, operation }, machine);
  await adapter.open(machine);
  await assert.rejects(() => adapter.open(machine), /Previous host history/);
  await step({ kind: "commerce.init" });
  assert.deepEqual(checkoutCalls, [
    ["https://localhost:24469", "https://caddy:8443"],
  ]);
  await step({ kind: "commerce.hold-webhooks" });
  await step({ kind: "actor", name: "guest" });
  await step({ kind: "actor", name: "owner" });
  assert.equal(serial, 2);
  await adapter.close();
  assert.deepEqual(events, [
    "/_simulator/webhooks/hold",
    "/_simulator/webhooks/release",
    "close:1",
    "close:2",
  ]);
  await adapter.open(machine);
  assert.equal(serial, 3, "the next history must have a fresh session");
  await adapter.close();
  assert.deepEqual(events.slice(-1), ["close:3"]);
});
