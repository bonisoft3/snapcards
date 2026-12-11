import { parseHTML } from "linkedom";
import assert from "node:assert/strict";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
  MachineAssertion,
  TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import type { MachineAdapter } from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { describe, drawStrip, hasStrip, localizeStrip } from "@bonisoft3/omnishell/interpreter/chrome.js";
import { createCortexNavigation } from "@bonisoft3/omnishell/interpreter/cortex-navigation.js";
import { routeAt, screenEnv } from "@bonisoft3/omnishell/interpreter/fragment.js";
import { createRowAttachments } from "@bonisoft3/omnishell/interpreter/row-attachments.js";
import { loadShell } from "@bonisoft3/omnishell/load-shell.ts";
import { controlProperties } from "@bonisoft3/omnishell/server/linkedom-controls.ts";
import { fakeDataSync } from "@bonisoft3/omnishell/test/data-sync-fake.ts";
import {
  appChartBindings,
  appCluster,
  appCollections,
  appEndowments,
  appFiles,
  appHostDom,
  appI18n,
  appKinetic,
  appMessages,
  appRoutes,
  appSchema,
  appSeed,
  appUnits,
  type Route,
  topLayer,
} from "@bonisoft3/omnishell/test/screen-harness.ts";
import {
  cssRules,
  mergeSheets,
  routeSheet,
  type Sheet,
  visibility,
} from "@bonisoft3/omnishell/test/visibility.ts";
import { browserOracle } from "./host-browser-oracles.ts";

const ORIGIN = "http://app.test";
const tamedConsole = console;

type El = {
  localName: string;
  tagName?: string;
  hidden: boolean;
  inert?: boolean;
  value?: string;
  checked?: boolean;
  selectedIndex?: number;
  className: string;
  textContent: string | null;
  innerText?: string;
  parentElement: El | null;
  children: ArrayLike<El>;
  options?: ArrayLike<{ value: string; selected: boolean; textContent: string | null }>;
  dataset: Record<string, string>;
  style?: { cssText?: string };
  isConnected?: boolean;
  contains?(other: unknown): boolean;
  closest?(sel: string): El | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute?(name: string): boolean;
  matches(sel: string): boolean;
  querySelector(sel: string): El | null;
  querySelectorAll(sel: string): El[];
  append(...nodes: unknown[]): void;
  remove(): void;
  dispatchEvent(ev: unknown): boolean;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number };
};

type Doc = {
  documentElement: El & { lang: string; dir: string; scrollWidth: number };
  head: El;
  body: El;
  title: string;
  location: URL;
  createElement(tag: string): El;
  getElementById(id: string): El | null;
  querySelector(sel: string): El | null;
  querySelectorAll(sel: string): El[];
  addEventListener(type: string, fn: (ev: unknown) => void, opts?: unknown): void;
  removeEventListener(type: string, fn: (ev: unknown) => void, opts?: unknown): void;
  dispatchEvent(ev: unknown): boolean;
};

type ScreenModule = {
  interpretScreen: (
    mount: El,
    base: string,
    route: Route,
    store: ReturnType<typeof fakeDataSync>,
    params: Record<string, string>,
    env: Record<string, unknown>,
  ) => Promise<{
    cas?: string;
    links?: string[];
    pause?: () => void;
    resume?: (opts?: unknown) => Promise<void>;
    settle: () => Promise<void>;
    stop: () => Promise<void>;
  }>;
};

let screenPromise: Promise<ScreenModule> | undefined;
function loadInterpreter(): Promise<ScreenModule> {
  if (!screenPromise) {
    (globalThis as Record<string, unknown>).location = new URL(`${ORIGIN}/?clock=manual&seed=1`);
    screenPromise = import("@bonisoft3/omnishell/interpreter/screen.js").then((mod) => {
      if ((globalThis as Record<string, unknown>).__prontoClock === undefined) {
        throw Error("screen.js evaluated without __prontoClock");
      }
      return mod as unknown as ScreenModule;
    });
  }
  return screenPromise;
}

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function record(value: unknown): Record<string, JsonValue> {
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, JsonValue>;
}

function text(value: unknown): string {
  assert.equal(typeof value, "string");
  return value as string;
}

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

