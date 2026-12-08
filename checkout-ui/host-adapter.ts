import { domOracle } from "@bonisoft3/mecha/packages/machine-test/dom-oracle.ts";
/// <reference lib="dom" />
import assert from "node:assert/strict";
import { PDFDocument } from "@pdfme/pdf-lib";
import type { Browser, BrowserContext, Page } from "playwright";
import { createTime } from "@bonisoft3/omnishell/interpreter/time.js";
import { jpegSize } from "../commerce/catalogue.ts";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
	MachineAdapter,
	MachineAssertion,
	MachineTransition,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

type Row = Record<string, unknown>;
type Fixture = {
	origin: string;
	rows: Map<string, Row>;
	tracking: Map<string, Row>;
	payment: (value: string) => void;
	close(): Promise<void>;
};

function record(value: JsonValue): Record<string, JsonValue> {
	assert.ok(value && typeof value === "object" && !Array.isArray(value));
	return value as Record<string, JsonValue>;
}
function text(value: JsonValue | undefined): string {
	assert.equal(typeof value, "string");
	return value as string;
}
function selector(value: Record<string, JsonValue>) {
	return text(value.selector);
}

async function pageShell() {
	const root = new URL("../", import.meta.url);
	const print = JSON.parse(await Deno.readTextFile(new URL(".pronto/shell/routes/print.json", root)));
	const html = await Deno.readTextFile(new URL(print.files.html, root));
	const css =
		await Deno.readTextFile(new URL("shell/shared/address-formats.css", root)) +
		await Deno.readTextFile(new URL("shell/screens/print.css", root));
	return `<html lang="en"><head><style>:root{--surface:#fff;--primary:#222;--border:#ccc;--sp-md:16px;--sp-sm:8px;--sp-lg:24px;--r-md:8px;--border-size-1:1px;--font-serif:serif}.btn{padding:8px}${css}</style></head><body>${html}</body></html>`;
}

async function createFixture(): Promise<Fixture> {
	const root = new URL("../", import.meta.url);
	const [page, bundle] = await Promise.all([
		pageShell(),
		Deno.readTextFile(new URL("shell/hatches/print-checkout.js", root)),
	]);
	const rows = new Map<string, Row>();
	const tracking = new Map<string, Row>();
	let payment = "open";
	const advance = (row: Row) => {
		if (row.status === "quoting" || row.status === "quoting_br") {
			Object.assign(row, {
				status: "quoted",
				item: 10300,
				shipping: 450,
				total: 10750,
				currency: "usd",
			});
		} else if (row.status === "opening") {
			Object.assign(row, {
				status: "awaiting_payment",
				checkout_url: `https://checkout.example.test/c/pay/${row.id}`,
			});
		} else if (row.status === "checking") {
			Object.assign(row, {
				status: ["expired", "failed"].includes(payment)
					? "unpaid"
					: "awaiting_payment",
				payment_state: payment,
				checks: Number(row.checks ?? 0) + 1,
			});
		}
	};
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen() {} },
		async (request) => {
			const url = new URL(request.url);
			if (url.pathname === "/checkout.js") {
				return new Response(bundle, {
					headers: { "content-type": "text/javascript" },
				});
			}
			if (url.pathname === "/crud/print_order") {
				const id = url.searchParams.get("id")?.replace("eq.", "");
				if (request.method === "POST") {
					const row: Row = {
						id: crypto.randomUUID(),
						status: "draft",
						checks: 0,
						delivery: null,
						artwork: null,
						item: null,
						shipping: null,
						total: null,
						currency: null,
						checkout_url: null,
						payment_state: null,
						vendor_state: null,
						failure: null,
						...await request.json(),
					};
					rows.set(String(row.id), row);
					return Response.json([row], { status: 201 });
				}
				if (request.method === "PATCH") {
					const row = rows.get(id ?? "");
					if (!row) {
						return Response.json({ error: "unknown order" }, {
							status: 404,
						});
					}
					Object.assign(row, await request.json());
					return Response.json([row]);
				}
				if (!id) return Response.json([]);
				const row = rows.get(id);
				if (row) advance(row);
				return Response.json(row ? [row] : []);
			}
			if (url.pathname === "/crud/print_order_tracking") {
				const id = url.searchParams.get("id")?.replace("eq.", "");
				const row = id ? tracking.get(id) : undefined;
				return Response.json(row ? [row] : []);
			}
			return new Response(page, { headers: { "content-type": "text/html" } });
		},
	);
	return {
		origin: `http://127.0.0.1:${server.addr.port}`,
		rows,
		tracking,
		payment: (value) => payment = value,
		close: () => server.shutdown(),
	};
}

