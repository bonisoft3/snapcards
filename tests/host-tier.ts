import type {
  MachineAssertion,
  MachineCase,
  TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { routeAt } from "@bonisoft3/omnishell/interpreter/fragment.js";

const DEFAULT_APP_DIR = new URL("../", import.meta.url);

type HatchDetector = {
  cfg: {
    routes: Array<{ screen: string; path: string; nav?: { entries?: unknown[] }; files: { html: string } }>;
    i18n?: { default: string; locales: Record<string, { path: string }> };
    prefix?: string;
  };
  hatchScreens: Set<string>;
};

const hatchDetectors = new Map<string, HatchDetector>();

function loadHatchDetector(appDir: URL = DEFAULT_APP_DIR): HatchDetector {
  const key = appDir.href;
  const cached = hatchDetectors.get(key);
  if (cached) return cached;

  const indexRaw = JSON.parse(
    Deno.readTextFileSync(new URL(".pronto/shell/index.json", appDir)),
  ) as {
    routeOrder?: string[];
    i18n?: HatchDetector["cfg"]["i18n"];
    prefix?: string;
  };
  const routeOrder = indexRaw.routeOrder ?? [];
  const routes: HatchDetector["cfg"]["routes"] = [];
  const hatchScreens = new Set<string>();
  for (const name of routeOrder) {
    const route = JSON.parse(
      Deno.readTextFileSync(new URL(`.pronto/shell/routes/${name}.json`, appDir)),
    ) as HatchDetector["cfg"]["routes"][number];
    routes.push(route);
    const html = Deno.readTextFileSync(new URL(route.files.html, appDir));
    if (/\bdata-hatch\s*=/.test(html)) {
      hatchScreens.add(route.screen);
    }
  }
  const detector: HatchDetector = {
    cfg: { routes, i18n: indexRaw.i18n, prefix: indexRaw.prefix },
    hatchScreens,
  };
  hatchDetectors.set(key, detector);
  return detector;
}

export const LINKEDOM_OPS = new Set([
  "goto",
  "click",
  "fill",
  "select",
  "back",
  "remember",
]);

export const LINKEDOM_ORACLES = new Set([
  "no-errors",
  "visible",
  "hidden",
  "url",
  "attribute",
  "attribute-not",
  "attribute-in",
  "text",
  "value",
  "count",
  "changed",
  "same-attribute",
  "matches",
]);

export type HostCaseTier = "linkedom" | "playwright";

export type HostCaseClassification = {
  tier: HostCaseTier;
  reasons: string[];
};

export type HostCatalog = {
  machines: TestMachine[];
  cases: MachineCase[];
};

export type PartitionedHostCatalog = {
  linkedom: HostCatalog;
  playwright: HostCatalog & { demoted: string[] };
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function collectUnsupportedAssertions(
  assertions: readonly MachineAssertion[] | undefined,
  reasons: Set<string>,
) {
  for (const assertion of assertions ?? []) {
    if (!LINKEDOM_ORACLES.has(assertion.oracle)) {
      reasons.add(`oracle:${assertion.oracle}`);
    }
  }
}

export function classifyHostCase(
  machine: TestMachine,
  testCase: MachineCase,
  options?: { appDir?: URL },
): HostCaseClassification {
  const reasons = new Set<string>();
  const detector = loadHatchDetector(options?.appDir);
  const input = record(machine.input);
  if (input) {
    if ("target" in input && input.target !== undefined) {
      reasons.add(`input.target=${String(input.target)}`);
    }
    if (input.passkey === true) {
      reasons.add("input.passkey=true");
    }
  }
  const preferredLocales = typeof input?.locale === "string" ? [input.locale] : undefined;

  const transitions = new Map(machine.transitions.map((t) => [t.id, t]));
  collectUnsupportedAssertions(machine.states[machine.initial]?.assertions, reasons);
  for (const stepId of testCase.path) {
    const transition = transitions.get(stepId);
    if (!transition) {
      throw Error(`Unknown transition ${stepId} on machine ${machine.id}`);
    }
    const operation = record(transition.operation);
    const kind = operation?.kind;
    if (typeof kind !== "string" || !LINKEDOM_OPS.has(kind)) {
      reasons.add(`op:${typeof kind === "string" ? kind : "<invalid>"}`);
    }
    if (kind === "goto" && typeof operation?.path === "string" && !operation.path.includes("${")) {
      const targetUrl = new URL(operation.path, "http://app.test");
      const resolved = routeAt(detector.cfg, targetUrl.pathname, targetUrl.search, preferredLocales);
      if (resolved && detector.hatchScreens.has(resolved.route.screen)) {
        reasons.add(`screen-hatch-unit:${resolved.route.screen}`);
      }
    }
    const settled = record(operation?.settled);
    if (settled && typeof settled.oracle === "string" && !LINKEDOM_ORACLES.has(settled.oracle)) {
      reasons.add(`settled:${settled.oracle}`);
    }
    collectUnsupportedAssertions(machine.states[transition.to]?.assertions, reasons);
  }
  collectUnsupportedAssertions(testCase.assertions, reasons);

  const list = [...reasons];
  return {
    tier: list.length === 0 ? "linkedom" : "playwright",
    reasons: list,
  };
}

function filterMachinesForCases(
  machines: readonly TestMachine[],
  cases: readonly MachineCase[],
): TestMachine[] {
  const ids = new Set(cases.map((testCase) => testCase.machine));
  return machines.filter((machine) => ids.has(machine.id));
}

export function partitionHostCatalog(
  catalog: HostCatalog,
): PartitionedHostCatalog {
  const machines = new Map(catalog.machines.map((machine) => [machine.id, machine]));
  const linkedomCases: MachineCase[] = [];
  const playwrightCases: MachineCase[] = [];
  const demoted: string[] = [];

  for (const testCase of catalog.cases) {
    const machine = machines.get(testCase.machine);
    if (!machine) {
      throw Error(`Unknown machine ${testCase.machine} for case ${testCase.id}`);
    }
    const { tier } = classifyHostCase(machine, testCase);
    if (tier === "linkedom") {
      linkedomCases.push(testCase);
      if (testCase.selection === "mandatory") {
        demoted.push(testCase.id);
        playwrightCases.push({
          ...testCase,
          selection: "budgeted",
          covers: [`parity:${testCase.id}`],
        });
      }
      continue;
    }
    playwrightCases.push(testCase);
  }

  return {
    linkedom: {
      machines: filterMachinesForCases(catalog.machines, linkedomCases),
      cases: linkedomCases,
    },
    playwright: {
      machines: filterMachinesForCases(catalog.machines, playwrightCases),
      cases: playwrightCases,
      demoted,
    },
  };
}