function installFormAndTemplateShims(
  document: Doc,
  EventCtor: new (t: string, i: { bubbles?: boolean; cancelable?: boolean }) => unknown,
) {
  const doc = document as unknown as {
    getElementById(id: string): El | null;
    _prontoIsolated?: boolean;
  };
  if (!doc._prontoIsolated) {
    doc._prontoIsolated = true;
    const own = doc.getElementById.bind(doc);
    doc.getElementById = (id: string) => {
      const found = own(id);
      return found !== null && found.closest?.("template") != null ? null : found;
    };
  }
  const formProto = Object.getPrototypeOf(document.createElement("form")) as {
    checkValidity?: () => boolean;
    reset?: () => void;
    requestSubmit?: () => void;
  };
  if (!formProto.checkValidity) {
    formProto.checkValidity = function (this: { querySelectorAll(sel: string): El[] }) {
      for (const field of this.querySelectorAll("input, select, textarea")) {
        if ((field as { disabled?: boolean }).disabled) continue;
        const val = field.value ?? "";
        if (field.hasAttribute?.("required") && val === "") return false;
      }
      return true;
    };
    formProto.reset = function () {};
    formProto.requestSubmit = function (this: { dispatchEvent(ev: unknown): boolean }) {
      this.dispatchEvent(new EventCtor("submit", { bubbles: true, cancelable: true }));
    };
  }
}

type AppBundle = {
  cfg: Record<string, unknown> & {
    routes: Route[];
    i18n?: { default: string; locales: Record<string, { path: string }> };
    brand?: { label?: string; key?: string };
    prefix?: string;
    cortex?: { actors?: Record<string, Record<string, unknown>>; [key: string]: unknown };
  };
  files: Record<string, string>;
  messages: Record<string, Record<string, unknown>>;
  seed: Record<string, Record<string, unknown>[]>;
  cluster: Awaited<ReturnType<typeof appCluster>>;
  units: Awaited<ReturnType<typeof appUnits>>;
  kinetic: Awaited<ReturnType<typeof appKinetic>>;
  hostDom: Awaited<ReturnType<typeof appHostDom>>;
  hostDomModules: Record<string, unknown>;
  schema: Awaited<ReturnType<typeof appSchema>>;
  endowments: Awaited<ReturnType<typeof appEndowments>>;
  chartBindings: Awaited<ReturnType<typeof appChartBindings>>;
  sheetsByScreen: Map<string, Sheet>;
};

async function readOptionalText(url: URL): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(url);
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return undefined;
    throw err;
  }
}

async function loadBundle(appDir: URL): Promise<AppBundle> {
  const [
    rawCfg,
    collections,
    routes,
    i18n,
    messages,
    seed,
    cluster,
    units,
    kinetic,
    hostDom,
    schema,
    endowments,
    chartBindings,
    shellCss,
    designCss,
    checkInputsJson,
  ] = await Promise.all([
    loadShell(appDir, { inlineSeed: false }),
    appCollections(appDir),
    appRoutes(appDir),
    appI18n(appDir),
    appMessages(appDir),
    appSeed(appDir),
    appCluster(appDir),
    appUnits(appDir),
    appKinetic(appDir),
    appHostDom(appDir),
    appSchema(appDir),
    appEndowments(appDir),
    appChartBindings(appDir),
    readOptionalText(new URL("shell/shell.css", appDir)),
    readOptionalText(new URL("shell/design.css", appDir)),
    readOptionalText(new URL(".pronto/check-inputs.json", appDir)),
  ]);

  if (checkInputsJson) {
    const parsed = JSON.parse(checkInputsJson) as {
      entities?: Record<string, { table?: string; seed?: Record<string, unknown>[] }>;
    };
    for (const entity of Object.values(parsed.entities ?? {})) {
      if (entity.table && Array.isArray(entity.seed) && entity.seed.length > 0 && !(seed[entity.table]?.length > 0)) {
        seed[entity.table] = entity.seed.map((row) => ({ ...row }));
      }
    }
  }
  const schemaDefaults: Record<string, Record<string, unknown>> = {};
  for (const [table, def] of Object.entries(schema ?? {})) {
    for (const field of def.fields) {
      if (field.default !== undefined) {
        (schemaDefaults[table] ??= {})[field.name] = field.default;
      } else if ((field as { defaulted?: boolean }).defaulted) {
        (schemaDefaults[table] ??= {})[field.name] =
          field.type === "timestamp" || field.type === "timestamptz"
            ? "2026-01-01T00:00:00.000Z"
            : null;
      }
    }
  }
  for (const col of collections) {
    seed[col] = (seed[col] ?? []).map((row) => ({
      ...schemaDefaults[col],
      ...row,
    }));
  }
  const mergedCluster = {
    ...cluster,
    defaults: { ...schemaDefaults, ...cluster.defaults },
  };
  const files: Record<string, string> = {};
  const perRoute = await Promise.all(routes.map((route) => appFiles(appDir, route)));
  for (const map of perRoute) Object.assign(files, map);
  for (const [loc, content] of Object.entries(messages)) {
    files[`messages/${loc}.json`] = JSON.stringify(content);
  }

  const hostDomModules: Record<string, unknown> = {};

  const baseSheets: Sheet[] = [];
  if (shellCss) baseSheets.push(cssRules(shellCss));
  if (designCss) baseSheets.push(cssRules(designCss));
  const sheetsByScreen = new Map<string, Sheet>();
  for (const route of routes) {
    sheetsByScreen.set(route.screen, mergeSheets(...baseSheets, routeSheet(route, files)));
  }

  const cfg = {
    ...(rawCfg as Record<string, unknown>),
    routes,
    i18n,
    hostDom,
    units,
    kinetic,
    schema,
    endowments,
    cortex: (rawCfg as { cortex?: Record<string, unknown> }).cortex ?? { actors: chartBindings },
  } as AppBundle["cfg"];
  return {
    cfg,
    files,
    messages,
    seed,
    cluster: mergedCluster,
    units,
    kinetic,
    hostDom,
    hostDomModules,
    schema,
    endowments,
    chartBindings,
    sheetsByScreen,
  };
}

