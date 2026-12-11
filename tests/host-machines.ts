import {
  checkoutCases,
  checkoutMachines,
} from "../checkout-ui/host-machines.ts";
import {
  mapCases,
  mapMachines,
} from "../shell/units/delivery-map/host-machines.ts";
import { addHostVisualCases } from "./host-visual-machines.ts";
import { accountCases, accountMachines } from "./host-account-machine.ts";
import {
  generationCases,
  generationMachines,
} from "./host-generation-machine.ts";
import { uiCases, uiMachines } from "./host-ui-machines.ts";
import { commerceCases, commerceMachines } from "./host-commerce-machine.ts";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
  enumerateMachineCases,
  type MachineAssertion,
  type MachineCase,
  type TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

const oracle = (oracle: string, params: JsonValue = {}): MachineAssertion => ({
  oracle,
  params,
  fuel: 1,
});
const visible = (selector: string) => oracle("visible", { selector });
const theme = (value: string) =>
  oracle("attribute", {
    selector: ".shell-screen:not([hidden]) .device-scope",
    name: "data-theme",
    value,
  });
const desktop = { viewport: { width: 1280, height: 900 }, locale: "pt-BR" };
const mobile = { viewport: { width: 375, height: 812 }, locale: "pt-BR" };
const progress = oracle("changed", {
  selector: ".play-container",
  name: "data-index",
  memory: "index",
});
const study: TestMachine = {
  id: "study",
  input: desktop,
  initial: "empty",
  states: {
    empty: {},
    loaded: {
      assertions: [
        visible("#btn-next"),
        oracle("hidden", { selector: "#btn-master" }),
      ],
    },
    remembered: {},
    advanced: { assertions: [progress] },
    dark: { assertions: [theme("dark")] },
    light: { assertions: [theme("light")] },
    auto: { assertions: [theme("auto")] },
  },
  transitions: [
    {
      id: "load",
      from: "empty",
      to: "loaded",
      operation: { kind: "goto", path: "/explore" },
      fuel: 1,
    },
    {
      id: "remember-index",
      from: "loaded",
      to: "remembered",
      operation: {
        kind: "remember",
        selector: ".play-container",
        name: "data-index",
        memory: "index",
      },
      fuel: 1,
    },
    {
      id: "next",
      from: "remembered",
      to: "advanced",
      operation: { kind: "click", selector: "#btn-next", settled: progress },
      fuel: 1,
    },
    {
      id: "dark",
      from: "advanced",
      to: "dark",
      operation: {
        kind: "click",
        selector:
          '.shell-screen:not([hidden]) .theme-btn[data-theme-val="dark"]',
        settled: theme("dark"),
      },
      fuel: 1,
    },
    {
      id: "light",
      from: "dark",
      to: "light",
      operation: {
        kind: "click",
        selector:
          '.shell-screen:not([hidden]) .theme-btn[data-theme-val="light"]',
        settled: theme("light"),
      },
      fuel: 1,
    },
    {
      id: "auto",
      from: "light",
      to: "auto",
      operation: {
        kind: "click",
        selector:
          '.shell-screen:not([hidden]) .theme-btn[data-theme-val="auto"]',
        settled: theme("auto"),
      },
      fuel: 1,
    },
    {
      id: "dark-to-auto",
      from: "dark",
      to: "auto",
      operation: {
        kind: "click",
        selector:
          '.shell-screen:not([hidden]) .theme-btn[data-theme-val="auto"]',
        settled: theme("auto"),
      },
      fuel: 1,
    },
  ],
};
const phone: TestMachine = {
  id: "phone",
  input: mobile,
  initial: "empty",
  states: Object.fromEntries(
    ["empty", "english", "hebrew", "deck"].map(
      (state) => [state, {
        assertions: state === "empty" ? [] : [oracle("fits", {
          selector: state === "deck"
            ? ".shell-screen:not([hidden]) .play-header"
            : ".shell-screen:not([hidden]) .library-top-bar",
        })],
      }],
    ),
  ),
  transitions: [
    {
      id: "english",
      from: "empty",
      to: "english",
      operation: { kind: "goto", path: "/en" },
      fuel: 1,
    },
    {
      id: "hebrew",
      from: "english",
      to: "hebrew",
      operation: { kind: "goto", path: "/he" },
      fuel: 1,
    },
    {
      id: "deck",
      from: "hebrew",
      to: "deck",
      operation: {
        kind: "goto",
        path: "/en/explore/69618be6-9206-f9c7-59eb-b5e4b072cf3d",
      },
      fuel: 1,
    },
    {
      id: "english-deck",
      from: "english",
      to: "deck",
      operation: {
        kind: "goto",
        path: "/en/explore/69618be6-9206-f9c7-59eb-b5e4b072cf3d",
      },
      fuel: 1,
    },
  ],
};
const paths = [
  {
    id: "play-screen-controls",
    machine: "study",
    path: ["load"],
    accepts: ["accept-play-flip"],
  },
  {
    id: "play-next-progress",
    machine: "study",
    path: ["load", "remember-index", "next"],
    accepts: ["accept-play-flip"],
  },
  {
    id: "play-complete-and-progress",
    machine: "study",
    path: ["load", "remember-index", "next", "dark", "light", "auto"],
    accepts: ["accept-play-flip"],
  },
  {
    id: "mobile-library-navigation",
    machine: "phone",
    path: ["english", "hebrew"],
    accepts: ["accept-browse"],
  },
  {
    id: "mobile-header-controls-fit",
    machine: "phone",
    path: ["english", "hebrew", "deck"],
    accepts: ["accept-browse", "accept-play-flip"],
  },
];
export function hostMachineCatalog(
  filter?: string,
) {
  const machines: TestMachine[] = [
    study,
    phone,
    ...uiMachines,
    ...commerceMachines,
    ...generationMachines,
    ...accountMachines,
    ...checkoutMachines,
    ...mapMachines,
  ];
  const cases: MachineCase[] = paths.map((test) => ({
    ...test,
    selection: "mandatory",
    covers: [
      ...test.accepts,
      `acceptance-case:${test.id}`,
    ],
    assertions: [oracle("no-errors")],
  }));
  cases.push(
    ...uiCases,
    ...commerceCases,
    ...generationCases,
    ...accountCases,
    ...checkoutCases,
    ...mapCases,
  );
  addHostVisualCases(machines, cases);
  const mandatory = cases.filter((test) =>
    test.selection === "mandatory" && (!filter || test.id === filter)
  );
  if (!mandatory.length) {
    throw Error(`Unknown acceptance CASE_FILTER: ${filter}`);
  }
  const active = new Set(mandatory.map((test) => test.machine));
  const selectedMachines = machines.filter((machine) => active.has(machine.id));
  const generated = selectedMachines.flatMap((machine) =>
    enumerateMachineCases(machine, { maxDepth: 6, maxCases: 32 })
  );
  return {
    machines: selectedMachines,
    cases: [
      ...mandatory,
      ...cases.filter((test) =>
        test.selection === "budgeted" && active.has(test.machine)
      ),
      ...generated,
    ],
    omittedAuthored: cases.filter((test) =>
      test.selection === "mandatory" && !mandatory.includes(test)
    ).map(
      (test) => test.id,
    ),
    bounds: { maxDepth: 6, maxCasesPerMachine: 32 },
  };
}

export function hostGeneratedFuel(value: string | undefined): number {
  if (value === undefined) return 8;
  if (
    !/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))
  ) throw Error("Invalid HOST_GENERATED_FUEL");
  return Number(value);
}

export function hostWorkers(value: string | undefined): number {
  if (value === undefined) return 3;
  if (
    !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))
  ) throw Error("Invalid HOST_WORKERS");
  return Number(value);
}
