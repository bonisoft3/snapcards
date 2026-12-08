import assert from "node:assert/strict";
import { chromium } from "playwright";
import type {
	MachineAssertion,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { createMapAdapter } from "./host-adapter.ts";

const machine: TestMachine = {
	id: "delivery-map-console-error",
	input: { target: "delivery-map", permission: "granted" },
	initial: "ready",
	states: { ready: {} },
	transitions: [],
};
const noErrors: MachineAssertion = { oracle: "no-errors", fuel: 1 };

Deno.test("delivery-map no-errors rejects console.error", async () => {
	const browser = await chromium.launch({ headless: true });
	const adapter = createMapAdapter({ browser: async () => browser });
	try {
		await adapter.open(machine);
		const page = browser.contexts().at(-1)?.pages().at(-1);
		assert.ok(page, "Map adapter did not create a page");
		const logged = page.waitForEvent(
			"console",
			(message) =>
				message.type() === "error" && message.text() === "map fixture error",
		);
		await page.evaluate(() => console.error("map fixture error"));
		await logged;
		await assert.rejects(
			() => adapter.assert(noErrors),
			/map fixture error/,
		);
	} finally {
		await adapter.close();
		await browser.close();
	}
});
