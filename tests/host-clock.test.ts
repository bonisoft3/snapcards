import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createTime } from "@bonisoft3/omnishell/interpreter/time.js";
import { checkoutPollReady } from "./host-commerce-adapter.ts";
import { withManualClock } from "./host-clock.ts";

Deno.test("manual browser polling waits for the native row input before advancing", async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	let status = "opening";
	let observed!: () => void;
	const probed = new Promise<void>((resolve) => {
		observed = resolve;
	});
	try {
		await page.route("http://clock.test/**", async (route) => {
			if (route.request().url().includes("/crud/")) {
				await route.fulfill({ json: [{ status }] });
				observed();
			} else {await route.fulfill({
					contentType: "text/html",
					body: "<p>clock fixture</p>",
				});}
		});
		await page.goto("http://clock.test/");
		await page.addScriptTag({
			content:
				`const held = (${createTime.toString()})({manual:true,epoch:0}); globalThis.__prontoClock = held.clock; globalThis.fixtureTime = held.time; localStorage.setItem('pronto-token', JSON.stringify({token:'fixture'}));`,
		});
		const running = withManualClock(
			() => page,
			() =>
				page.evaluate(() =>
					new Promise<number>((resolve) => {
						const time = (globalThis as unknown as {
							fixtureTime: {
								now(): number;
								after(ms: number, fire: () => void, label: unknown): void;
							};
						}).fixtureTime;
						time.after(500, () => resolve(time.now()), {
							kind: "checkout-settle",
							order: "fixture",
							status: "opening",
						});
					})
				),
			{ kinds: ["checkout-settle"], maxAdvances: 1 },
			checkoutPollReady,
		);
		await probed;
		assert.equal(
			await page.evaluate(() =>
				(globalThis as unknown as { fixtureTime: { now(): number } })
					.fixtureTime.now()
			),
			0,
		);
		status = "pending";
		assert.equal(await running, 500);
	} finally {
		await browser.close();
	}
});

Deno.test("an operation without clock authority cannot advance quote, search or earlier deadlines", async () => {
	const { time, clock } = createTime({ manual: true, epoch: 0 });
	const fired: string[] = [];
	for (
		const [kind, delay] of [["machine", 100], ["checkout-search", 200], [
			"checkout-quote",
			400,
		]] as const
	) {
		time.after(delay, () => fired.push(kind), { kind });
	}
	await withManualClock(() => {
		throw Error("An unclocked operation must not inspect the page clock");
	}, async () => {});
	assert.deepEqual(fired, []);
	assert.equal(clock.due().length, 3);
	clock.advance(400);
	assert.deepEqual(fired, ["machine", "checkout-search", "checkout-quote"]);
});