async function mount(
	page: Page,
	fixture: Fixture,
	path: string,
	title: string,
	cards: number,
	vendor = "prodigi",
) {
	const messages = JSON.parse(
		await Deno.readTextFile(new URL("../messages/en.json", import.meta.url)),
	);
	await page.goto(fixture.origin + path);
	await page.evaluate(async ({ catalogue, title, cards, vendor }) => {
		for (const node of document.querySelectorAll<HTMLElement>("[data-text]")) {
			const match = /^\{msg\.([^}]+)\}$/.exec(node.dataset.text ?? "");
			if (match) node.textContent = catalogue[match[1]];
		}
		const svg = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
			'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#ed8c28"/><circle cx="100" cy="100" r="65" fill="#246e53"/></svg>',
		);
		document.querySelector(".active-press-pill")!.innerHTML =
			`<strong class="active-deck-name">${title}</strong>`;
		const grid = document.querySelector(".sheet-paper-primary .sheet-grid")!;
		grid.innerHTML = Array.from({ length: cards }, (_, index) => {
			const word = ["Olá", "שלום", "你好"][index % 3] + ` ${index}`;
			return `<div class="print-card-cell"><div class="print-card" data-id="c${index}" data-front="${word}"><div class="print-card-illustration"><img class="card-illustration-img" src="${svg}"></div><div class="print-card-word">${word}</div></div></div>`;
		}).join("");
		document.querySelector(".sheet-paper-duplex-back .sheet-grid")!
			.replaceChildren();
		const container = document.querySelector<HTMLElement>(".print-container")!;
		container.dataset.vendor = vendor;
		container.dataset.stock = "gloss";
		document.querySelector<HTMLElement>(".checkout-delivery")!.dataset.country =
			"";
		const store = {
			http: (url: string, init: RequestInit) =>
				fetch(url, init).then((response) => {
					if (!response.ok) throw Error(`${response.status} ${url}`);
					return response;
				}),
			upload: () => Promise.resolve(new Response(null)),
		};
		const module = await import("./checkout.js");
		const screen = document.querySelector<HTMLElement>('[data-screen="print"]');
		if (!screen) throw Error("Print screen is absent");
		const checkout = globalThis as typeof globalThis & {
			__checkoutAbort?: AbortController;
			__checkoutTime?: {
				time: {
					now(): number;
					after(
						ms: number,
						fire: () => void,
						label?: { kind: string },
					): () => void;
				};
			};
		};
		checkout.__checkoutAbort?.abort();
		const checkoutAbort = checkout.__checkoutAbort = new AbortController();
		const checkoutTime = checkout.__checkoutTime;
		if (!checkoutTime) throw Error("Checkout fixture clock is absent");
		module.default(screen, {
			signal: checkoutAbort.signal,
			store,
			time: checkoutTime.time,
		});
	}, { catalogue: messages, title, cards, vendor });
}

async function advanceCheckoutTime(page: Page, ms: number, kind: string) {
	await page.waitForFunction(({ delay, timerKind }) => {
		const checkoutTime = (globalThis as typeof globalThis & {
			__checkoutTime?: {
				clock: { due(): { in: number; label?: { kind?: string } }[] };
			};
		}).__checkoutTime;
		return checkoutTime?.clock.due().some((wait) =>
			wait.in === delay && wait.label?.kind === timerKind
		);
	}, { delay: ms, timerKind: kind });
	await page.evaluate((elapsed) => {
		const checkoutTime = (globalThis as typeof globalThis & {
			__checkoutTime?: { clock: { advance(ms: number): number } };
		}).__checkoutTime;
		if (!checkoutTime) throw Error("Checkout fixture clock is absent");
		checkoutTime.clock.advance(elapsed);
	}, ms);
}

async function browserAssertion(page: Page, assertion: MachineAssertion) {
	const result = await page.evaluate(
		domOracle,
		JSON.stringify({
			oracle: assertion.oracle,
			params: assertion.params ?? {},
		}),
	);
	assert.ok(typeof result !== "boolean");
	assert.ok(
		result.pass,
		`Browser oracle ${assertion.oracle}: ${JSON.stringify(result.actual)}`,
	);
}