export function createHostLinkedomAdapter(options: {
  appDir: URL;
}): MachineAdapter {
  let bundlePromise: Promise<AppBundle> | undefined;
  const getBundle = () => (bundlePromise ??= loadBundle(options.appDir));

  let cleanupSession: (() => Promise<void>) | undefined;
  let activeNavigate: ((href: string, opts?: { replace?: boolean }) => Promise<void>) | undefined;
  let activeBack: (() => Promise<void>) | undefined;
  let activeSettle: (() => Promise<void>) | undefined;
  let activeQueryAll: ((selector: string) => El[]) | undefined;
  let activeAssertActionable: ((el: El, action: string, selector: string) => void) | undefined;
  let activeEventCtor:
    | (new (type: string, init: { bubbles?: boolean; cancelable?: boolean }) => unknown)
    | undefined;
  let activeErrors: string[] = [];
  const memory = new Map<string, string | null>();
  let locale = "pt-BR";

  function resolve(value: JsonValue): JsonValue {
    if (typeof value === "string") {
      return value.replace(/\$\{([^}]+)\}/g, (_, key) => {
        const found = memory.get(key);
        assert.ok(found !== undefined && found !== null, `Missing capture ${key}`);
        return found;
      });
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, resolve(child)]),
      );
    }
    return value;
  }

  function buildQuery(assertion: MachineAssertion) {
    const params = record(resolve(assertion.params ?? {}));
    if (assertion.oracle === "url") params.ignoreQuery = ["clock", "epoch"];
    if (assertion.oracle === "changed" || assertion.oracle === "text-delta") {
      const value = memory.get(text(params.memory));
      assert.ok(value !== undefined && value !== null, "Missing remembered attribute");
      params.value = value;
    }
    return { oracle: assertion.oracle, params };
  }

  return {
    async open(machine: TestMachine) {
      assert.equal(cleanupSession, undefined, "Previous linkedom session was not closed");
      memory.clear();
      const input = record(machine.input);
      const viewport = record(input.viewport ?? { width: 1280, height: 900 });
      locale = text(input.locale ?? "pt-BR");

      const [bundle, { interpretScreen }] = await Promise.all([
        getBundle(),
        loadInterpreter(),
      ]);

      const { document: rawDoc, Event: LinkedomEvent } = parseHTML(
        "<!doctype html><html><head></head><body><div id=\"shell\"></div></body></html>",
      ) as unknown as {
        document: Doc;
        Event: new (type: string, init: { bubbles?: boolean; cancelable?: boolean }) => {
          type: string;
          defaultPrevented: boolean;
          target: El | null;
          preventDefault(): void;
        };
      };

      const sessionErrors: string[] = [];
      activeErrors = sessionErrors;

      const scope = globalThis as Record<string, unknown>;
      const prevConsoleError = tamedConsole.error;
      const prevDocument = scope.document;
      const prevWindow = scope.window;
      const prevFetch = scope.fetch;
      const prevLocalStorage = scope.localStorage;
      const prevSessionStorage = scope.sessionStorage;
      const prevGetComputedStyle = scope.getComputedStyle;
      const prevInnerWidth = scope.innerWidth;
      const prevInnerHeight = scope.innerHeight;
      const prevScrollTo = scope.scrollTo;
      const prevRAF = scope.requestAnimationFrame;
      const prevCAF = scope.cancelAnimationFrame;
      const prevMatchMedia = scope.matchMedia;
      const prevNavigation = scope.navigation;
      const prevNavigator = scope.navigator;

      const localStorage = createMemoryStorage();
      const sessionStorage = createMemoryStorage();
      localStorage.setItem(
        "pronto-consent",
        JSON.stringify({
          version: "2026-11-22",
          advertising: "denied",
          at: new Date().toISOString(),
        }),
      );

      let currentLocation = new URL(`${ORIGIN}/?clock=manual`);
      scope.location = currentLocation;
      Object.defineProperty(rawDoc, "location", {
        configurable: true,
        get: () => currentLocation,
      });

      scope.document = rawDoc;
      scope.window = scope;
      scope.innerWidth = Number(viewport.width);
      scope.innerHeight = Number(viewport.height);
      scope.scrollTo = () => {};
      scope.requestAnimationFrame = (cb: (ts: number) => void) => setTimeout(() => cb(Date.now()), 0);
      scope.cancelAnimationFrame = (id: number) => clearTimeout(id);
      scope.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {} });
      scope.localStorage = localStorage;
      scope.sessionStorage = sessionStorage;
      scope.navigator = { languages: [locale], language: locale };

      controlProperties(rawDoc as never);
      topLayer(rawDoc as never, LinkedomEvent as never);
      installFormAndTemplateShims(rawDoc, LinkedomEvent);

      let activeSheet: Sheet = { rules: [], unjudged: [] };
      const computeVis = () => visibility(rawDoc as never, activeSheet);
      const isShown = (node: El | undefined, cached?: ReturnType<typeof computeVis>) => {
        if (!node || node.isConnected === false) return false;
        const v = (cached ?? computeVis()).vis(node as never);
        return v.depth === 0;
      };

      const elProto = Object.getPrototypeOf(Object.getPrototypeOf(rawDoc.createElement("div"))) as El;
      const anchorProto = Object.getPrototypeOf(rawDoc.createElement("a")) as object;
      const prevAnchorHrefDesc = Object.getOwnPropertyDescriptor(anchorProto, "href");
      const prevRectDesc = Object.getOwnPropertyDescriptor(elProto, "getBoundingClientRect");
      Object.defineProperty(anchorProto, "href", {
        configurable: true,
        get(this: El) {
          const raw = this.getAttribute("href");
          return raw === null ? "" : new URL(raw, currentLocation.href).href;
        },
        set(this: El, value: string) {
          this.setAttribute("href", String(value));
        },
      });
      scope.getComputedStyle = (node: El) => {
        const shown = isShown(node);
        return {
          display: shown ? "block" : "none",
          visibility: "visible",
          opacity: "1",
        };
      };
      elProto.getBoundingClientRect = function (this: El) {
        return isShown(this)
          ? { left: 0, top: 0, width: 100, height: 24, right: 100, bottom: 24 }
          : { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
      };

      const rawQSA = rawDoc.querySelectorAll.bind(rawDoc);
      const queryVisible = (selector: string): El[] => {
        if (!selector.includes(":visible")) return [...rawQSA(selector)];
        const vis = computeVis();
        const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
        const matches = new Set<El>();
        for (const part of parts) {
          const wantsVisible = part.includes(":visible");
          const clean = part.replaceAll(":visible", "").trim();
          for (const el of rawQSA(clean)) {
            if (!wantsVisible || isShown(el, vis)) matches.add(el);
          }
        }
        return [...matches];
      };
      rawDoc.querySelectorAll = queryVisible;
      rawDoc.querySelector = (selector: string) => queryVisible(selector)[0] ?? null;
      rawDoc.documentElement.scrollWidth = Number(viewport.width);
      activeQueryAll = queryVisible;
      activeAssertActionable = (el, action, selector) => {
        assert.ok(isShown(el), `Target for ${action} is not visible: ${selector}`);
        const disabled = el.hasAttribute?.("disabled") ||
          el.getAttribute("disabled") !== null ||
          el.getAttribute("aria-disabled") === "true" ||
          Boolean((el as { disabled?: boolean }).disabled) ||
          Boolean(el.closest?.("fieldset[disabled]"));
        assert.ok(!disabled, `Target for ${action} is disabled: ${selector}`);
      };
      activeEventCtor = LinkedomEvent;

      const onError = (e: { error?: unknown; message?: string; preventDefault?: () => void }) => {
        e.preventDefault?.();
        const msg = e.error instanceof Error ? e.error.message : (e.message ?? String(e));
        sessionErrors.push(msg);
      };
      const onRejection = (e: { reason?: unknown; preventDefault?: () => void }) => {
        e.preventDefault?.();
        const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
        sessionErrors.push(msg);
      };
      (globalThis as unknown as EventTarget).addEventListener("error", onError as EventListener);
      (globalThis as unknown as EventTarget).addEventListener("unhandledrejection", onRejection as EventListener);

      globalThis.console = {
        ...tamedConsole,
        error: (...args: unknown[]) => {
          sessionErrors.push(args.map((arg) => arg instanceof Error ? arg.message : String(arg)).join(" "));
        },
      };

      scope.fetch = (url: unknown) => {
        const cleanPath = new URL(String(url), `${ORIGIN}/`).pathname.replace(/^\//, "");
        const source = bundle.files[cleanPath];
        if (source === undefined) {
          return Promise.reject(Error(`Linkedom fetch missing file: ${cleanPath}`));
        }
        return Promise.resolve(new Response(source));
      };

      const store = fakeDataSync(structuredClone(bundle.seed), bundle.cluster);
      const mount = rawDoc.getElementById("shell");
      assert.ok(mount, "Missing #shell container");

      const strip = hasStrip(bundle.cfg, null, false) ? drawStrip(rawDoc as never, bundle.cfg) : null;
      if (strip) rawDoc.body.insertBefore?.(strip, mount) ?? rawDoc.body.append(strip);

      const clock = (globalThis as { __prontoClock?: { advance(ms: number): number; due(): { in: number }[] } }).__prontoClock;
      const rendering = () =>
        (globalThis as { __prontoBusy?: () => { regions: number } }).__prontoBusy?.().regions ?? 0;

      const raiseIfErrored = () => {
        if (sessionErrors.length > 0) {
          throw Error(`Screen runtime errors: ${sessionErrors.join(" | ")}`);
        }
      };

      const settleAll = async (screenHandle?: { settle: () => Promise<void> }) => {
        if (screenHandle) await screenHandle.settle();
        for (let spent = 0, twice = false;;) {
          for (let turns = 0, calm = 0; calm < 3; turns++) {
            if (turns > 500) throw Error("Linkedom store never settled");
            const before = store.version;
            await macrotask();
            raiseIfErrored();
            calm = store.pendingWakes === 0 && store.version === before && rendering() === 0 ? calm + 1 : 0;
          }
          if (clock && clock.advance(0) > 0) {
            if (spent >= 60_000) throw Error("Linkedom screen clock never settled");
            const next = Math.min(Math.max(100, clock.due()[0]?.in ?? 0), 60_000 - spent);
            clock.advance(next);
            spent += next;
            continue;
          }
          const before = store.version;
          await macrotask();
          raiseIfErrored();
          if ((clock?.advance(0) ?? 0) === 0 && store.version === before && rendering() === 0) {
            if (twice) return;
            twice = true;
            continue;
          }
          twice = false;
        }
      };

      type HeldScreen = {
        key: string;
        seq: number;
        el: El;
        route: Route;
        params: Record<string, string>;
        mutationActive: boolean;
        handle?: Awaited<ReturnType<ScreenModule["interpretScreen"]>>;
      };
      const held = new Map<string, HeldScreen>();
      let current: HeldScreen | undefined;
      let seq = 0;
      const keepOf = (route: Route) => route.keep ?? 1;
      const discard = async (entry: HeldScreen) => {
        entry.mutationActive = false;
        held.delete(entry.key);
        await entry.handle?.stop();
        entry.el.remove();
      };
      const evict = async (route: Route) => {
        const mine = [...held.values()]
          .filter((e) => e.route.screen === route.screen && e !== current)
          .sort((a, b) => b.seq - a.seq);
        for (const e of mine.slice(Math.max(keepOf(route) - 1, 0))) {
          await discard(e);
        }
      };
      const historyStack: string[] = [];
      let historyIndex = -1;
      let pendingNav: Promise<void> | undefined;
      const queueNav = (fn: () => Promise<void>) => {
        const run = (pendingNav ?? Promise.resolve()).then(fn).finally(() => {
          if (pendingNav === run) pendingNav = undefined;
        });
        pendingNav = run;
        return run;
      };

      scope.navigation = {
        entries: () =>
          historyStack.map((href, idx) => ({
            key: String(idx),
            url: new URL(href, ORIGIN).href,
            index: idx,
          })),
        get currentEntry() {
          const href = historyStack[historyIndex];
          return href
            ? { key: String(historyIndex), url: new URL(href, ORIGIN).href, index: historyIndex }
            : null;
        },
        get canGoBack() {
          return historyIndex > 0;
        },
        back() {
          assert.ok(historyIndex > 0, "Cannot navigate back from initial history entry");
          historyIndex -= 1;
          return queueNav(() => navigateTo(historyStack[historyIndex], { push: false }));
        },
        traverseTo(targetKey: string) {
          const idx = Number(targetKey);
          assert.ok(
            Number.isSafeInteger(idx) && idx >= 0 && idx < historyStack.length,
            `Invalid navigation key: ${targetKey}`,
          );
          historyIndex = idx;
          return queueNav(() => navigateTo(historyStack[idx], { push: false }));
        },
      };

      const rowAttachments = createRowAttachments(
        Object.fromEntries(
          Object.entries(bundle.cfg.cortex?.actors ?? {}).filter(
            ([, binding]) => binding?.via === "rows",
          ),
        ),
      );
      let pendingNavTarget: {
        nextUrl: URL;
        route: Route;
        params: Record<string, string>;
        routeLocale: string;
        written: string;
      } | undefined;
      async function activatePending() {
        const next = pendingNavTarget;
        assert.ok(next, "No pending navigation target");
        const { nextUrl, route, params, routeLocale, written } = next;
        const key = JSON.stringify({ screen: route.screen, params, locale: routeLocale });

        if (current && current.key !== key) {
          current.mutationActive = false;
          current.handle?.pause?.();
          current.el.hidden = true;
          if (keepOf(current.route) === 0) {
            await discard(current);
          }
        }

        activeSheet = bundle.sheetsByScreen.get(route.screen) ?? { rules: [], unjudged: [] };
        let entry = held.get(key);
        if (entry) {
          entry.seq = ++seq;
          entry.mutationActive = true;
          entry.el.hidden = false;
          current = entry;
          await entry.handle?.resume?.();
          await settleAll(entry.handle);
        } else {
          const screenEl = rawDoc.createElement("div");
          screenEl.className = "shell-screen";
          mount.append(screenEl);
          for (const hatchName of (route as Route & { hatches?: string[] }).hatches ?? []) {
            const entrySpec = bundle.hostDom[hatchName];
            if (entrySpec && !Object.hasOwn(bundle.hostDomModules, entrySpec.src)) {
              bundle.hostDomModules[entrySpec.src] = await import(
                new URL(entrySpec.src, options.appDir).href
              );
            }
          }
          const fresh: HeldScreen = {
            key,
            seq: ++seq,
            el: screenEl,
            route,
            params,
            mutationActive: true,
          };
          held.set(key, fresh);
          current = fresh;
          entry = fresh;
          const env = screenEnv(bundle.cfg, {
            hostDom: bundle.hostDom,
            hostDomModules: bundle.hostDomModules,
            units: bundle.units,
            kinetic: bundle.kinetic,
            schema: bundle.schema,
            endowments: bundle.endowments,
            chartBindings: bundle.cfg.cortex?.actors ?? bundle.chartBindings,
            rowAttachments,
            routes: bundle.cfg.routes,
            i18n: bundle.cfg.i18n,
            messages: bundle.messages,
            ensureMessages: () => Promise.resolve(),
            locale: routeLocale,
            navigate: (target: string, opts?: { replace?: boolean }) =>
              navigateTo(target, { push: !opts?.replace, replace: opts?.replace }),
            mutationActive: () => fresh.mutationActive && current === fresh,
            registerMutationDrain: () => {},
            presented: Promise.resolve(),
          });
          const handle = await interpretScreen(
            screenEl,
            `${ORIGIN}/`,
            route,
            store,
            params,
            env,
          );
          fresh.handle = handle;
          await settleAll(handle);
        }
        await evict(route);

        if (strip) {
          localizeStrip(strip as never, bundle.cfg, {
            locale: routeLocale,
            here: nextUrl.pathname,
            search: nextUrl.search,
            messages: bundle.messages,
            explicitLocale: written !== bundle.cfg.i18n?.default,
          });
        }
        describe(rawDoc as never, bundle.cfg, {
          route,
          params,
          locale: routeLocale,
          written,
          el: entry.el,
          origin: ORIGIN,
        });
      }
      const cortex = bundle.cfg.cortex === undefined
        ? undefined
        : createCortexNavigation(
          bundle.cfg.cortex,
          () => activatePending(),
          (binding, spec) => rowAttachments.attach(binding, spec),
        );

      async function navigateTo(href: string, { push = true, replace = false } = {}) {
        const nextUrl = new URL(href, currentLocation.href);
        if (!nextUrl.searchParams.has("clock")) nextUrl.searchParams.set("clock", "manual");
        if (push && !replace) {
          historyStack.splice(historyIndex + 1);
          historyStack.push(nextUrl.pathname + nextUrl.search);
          historyIndex = historyStack.length - 1;
        } else if (replace) {
          historyStack[historyIndex] = nextUrl.pathname + nextUrl.search;
        }
        currentLocation = nextUrl;
        scope.location = nextUrl;

        const resolved = routeAt(bundle.cfg, nextUrl.pathname, nextUrl.search, [locale]);
        if (!resolved) {
          throw Error(`No route matches ${nextUrl.pathname}${nextUrl.search}`);
        }
        pendingNavTarget = {
          nextUrl,
          route: resolved.route,
          params: resolved.params,
          routeLocale: resolved.locale,
          written: resolved.written ?? bundle.cfg.i18n?.default ?? locale,
        };
        if (cortex) {
          await cortex.navigate({
            screen: resolved.route.screen,
            navigationType: push ? "push" : replace ? "replace" : "traverse",
          });
        } else {
          await activatePending();
        }
      }

      rawDoc.addEventListener("click", (ev) => {
        const event = ev as { defaultPrevented?: boolean; target?: El | null; preventDefault(): void };
        if (event.defaultPrevented) return;
        const anchor = event.target?.closest?.("a[href]");
        if (!anchor) return;
        const href = anchor.getAttribute("href");
        if (!href || href.startsWith("#")) return;
        const target = new URL(href, currentLocation.href);
        if (target.origin !== ORIGIN) return;
        event.preventDefault();
        void queueNav(() => navigateTo(target.pathname + target.search + target.hash));
      });

      activeNavigate = (href: string, opts) =>
        queueNav(() => navigateTo(href, { push: !opts?.replace, replace: opts?.replace }));
      activeBack = async () => {
        assert.ok(historyIndex > 0, "Cannot navigate back from initial history entry");
        historyIndex -= 1;
        await queueNav(() => navigateTo(historyStack[historyIndex], { push: false }));
      };
      activeSettle = async () => {
        while (pendingNav) await pendingNav;
        await settleAll(current?.handle);
      };

      cleanupSession = async () => {
        while (pendingNav) {
          try {
            await pendingNav;
          } catch {
            break;
          }
        }
        for (const entry of held.values()) {
          await entry.handle?.stop();
        }
        cortex?.stop();
        held.clear();
        activeNavigate = undefined;
        activeBack = undefined;
        activeSettle = undefined;
        activeQueryAll = undefined;
        activeAssertActionable = undefined;
        activeEventCtor = undefined;
        cleanupSession = undefined;

        if (prevAnchorHrefDesc) Object.defineProperty(anchorProto, "href", prevAnchorHrefDesc);
        else delete (anchorProto as { href?: unknown }).href;
        if (prevRectDesc) Object.defineProperty(elProto, "getBoundingClientRect", prevRectDesc);

        (globalThis as unknown as EventTarget).removeEventListener("error", onError as EventListener);
        (globalThis as unknown as EventTarget).removeEventListener("unhandledrejection", onRejection as EventListener);
        globalThis.console = { ...tamedConsole, error: prevConsoleError };
        scope.document = prevDocument;
        scope.window = prevWindow;
        scope.fetch = prevFetch;
        scope.localStorage = prevLocalStorage;
        scope.sessionStorage = prevSessionStorage;
        scope.getComputedStyle = prevGetComputedStyle;
        scope.innerWidth = prevInnerWidth;
        scope.innerHeight = prevInnerHeight;
        scope.scrollTo = prevScrollTo;
        scope.requestAnimationFrame = prevRAF;
        scope.cancelAnimationFrame = prevCAF;
        scope.matchMedia = prevMatchMedia;
        scope.navigation = prevNavigation;
        scope.navigator = prevNavigator;
      };
    },

    async transition(operation: JsonValue) {
      assert.ok(
        activeNavigate && activeBack && activeSettle && activeQueryAll && activeEventCtor,
        "Linkedom session is not open",
      );
      const op = record(resolve(operation));
      const scope = globalThis as Record<string, unknown>;
      const EventCtor = activeEventCtor;

      switch (op.kind) {
        case "goto":
          await activeNavigate(text(op.path));
          break;
        case "click": {
          const selector = text(op.selector);
          const matches = activeQueryAll(selector);
          assert.ok(matches.length > 0, `Missing click target: ${selector}`);
          activeAssertActionable?.(matches[0], "click", selector);
          matches[0].dispatchEvent(
            Object.assign(
              new EventCtor("click", { bubbles: true, cancelable: true }) as object,
              { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
            ),
          );
          await activeSettle();
          break;
        }
        case "fill": {
          const selector = text(op.selector);
          const matches = activeQueryAll(selector);
          assert.ok(matches.length > 0, `Missing fill target: ${selector}`);
          const target = matches[0];
          activeAssertActionable?.(target, "fill", selector);
          target.value = text(op.value);
          target.setAttribute("value", text(op.value));
          target.dispatchEvent(new EventCtor("input", { bubbles: true, cancelable: false }));
          target.dispatchEvent(new EventCtor("change", { bubbles: true, cancelable: false }));
          await activeSettle();
          break;
        }
        case "select": {
          const selector = text(op.selector);
          const matches = activeQueryAll(selector);
          assert.ok(matches.length > 0, `Missing select target: ${selector}`);
          const target = matches[0];
          activeAssertActionable?.(target, "select", selector);
          const val = text(op.value);
          target.value = val;
          if (target.options) {
            for (let i = 0; i < target.options.length; i++) {
              const option = target.options[i];
              option.selected = option.value === val;
              if (option.selected) target.selectedIndex = i;
            }
          }
          target.dispatchEvent(new EventCtor("change", { bubbles: true, cancelable: false }));
          await activeSettle();
          break;
        }
        case "back":
          await activeBack();
          break;
        case "remember": {
          const memKey = text(op.memory);
          if (op.source === "url") {
            memory.set(memKey, (scope.location as URL).href);
          } else if (op.source === "count") {
            memory.set(memKey, String(activeQueryAll(text(op.selector)).length));
          } else if (op.source === "text") {
            const first = activeQueryAll(text(op.selector))[0];
            memory.set(memKey, first ? (first.innerText ?? first.textContent ?? "") : null);
          } else {
            const first = activeQueryAll(text(op.selector))[0];
            memory.set(memKey, first ? first.getAttribute(text(op.name)) : null);
          }
          break;
        }
        default:
          throw Error(`Unsupported linkedom operation ${String(op.kind)}`);
      }
      await activeSettle();
      if (op.settled) {
        await this.assert(op.settled as unknown as MachineAssertion, {} as TestMachine);
      }
    },

    assert(assertion: MachineAssertion) {
      if (assertion.oracle === "no-errors") {
        assert.deepEqual(activeErrors, []);
        return Promise.resolve();
      }
      const evaluator = browserOracle(assertion.oracle);
      const built = buildQuery(assertion);
      const result = evaluator(JSON.stringify(built));
      const where = (globalThis as { location?: { pathname?: string } }).location?.pathname ?? "";
      assert.ok(
        typeof result !== "boolean" && result.pass,
        `${assertion.oracle} ${JSON.stringify(built.params)} at ${where}: ${JSON.stringify(result)}`,
      );
      return Promise.resolve();
    },

    async close() {
      if (cleanupSession) await cleanupSession();
      if (activeErrors.length > 0) {
        throw Error(`Linkedom session errors: ${activeErrors.join(" | ")}`);
      }
    },
  };
}
