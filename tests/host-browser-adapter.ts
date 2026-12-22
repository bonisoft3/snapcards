import { until, visualAssetsReady } from "@bonisoft3/omnishell/test/browser-wait.ts";
import { hostClock, manualClockUrl, withManualClock } from "./host-clock.ts";
import {
	armCLS,
	measureVisualState,
} from "@bonisoft3/omnishell/check-visual.ts";
import { checkDeck, downloadDeck } from "./shop-pdf.ts";
import assert from "node:assert/strict";
import type { Browser, BrowserContext, Page } from "playwright";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
	MachineAssertion,
	MachineTransition,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { browserOracle, waitForOracle } from "./host-browser-oracles.ts";
import {
	checkoutPollReady,
	type CommerceCheckout,
	createCommerceAdapter,
} from "./host-commerce-adapter.ts";

function record(value: unknown): Record<string, JsonValue> {
	assert.ok(value && typeof value === "object" && !Array.isArray(value));
	return value as Record<string, JsonValue>;
}
function text(value: unknown): string {
	assert.equal(typeof value, "string");
	return value as string;
}
export function createHostBrowserAdapter(options: {
	browser(): Promise<Browser>;
	base: string;
	api?: string;
	ready(page: Page): Promise<void>;
	checkout: CommerceCheckout;
	visualFloors: Record<string, number>;
	visualEvidence?(evidence: unknown, page: Page): Promise<void> | void;
}) {
	const actors = new Map<string, { context: BrowserContext; page: Page }>();
	let shopFile: Uint8Array | undefined;
	const memory = new Map<string, string | null>();
	const errors: string[] = [];
	let page: Page;
	let visual: Awaited<ReturnType<typeof measureVisualState>> | undefined;
	let input: Record<string, JsonValue>;
	let commerce = createCommerceAdapter({
		...options,
		api: options.api ?? options.base,
		page: () => page,
		memory,
	});
	function resolve(value: JsonValue): JsonValue {
		if (typeof value === "string") {
			return value.replace(/\$\{([^}]+)\}/g, (_, key) => {
				const found = memory.get(key);
				assert.ok(
					found !== undefined && found !== null,
					`Missing capture ${key}`,
				);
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
	async function actor(name: string) {
		let existing = actors.get(name);
		if (!existing) {
			const viewport = record(input.viewport);
			const context = await (await options.browser()).newContext({
				locale: text(input.locale),
				viewport: {
					width: Number(viewport.width),
					height: Number(viewport.height),
				},
				ignoreHTTPSErrors: true,
			});
			context.setDefaultTimeout(30_000);
			const next = await context.newPage();
			await armCLS(next as never);
			// The consent bar asks on every host and intercepts clicks until it is
			// answered, so a reader arrives having stored a Reject; a case that sets
			// its own choice keeps it. The page alone: a sandboxed frame has no storage.
			await next.addInitScript(() => {
				if (
					window.top === window && localStorage.getItem("pronto-consent") === null
				) {
					localStorage.setItem(
						"pronto-consent",
						JSON.stringify({
							version: "2026-11-22",
							advertising: "denied",
							at: new Date().toISOString(),
						}),
					);
				}
			});
			await next.addInitScript(({ mode, epoch }) => {
				if (window.top !== window || !/^https?:$/.test(location.protocol)) {
					return;
				}
				const url = new URL(location.href);
				url.searchParams.set("clock", mode);
				url.searchParams.set("epoch", epoch);
				history.replaceState(history.state, "", url);
			}, hostClock);
			if (input.passkey === true) {
				const authenticator = await context.newCDPSession(next);
				await authenticator.send("WebAuthn.enable");
				await authenticator.send("WebAuthn.addVirtualAuthenticator", {
					options: {
						protocol: "ctap2",
						transport: "internal",
						hasResidentKey: true,
						hasUserVerification: true,
						isUserVerified: true,
					},
				});
			}
			existing = { context, page: next };
			actors.set(name, existing);
			next.on("console", (message) => {
				if (
					message.type() === "error" &&
					!message.text().includes("ERR_INTERNET_DISCONNECTED")
				) errors.push(message.text());
			});
			next.on("pageerror", (error) => errors.push(error.message));
		}
		page = existing.page;
	}
	function query(assertion: MachineAssertion) {
		const params = record(resolve(assertion.params ?? {}));
		if (assertion.oracle === "url") params.ignoreQuery = ["clock", "epoch"];
		if (assertion.oracle === "changed" || assertion.oracle === "text-delta") {
			const value = memory.get(text(params.memory));
			assert.ok(
				value !== undefined && value !== null,
				"Missing remembered attribute",
			);
			params.value = value;
		}
		return { oracle: assertion.oracle, params };
	}
	async function wait(assertion: MachineAssertion, step: string) {
		const q = query(assertion);
		await waitForOracle(page, q).catch(async (cause) => {
			const observed = await page.evaluate(
				browserOracle(assertion.oracle),
				JSON.stringify(q),
			).catch(() => null);
			throw new Error(
				`${step} did not settle on ${assertion.oracle}: ${JSON.stringify(observed)}`,
				{ cause },
			);
		});
	}
	return {
		async open(machine: TestMachine) {
			assert.equal(actors.size, 0, "Previous host history was not closed");
			memory.clear();
			visual = undefined;
			errors.length = 0;
			commerce = createCommerceAdapter({
				...options,
				api: options.api ?? options.base,
				page: () => page,
				memory,
			});
			input = record(machine.input);
			await actor("owner");
		},
		async transition(
			operation: JsonValue,
			transition: MachineTransition,
			machine: TestMachine,
		) {
			const op = record(resolve(operation));
			return await withManualClock(
				() => page,
				async () => {
					if (text(op.kind).startsWith("commerce.")) {
						assert.ok(
							await commerce.transition(op),
							`Unknown operation ${op.kind}`,
						);
					} else {switch (op.kind) {
							case "goto":
								await page.goto(
									manualClockUrl(text(op.path), options.base),
									{
										waitUntil: "domcontentloaded",
									},
								);
								await options.ready(page);
								break;
							case "click":
								await page.locator(text(op.selector)).first().click();
								await options.ready(page);
								break;
							case "fill":
								await page.locator(text(op.selector)).first().fill(
									text(op.value),
								);
								await options.ready(page);
								break;
							case "select":
								await page.locator(text(op.selector)).first().selectOption(
									text(op.value),
								);
								break;
							case "back":
								await page.goBack();
								await options.ready(page);
								break;
							case "reload":
								await page.reload();
								await options.ready(page);
								break;
							case "actor":
								await actor(text(op.name));
								break;
							case "wait":
								break;
							case "remember":
								memory.set(
									text(op.memory),
									op.source === "url"
										? page.url()
										: op.source === "count"
										? String(await page.locator(text(op.selector)).count())
										: op.source === "text"
										? await page.locator(text(op.selector)).first().innerText()
										: await page.locator(text(op.selector)).first()
											.getAttribute(
												text(op.name),
											),
								);
								break;
							case "measure-visual":
								await options.ready(page);
								await until(page, () => page.evaluate(visualAssetsReady), { label: "visual assets" });
								visual = await measureVisualState(page, options.visualFloors);
								await options.visualEvidence?.({
									id: op.id,
									url: page.url(),
									findings: visual,
								}, page);
								break;
							case "advance-clock":
								assert.ok(
									typeof op.milliseconds === "number" &&
										Number.isSafeInteger(op.milliseconds) &&
										op.milliseconds > 0,
								);
								await page.evaluate(
									(ms) =>
										(globalThis as unknown as {
											__prontoClock: { advance(ms: number): void };
										}).__prontoClock.advance(ms),
									op.milliseconds as number,
								);
								break;
							case "download-deck":
								shopFile = await downloadDeck(page);
								break;
							case "observe-print":
								await page.evaluate(() => {
									const scope = globalThis as typeof globalThis & {
										__machinePrintCalls: number;
									};
									scope.__machinePrintCalls = 0;
									globalThis.print = () => {
										scope.__machinePrintCalls++;
										globalThis.dispatchEvent(new Event("afterprint"));
									};
								});
								break;
							default:
								throw Error(`Unknown host operation ${op.kind}`);
						}}
					if (op.settled) {
						await wait(
							op.settled as unknown as MachineAssertion,
							`${machine.id}/${transition.id}`,
						);
					}
				},
				op.clock as { kinds: string[]; maxAdvances: number } | undefined,
				checkoutPollReady,
			);
		},
		async assert(assertion: MachineAssertion) {
			if (assertion.oracle === "visual-clean") {
				assert.ok(visual, "Visual measurement must precede its oracle");
				assert.deepEqual(
					visual.filter((finding) => finding.severity === "critical"),
					[],
				);
			} else if (assertion.oracle === "no-errors") {
				assert.deepEqual(errors, []);
			} else if (assertion.oracle === "print-pdf") {
				const p = query(assertion).params;
				const count = Number(memory.get(text(p.countMemory)));
				assert.ok(
					Number.isSafeInteger(count) && count > 0,
					"Missing positive print card count",
				);
				assert.ok(shopFile);
				await checkDeck(shopFile, count);
			} else if (assertion.oracle.startsWith("commerce.")) {
				assert.ok(
					await commerce.assert(assertion.oracle, query(assertion).params),
					`Unknown oracle ${assertion.oracle}`,
				);
			} else {
				const result = await page.evaluate(
					browserOracle(assertion.oracle),
					JSON.stringify(query(assertion)),
				);
				assert.ok(
					typeof result !== "boolean" && result.pass,
					`${assertion.oracle}: ${JSON.stringify(result)}`,
				);
			}
		},
		async close() {
			const domain = await Promise.allSettled([commerce.close()]);
			const results = [
				...domain,
				...await Promise.allSettled([
					...[...actors.values()].map((actor) => actor.context.close()),
				]),
			];
			actors.clear();
			const failures = results.filter((result) => result.status === "rejected")
				.map((result) => result.reason);
			if (errors.length) failures.push(Error(errors.join(" | ")));
			if (failures.length) {
				throw new AggregateError(failures, "Host actor cleanup failed");
			}
		},
	};
}