export function createCheckoutAdapter(options: {
	browser: () => Promise<Browser>;
}): MachineAdapter {
	let fixture: Fixture | undefined;
	let context: BrowserContext | undefined;
	let page: Page | undefined;
	let errors: string[] = [];
	let frozen:
		| { cards: number; artworkBytes: number; first: number[] }
		| undefined;
	let orderId: string | undefined;
	const live = () => {
		assert.ok(page, "Checkout page is not open");
		return page;
	};
	return {
		async open(machine) {
			assert.equal(
				machine.input && typeof machine.input === "object" &&
					!Array.isArray(machine.input) &&
					(machine.input as Record<string, JsonValue>).target,
				"checkout-ui",
			);
			assert.equal(
				context,
				undefined,
				"Previous checkout history was not closed",
			);
			const input = record(machine.input);
			const viewport = record(input.viewport);
			fixture = await createFixture();
			context = await (await options.browser()).newContext({
				locale: text(input.locale),
				viewport: {
					width: Number(viewport.width),
					height: Number(viewport.height),
				},
			});
			await context.route(
				"https://checkout.example.test/**",
				(route) =>
					route.fulfill({ contentType: "text/html", body: "checkout fixture" }),
			);
			page = await context.newPage();
			await page.addInitScript({
				content:
					`globalThis.__checkoutTime = (${createTime.toString()})({ manual: true, epoch: 0 });`,
			});
			errors = [];
			frozen = undefined;
			orderId = undefined;
			page.on("pageerror", (error) => errors.push(error.message));
			page.on("console", (message) => {
				if (message.type() === "error") errors.push(message.text());
			});
		},
		async transition(operation, _transition: MachineTransition) {
			const op = record(operation);
			const current = live();
			switch (text(op.kind)) {
				case "click":
					await current.locator(selector(op)).first().click();
					return;
				case "fill":
					await current.locator(selector(op)).first().fill(text(op.value));
					return;
				case "select":
					await current.locator(selector(op)).first().selectOption(
						text(op.value),
					);
					if (selector(op) === "#delivery-country") {
						await current.locator(".checkout-delivery").evaluate(
							(node, country) => {
								(node as HTMLElement).dataset.country = country;
							},
							text(op.value),
						);
					}
					return;
				case "checkout.mount-static":
					await mount(current, fixture!, "/", "Words · שלום · 你好", 17);
					return;
				case "checkout.mount-live":
					await mount(current, fixture!, "/", text(op.title), 1);
					return;
				case "checkout.freeze-artwork":
					frozen = await current.evaluate(async () => {
						const { freezePrint } = await import("./checkout.js");
						const screen = document.querySelector<HTMLElement>(
							'[data-screen="print"]',
						);
						if (!screen) throw Error("Print screen is absent");
						const result = await freezePrint(screen);
						return {
							cards: result.cards,
							artworkBytes: result.artworkBytes,
							first: Array.from(result.artwork[0]),
						};
					});
					return;
				case "checkout.mount-print-shop":
					await mount(current, fixture!, "/", "Ocean Animals", 3, "print_shop");
					return;
				case "checkout.print-shop-pdf":
					await current.evaluate(() => {
						const scope = globalThis as typeof globalThis & {
							__checkoutPrints: number;
						};
						scope.__checkoutPrints = 0;
						globalThis.print = () => scope.__checkoutPrints++;
					});
					await current.locator("#btn-shop-download").click();
					await current.waitForFunction(() =>
						(globalThis as typeof globalThis & { __checkoutPrints?: number })
							.__checkoutPrints === 1
					);
					return;
				case "checkout.fill-cpf":
					await current.locator("#delivery-cpf").fill(text(op.value));
					await advanceCheckoutTime(current, 400, "checkout-quote");
					await current.locator('#print-checkout-status[data-state="quoted"]')
						.waitFor();
					orderId = await current.locator(".checkout-delivery").getAttribute(
						"data-order-id",
					) ?? undefined;
					assert.ok(orderId, "Quoted checkout did not bind an order id");
					return;
				case "checkout.phone-country":
					await current.locator(".delivery-phone-country-btn").click();
					await current.locator(
						`.delivery-phone-country-option[data-phone-country-value="${
							text(op.value)
						}"]`,
					).first().click();
					await current.locator("#delivery-phone").fill(text(op.phone));
					return;
				case "checkout.phone-autofill":
					await current.locator("#delivery-phone").evaluate((node, value) => {
						const input = node as HTMLInputElement;
						input.value = value;
						input.dispatchEvent(
							new InputEvent("input", {
								bubbles: true,
								inputType: "insertReplacementText",
								data: value,
							}),
						);
					}, text(op.value));
					return;
				case "checkout.change-deck":
					await current.locator("#btn-checkout-close").click();
					await current.evaluate(() => {
						document.querySelector(".active-deck-name")!.textContent = "Space";
						const card = document.querySelector<HTMLElement>(
							".sheet-paper-primary .print-card",
						)!;
						card.closest(".print-card-cell")!.parentElement!.appendChild(
							card.closest(".print-card-cell")!.cloneNode(true),
						);
					});
					await current.locator("#btn-order-print").click();
					await current.locator("#delivery-line2").fill("Apto 2");
					await advanceCheckoutTime(current, 400, "checkout-quote");
					await current.locator('#print-checkout-status[data-state="quoted"]')
						.waitFor();
					orderId = await current.locator(".checkout-delivery").getAttribute(
						"data-order-id",
					) ?? undefined;
					return;
				case "checkout.change-stock":
					await current.locator("#btn-checkout-close").click();
					await current.locator(".print-container").evaluate((node) =>
						(node as HTMLElement).dataset.stock = "mohawk"
					);
					await current.locator("#btn-order-print").click();
					await current.locator("#delivery-line2").fill("Apto 3");
					await advanceCheckoutTime(current, 400, "checkout-quote");
					await current.locator('#print-checkout-status[data-state="quoted"]')
						.waitFor();
					orderId = await current.locator(".checkout-delivery").getAttribute(
						"data-order-id",
					) ?? undefined;
					return;
				case "checkout.open-payment":
					await current.locator("#btn-checkout-pay").click();
					await current.locator("#print-checkout-payment iframe").waitFor();
					return;
				case "checkout.cancelled-session":
					assert.ok(orderId, "No checkout session to cancel");
					await mount(
						current,
						fixture!,
						`/?order=${orderId}&checkout=cancelled`,
						"Edited deck",
						1,
					);
					await current.locator("#print-checkout-panel").waitFor();
					return;
				case "checkout.resume-session":
					await current.getByRole("button", {
						name: "Resume checkout",
						exact: true,
					}).click();
					await current.locator("#print-checkout-payment iframe").waitFor();
					return;
				case "checkout.expired-session":
					assert.ok(orderId, "No checkout session to expire");
					fixture!.payment("expired");
					await mount(
						current,
						fixture!,
						`/?order=${orderId}`,
						"Replacement deck",
						1,
					);
					await advanceCheckoutTime(current, 500, "checkout-tracking");
					await current.locator('#print-checkout-status[data-state="expired"]')
						.waitFor();
					return;
				case "checkout.replacement-order":
					await current.getByRole("button", {
						name: "Start a new print order",
						exact: true,
					}).click();
					await current.locator(
						'#print-checkout-status[data-state="address_needed"], #print-checkout-status[data-state="quoted"]',
					).waitFor();
					await current.locator("#delivery-country").selectOption("BR");
					await current.locator(".checkout-delivery").evaluate((node) => {
						(node as HTMLElement).dataset.country = "BR";
					});
					await current.locator("#delivery-recipient").fill("Marina");
					await current.locator("#delivery-line1").fill("Rua Augusta, 1508");
					await current.locator("#delivery-city").fill("São Paulo");
					await current.locator("#delivery-region").fill("SP");
					await current.locator("#delivery-postal").fill("01305-100");
					await current.locator("#delivery-cpf").fill("12345678909");
					await advanceCheckoutTime(current, 400, "checkout-quote");
					await current.locator('#print-checkout-status[data-state="quoted"]')
						.waitFor();
					return;
				case "checkout.mount-tracking": {
					const id = "00f28b49-aeee-427f-8863-a32e36eb460f";
					fixture!.tracking.set(id, {
						id,
						status: "placed_br",
						title: "Animais do Brasil",
						stock: "gloss",
						cards: 12,
						country: "BR",
						destination: "São Paulo - SP · BR",
						item: 4200,
						shipping: 2434,
						total: 6634,
						currency: "brl",
						checks: 1,
						payment_state: "paid",
						vendor_order_id: "cp_br_9911",
						vendor_state: "in_progress",
					});
					await mount(current, fixture!, `/?order=${id}`, "Other deck", 1);
					await current.locator(
						'#print-order-tracking[data-stage="production"]',
					).waitFor();
					return;
				}
				case "checkout.tracking-state": {
					const row = [...fixture!.tracking.values()][0];
					assert.ok(row, "Tracking fixture is absent");
					if (text(op.value) === "shipped") {
						Object.assign(row, {
							vendor_state: "shipped",
							tracking_carrier: "Correios SEDEX",
							tracking_number: "BR987654321BR",
							tracking_url: "https://example.test/BR987654321BR",
						});
					} else Object.assign(row, { vendor_state: "completed" });
					await advanceCheckoutTime(current, 1200, "checkout-tracking");
					await current.locator(
						`#print-order-tracking[data-stage="${
							text(op.value) === "completed" ? "delivered" : "shipped"
						}"]`,
					).waitFor();
					return;
				}
				default:
					throw Error(`Unknown checkout operation ${op.kind}`);
			}
		},
		async assert(assertion) {
			const current = live();
			const params = record(assertion.params ?? {});
			switch (assertion.oracle) {
				case "no-errors":
					assert.deepEqual(errors, []);
					return;
				case "frozen-jpeg": {
					assert.ok(frozen, "Artwork was not frozen");
					assert.equal(frozen.cards, Number(params.cards));
					assert.ok(frozen.artworkBytes > frozen.cards * 1000);
					const image = Uint8Array.from(frozen.first);
					assert.deepEqual(jpegSize(image), { width: 3708, height: 1263 });
					assert.deepEqual([...image.subarray(13, 18)], [1, 1, 44, 1, 44]);
					return;
				}
				case "shop-pdf": {
					const pdf = await PDFDocument.load(
						await current.pdf({
							preferCSSPageSize: true,
							printBackground: true,
						}),
					);
					assert.equal(pdf.getPageCount(), Number(params.cards) * 2);
					const millimeters = (value: number) => value * 72 / 25.4;
					for (const sheet of pdf.getPages()) {
						assert.ok(
							Math.abs(sheet.getWidth() - millimeters(111)) < 1,
							"Print-shop PDF width",
						);
						assert.ok(
							Math.abs(sheet.getHeight() - millimeters(154)) < 1,
							"Print-shop PDF height",
						);
					}
					return;
				}
				case "quote":
					assert.match(
						await current.locator('[data-quote="total"]').innerText(),
						/\$107\.50/,
					);
					return;
				case "bound-order":
					assert.ok(
						orderId && fixture!.rows.has(orderId),
						"Quoted order is not persisted",
					);
					return;
				case "phone":
					assert.equal(
						await current.evaluate(async () => {
							const { deliveryOf } = await import("./checkout.js");
							return deliveryOf(
								document.querySelector('[data-screen="print"]')!,
							).contact.phone;
						}),
						text(params.value),
					);
					return;
				case "quote-title": {
					const row = [...fixture!.rows.values()].at(-1)!;
					assert.equal(row.title, text(params.value));
					return;
				}
				case "quote-cards": {
					const row = [...fixture!.rows.values()].at(-1)!;
					assert.equal(row.cards, Number(params.value));
					return;
				}
				case "quote-stock": {
					const row = [...fixture!.rows.values()].at(-1)!;
					assert.equal(row.stock, text(params.value));
					return;
				}
				case "checkout-collection":
					assert.equal(
						(await current.locator("#print-checkout-collection").innerText())
							.trim(),
						text(params.value),
					);
					return;
				case "session-checks":
					assert.ok(
						Number(fixture!.rows.get(orderId!)!.checks) >= Number(params.value),
					);
					return;
				case "new-order":
					assert.notEqual(
						await current.locator(".checkout-delivery").getAttribute(
							"data-order-id",
						),
						orderId,
					);
					return;
				case "tracking-private": {
					const panel = await current.locator("#print-checkout-panel")
						.innerText();
					assert.ok(
						!/Alex Rivera|1600 Pennsylvania|machine-buyer@example\.test/.test(
							panel,
						),
					);
					return;
				}
				default:
					await browserAssertion(current, assertion);
			}
		},
		async close() {
			const failures: unknown[] = [];
			if (page) {
				try {
					await page.evaluate(() => {
						const checkout = globalThis as typeof globalThis & {
							__checkoutAbort?: AbortController;
							__checkoutTime?: {
								clock: {
									due(): { label?: { kind?: string } }[];
									reset(): void;
								};
							};
						};
						checkout.__checkoutAbort?.abort();
						const waits = checkout.__checkoutTime?.clock.due().filter((wait) =>
							wait.label?.kind?.startsWith("checkout-")
						) ?? [];
						if (waits.length) {
							throw Error(
								`Checkout abort left waits: ${JSON.stringify(waits)}`,
							);
						}
						checkout.__checkoutTime?.clock.reset();
					});
				} catch (error) {
					failures.push(error);
				}
			}
			const closes = await Promise.allSettled([
				...(context ? [context.close()] : []),
				...(fixture ? [fixture.close()] : []),
			]);
			context = undefined;
			fixture = undefined;
			page = undefined;
			failures.push(
				...closes.filter((result) => result.status === "rejected").map((
					result,
				) => result.reason),
			);
			if (errors.length) failures.push(Error(errors.join(" | ")));
			if (failures.length) {
				throw new AggregateError(failures, "Checkout fixture cleanup failed");
			}
		},
	};
}
