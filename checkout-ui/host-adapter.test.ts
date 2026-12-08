import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { MachineAssertion, TestMachine } from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { createCheckoutAdapter } from "./host-adapter.ts";
import { checkoutCases, checkoutMachines } from "./host-machines.ts";

async function runPath(
  adapter: ReturnType<typeof createCheckoutAdapter>,
  machine: TestMachine,
  path: string[],
  assertions: readonly MachineAssertion[],
) {
  await adapter.open(machine);
  let state = machine.initial;
  try {
    for (const id of path) {
      const transition = machine.transitions.find((candidate) => candidate.id === id);
      assert.ok(transition, `Missing checkout transition ${id}`);
      assert.equal(transition.from, state, `Checkout transition ${id} is discontinuous`);
      await adapter.transition(transition.operation, transition, machine);
      state = transition.to;
      for (const assertion of machine.states[state].assertions ?? []) {
        await adapter.assert(assertion, machine);
      }
    }
    for (const assertion of assertions) await adapter.assert(assertion, machine);
    await adapter.assert({ oracle: "no-errors", fuel: 1 }, machine);
  } finally {
    await adapter.close();
  }
}

Deno.test("checkout held time keeps all authored histories bounded and cancellable", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const byId = new Map(checkoutMachines.map((machine) => [machine.id, machine]));
    const adapter = createCheckoutAdapter({ browser: async () => browser });
    for (const test of checkoutCases) {
      const machine = byId.get(test.machine);
      assert.ok(machine, `Missing checkout machine ${test.machine}`);
      await runPath(adapter, machine, [...test.path], test.assertions ?? []);
    }
  } finally {
    await browser.close();
  }
});
