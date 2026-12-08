import type { RowMachine } from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import { generatedCortexCases } from "./cortex-generated-oracles.ts";
import { declarativeAuthoredCases } from "./cortex-authored-oracles.ts";

export const authoredCortexCases = declarativeAuthoredCases;
export const cortexCases = (machines: readonly RowMachine[]) => [
  ...generatedCortexCases(machines),
  ...authoredCortexCases,
];
