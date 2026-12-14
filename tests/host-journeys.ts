/// <reference lib="dom" />
// Authored journeys over the stack's shared services: the operator's database,
// the lake, and the ads simulators, beside the browser. They are opaque
// callbacks, so they run every time and their oracle is what they throw from;
// the planned host battery covers what a test machine can declare.

import { type Browser, chromium, type Page } from "playwright";
import pg from "npm:pg@8.16.3";
import { DuckDBInstance } from "npm:@duckdb/node-api@1.5.6-r.1";
import {
	assertBattery,
	type BatteryCase,
	BatteryAssertionError,
	type BatteryCaseReport,
	executeBattery,
} from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
	browserArgs,
	liveCheckout,
	published,
	readerOrigin,
	waitForPronto,
} from "./host-services.ts";
import { writeBatteryReport } from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";
import { batterySeed } from "@bonisoft3/mecha/packages/machine-test/seed.ts";

type Journey = {
	id: string;
	accepts: string[];
	run(page: Page, api: string): Promise<void>;
};

async function until<T>(
	what: string,
	probe: () => Promise<T | false>,
	timeout = 30000,
): Promise<T> {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		const value = await probe();
		if (value !== false) return value;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`Timed out waiting for ${what}`);
}

// The operator's view of the database: pronto_consent and pronto_attribution
// are readable by no API role, so evidence of them is read as the database's
// own role, at the address the stack hands the check.
async function operatorQuery<T>(sql: string, params: unknown[]): Promise<T[]> {
	const url = Deno.env.get("DATABASE_URL");
	if (!url) {
		throw new Error(
			"DATABASE_URL is unset: the acceptance check runs beside the stack, which sets it",
		);
	}
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	try {
		return (await client.query(sql, params)).rows;
	} finally {
		await client.end();
	}
}

// The lake as a reader attaches it (mecha's services/lake README): the catalog
// at the address the stack hands the check, the writer's files, mounted
// read-only where the catalog names them, since maintenance moves inlined rows
// out to Parquet, and the extensions the writer's image installed, loaded as
// lake.ts loads them: nothing is fetched, so a missing store fails the case.
type LakeEvent = {
	message_id: string;
	type: string;
	name: string;
	at_ms: number;
	properties: string;
};
async function lakeEvents(anonymousId: string): Promise<LakeEvent[]> {
	const catalog = Deno.env.get("LAKE_CATALOG");
	const data = Deno.env.get("LAKE_DATA");
	const extensions = Deno.env.get("LAKE_EXTENSIONS");
	if (!catalog || !data || !extensions) {
		throw new Error(
			"LAKE_CATALOG, LAKE_DATA and LAKE_EXTENSIONS are unset: the acceptance check runs beside the stack, which sets them",
		);
	}
	const literal = (s: string) => `'${s.replaceAll("'", "''")}'`;
	const db = await DuckDBInstance.create(":memory:", {
		extension_directory: extensions,
		autoinstall_known_extensions: "false",
		autoload_known_extensions: "false",
	});
	const con = await db.connect();
	try {
		await con.run("LOAD postgres; LOAD ducklake");
		await con.run(
			`ATTACH ${literal(`ducklake:postgres:${catalog}`)} AS lake (DATA_PATH ${
				literal(`${data}/`)
			}, READ_ONLY)`,
		);
		const reader = await con.runAndReadAll(
			`SELECT message_id, type, name, epoch_ms("at")::DOUBLE AS at_ms, properties::VARCHAR AS properties FROM lake.events WHERE anonymous_id = $1 ORDER BY "at"`,
			[anonymousId],
		);
		return reader.getRowObjects() as unknown as LakeEvent[];
	} finally {
		con.closeSync();
		db.closeSync();
	}
}

// What pronto's ads simulator recorded in Google's and Meta's place
// (plugins/pronto/simulators/ads.ts), each by the Conversion row's id, which
// both platforms are sent: never the app's key, which may name a person.
// deno-lint-ignore no-explicit-any
type AdsEvent = { api: "google" | "meta"; body: any; headers: Record<string, string>; pixel?: string };
async function adsEvents(
	id: string,
): Promise<{ google: AdsEvent[]; meta: AdsEvent[] }> {
	const response = await fetch(
		`${await published("snapcards-ads-simulator", 8080)}/_simulator/events`,
	);
	if (!response.ok) throw new Error(`Ads simulator: ${response.status}`);
	const all = await response.json() as AdsEvent[];
	return {
		google: all.filter((e) =>
			// deno-lint-ignore no-explicit-any
			e.api === "google" && e.body.events.some((x: any) => x.transactionId === id)
		),
		meta: all.filter((e) =>
			// deno-lint-ignore no-explicit-any
			e.api === "meta" && e.body.data.some((x: any) => x.event_id === id)
		),
	};
}

// A conversion row once both destinations settled, with what each answered.
async function settledConversion(name: string, key: string) {
	const [row] = await until(`the ${name} conversion of ${key}`, async () => {
		const rows = await operatorQuery<
			{ id: string; google_status: string; meta_status: string; amount: string }
		>(
			"select id::text, google_status, meta_status, amount::text from conversion where name = $1 and key = $2",
			[name, key],
		);
		return rows.length === 1 && rows[0].google_status !== "sending" &&
				rows[0].meta_status !== "sending"
			? rows
			: false;
	}, 60000);
	const outcomes = await operatorQuery<{ data: unknown }>(
		"select l.outcome->'data' as data from airlock.external_effect_ledger l join conversion c on l.row->>'id' = c.id::text where c.name = $1 and c.key = $2 order by l.key",
		[name, key],
	);
	return { ...row, outcomes: outcomes.map((o) => o.data) };
}

const guestSubject = (page: Page) =>
	until("the guest's token", async () => {
		const token = JSON.parse(
			(await page.evaluate(() => localStorage.getItem("pronto-token"))) ?? "{}",
		).token as string | undefined;
		return token
			? JSON.parse(
				atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
			).sub as string
			: false;
	});

// The reader lands from an ad holding a stored choice, which replaces the
// Reject `answered` stores, remaining in visitor mode with no guest row until
// a write runs. The top document alone holds it: the checkout's sandboxed
// frames may not read storage.
async function landFromAd(
	page: Page,
	origin: string,
	advertising: "granted" | "denied",
): Promise<void> {
	// One instant for every navigation: a new one each load was a new choice,
	// and the shell recorded another consent row on the next page.
	await page.addInitScript(({ choice, at }) => {
		if ((globalThis as { top?: unknown }).top === globalThis) {
			localStorage.setItem(
				"pronto-consent",
				JSON.stringify({ version: "2026-11-22", advertising: choice, at }),
			);
		}
	}, { choice: advertising, at: new Date().toISOString() });
	await page.goto(`${origin}/kids?gclid=TEST-GCLID&fbclid=AbC`, {
		waitUntil: "domcontentloaded",
	});
	await waitForPronto(page);
	if (await page.evaluate(() => localStorage.getItem("pronto-token")) !== null) {
		throw new Error("Passive ad landing minted a session before any write");
	}
}

// The deck a click on #btn-create made, settled: the UUID it minted, whose job
// row carries the title, once level 3 has rows and no level runs.
async function generateDeck(
	page: Page,
	base: string,
	title: string,
): Promise<string> {
	await page.goto(`${base}/generate`, { waitUntil: "domcontentloaded" });
	await waitForPronto(page);
	await page.locator("#topic-input").fill(title);
	await page.locator("#details-input").fill("");
	await page.locator("#draft-loc-pt").click();
	await waitForPronto(page);
	await page.locator("#btn-create").click();
	const handle = await page.waitForFunction((title) => {
		const id = document.querySelector("#preview-card-container")
			?.getAttribute("data-set-id") ?? "";
		if (
			!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
				.test(id)
		) return false;
		const name = document.querySelector(
			`.gen-job-row[data-set-id="${id}"] .gen-job-name`,
		)?.textContent?.trim();
		return name === title ? id : false;
	}, title, { timeout: 15000 });
	const setId = await handle.jsonValue() as string;
	await page.waitForFunction((id) => {
		const row = document.querySelector(
			`#generation-jobs-list .gen-job-row[data-set-id="${id}"]`,
		);
		return Boolean(
			row?.querySelector('.deck-level-state[data-level="3"]') &&
				!row.querySelector('.deck-level-state[data-state="running"]'),
		);
	}, setId, { timeout: 120000 });
	await waitForPronto(page);
	return setId;
}

// The vendor control cycles Print at home, Print shop, Prodigi.
async function chooseProdigi(page: Page) {
	for (let step = 0; step < 3; step++) {
		const before = await page.locator(".print-container").getAttribute(
			"data-vendor",
		);
		if (before === "prodigi") return;
		await page.locator("#btn-print-vendor").click();
		await page.waitForFunction(
			(was) =>
				document.querySelector(".print-container")?.getAttribute(
					"data-vendor",
				) !== was,
			before,
		);
	}
	throw new Error("The vendor control never reached prodigi");
}

const statusIs = (page: Page, state: string) =>
	page.locator(`#print-checkout-status[data-state="${state}"]`).waitFor({
		state: "attached",
		timeout: 30000,
	});

// A Brazilian order of a seeded deck, which Cloudprinter places (placed_br),
// paid through the Checkout simulator.
async function paidOrder(page: Page, appUrl: string): Promise<string> {
	const base = readerOrigin(appUrl);
	const live = await liveCheckout(page, base, appUrl);
	await page.goto(`${base}/print`, { waitUntil: "domcontentloaded" });
	await waitForPronto(page);
	const deck = "09440a66-ff6f-494a-39c9-60e67740a0a3";
	await page.locator(`.deck-picker-card[data-id="${deck}"]`).click();
	await page.waitForFunction(
		(id) =>
			document.querySelector(".print-container")?.getAttribute(
				"data-set-id",
			) === id,
		deck,
	);
	await chooseProdigi(page);
	await page.locator('[data-screen="print"][data-commerce-mode="live"]')
		.waitFor({ state: "attached", timeout: 15000 });
	await page.locator("#btn-order-print").click();
	await page.locator("#print-checkout-panel").waitFor({ state: "visible" });
	await page.fill("#delivery-text", "Rua Augusta, 1508, São Paulo");
	await statusIs(page, "address_needed");
	await page.selectOption("#delivery-country", "BR");
	await page.fill("#delivery-recipient", "Marina Albuquerque");
	await page.fill("#delivery-cpf", "12345678909");
	await page.fill("#delivery-line1", "Rua Augusta, 1508");
	await page.fill("#delivery-line2", "Apto 42");
	await page.fill("#delivery-city", "São Paulo");
	await page.fill("#delivery-region", "SP");
	await page.fill("#delivery-postal", "01305-100");
	await statusIs(page, "quoted");
	const { order, token } = await live.pay();
	await live.frame.locator('input[name="email"]').fill("buyer@example.test");
	await live.frame.locator('button[value="pay"]').click();
	await until("the paid order's fulfilment", async () => {
		const now = await live.order(order, token);
		return now.paymentStatus === "paid" && now.fulfillmentStatus === "sent"
			? now
			: false;
	}, 90000);
	return order;
}

type Flush = {
	url(): string;
	request(): { method(): string; postData(): string | null };
};
const pageFlush = (predicate: (event: { type: string; name: string; at: string }) => boolean) =>
(r: Flush) => {
	if (!r.url().endsWith("/e") || r.request().method() !== "POST") return false;
	const { batch } = JSON.parse(r.request().postData() ?? '{"batch":[]}') as {
		batch: { type: string; name: string; at: string }[];
	};
	return batch.some(predicate);
};

const JOURNEYS: Journey[] = [
	{
		id: "events-reach-the-lake",
		accepts: ["accept-events"],
		// Events are loss-tolerant and the door never waits on the lake: with the
		// writer locked out of its catalog the reader browses on, and once it is
		// back the screens shown and the deck made land, each under its own
		// message_id, the key a reader of a twice-delivered batch dedupes by.
		async run(page, api) {
			const base = readerOrigin(api);
			await page.goto(`${base}/kids`, { waitUntil: "domcontentloaded" });
			await waitForPronto(page);
			const visitorId = await until("the visitor's telemetry id", async () => {
				const id = await page.evaluate(() =>
					sessionStorage.getItem("pronto-visitor-id")
				);
				return id ?? false;
			});
			const writerSessions = async () =>
				(await operatorQuery<{ n: number }>(
					"select count(*)::int as n from pg_stat_activity where usename = 'lake'",
					[],
				))[0].n;
			await until(
				"the lake writer's catalog session",
				async () => (await writerSessions()) > 0 ? true : false,
				120000,
			);
			// The lockout holds until the terminal's flush of the screen shown during
			// it has been answered: a shorter one, inside the 5 s flush, sent nothing
			// while the writer was out, and proved nothing.
			const lockedAt = Date.now();
			const firstPath = new URL(page.url()).pathname;
			let outage = "";
			try {
				await operatorQuery("alter role lake nologin", []);
				await operatorQuery(
					"select pg_terminate_backend(pid) from pg_stat_activity where usename = 'lake'",
					[],
				);
				// Both awaited together, so the wait's timeout cannot reject unheard.
				const [answered] = await Promise.all([
					page.waitForResponse(
						pageFlush((e) =>
							e.type === "page" && e.name !== firstPath &&
							Date.parse(e.at) >= lockedAt
						),
						{ timeout: 60000 },
					),
					(async () => {
						await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
						await waitForPronto(page);
						await page.locator(".card-set-item").first().waitFor({
							state: "visible",
							timeout: 15000,
						});
						outage = new URL(page.url()).pathname;
					})(),
				]);
				if (!answered.ok()) {
					throw new Error(
						`/e answered ${answered.status()} while the writer was out: the door must not wait on the lake`,
					);
				}
				if ((await writerSessions()) !== 0) {
					throw new Error(
						"The lake writer reached its catalog while locked out: the case browsed nothing with the writer down",
					);
				}
			} finally {
				await operatorQuery("alter role lake login", []);
			}
			await until(
				"the lake writer back on its catalog",
				async () => (await writerSessions()) > 0 ? true : false,
				180000,
			);
			const since = Date.now();
			const first = new URL(`${base}/kids`).pathname;
			// The page view is flushed, and answered, before the reader leaves. Left
			// to the pagehide beacon it was lost under load: Chromium queued the beacon,
			// sendBeacon answered true, and the door never saw a request from /kids.
			const [shown] = await Promise.all([
				page.waitForResponse(
					pageFlush((e) =>
						e.type === "page" && e.name === first && Date.parse(e.at) >= since
					),
					{ timeout: 60000 },
				),
				(async () => {
					await page.goto(`${base}/kids`, { waitUntil: "domcontentloaded" });
					await waitForPronto(page);
				})(),
			]);
			if (!shown.ok()) {
				throw new Error(
					`/e answered ${shown.status()} for the page view at ${first}`,
				);
			}
			await generateDeck(page, base, "Bichos do Cerrado");
			const second = new URL(page.url()).pathname;
			const subjectId = JSON.stringify(["subject", await guestSubject(page)]);
			// Vector retries a batch the writer refused, its backoff capped at 30 s,
			// so the screen shown during the outage lands once the writer is back.
			let seen: LakeEvent[] = [];
			const landed = await until(
				"the outage's and the browse's events in the lake",
				async () => {
					const rows = [
						...await lakeEvents(visitorId),
						...await lakeEvents(subjectId),
					].filter((e) => e.at_ms >= lockedAt);
					seen = rows;
					const during = rows.some((e) =>
						e.type === "page" && e.name === outage && e.at_ms < since
					);
					const after = rows.filter((e) => e.at_ms >= since);
					const pages = new Set(
						after.filter((e) => e.type === "page").map((e) => e.name),
					);
					const created = after.some((e) =>
						e.type === "track" && e.name === "generate.create"
					);
					return during && pages.has(first) && pages.has(second) && created
						? rows
						: false;
				},
				90000,
			).catch((error) => {
				throw new Error(
					`${error.message}: wanted a page at ${outage} during the outage and pages at ${first} and ${second} and generate.create after it; the lake holds ${
						JSON.stringify(
							seen.map(({ type, name, at_ms }) => ({
								type,
								name,
								after: at_ms >= since,
							})),
						)
					}`,
				);
			});
			const ids = landed.map((e) => e.message_id);
			if (
				ids.some((id) =>
					!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
						.test(id)
				)
			) {
				throw new Error(
					`An event landed without a minted message_id: ${JSON.stringify(landed)}`,
				);
			}
			// A row delivered twice repeats its id; four distinct events hold four.
			if (new Set(ids).size < 4) {
				throw new Error(
					`The outage's page, two pages and the deck's track landed under fewer than four message_ids: ${
						JSON.stringify(landed)
					}`,
				);
			}
			// One click on Create is one track: the click bubbled through two regions
			// whose machines each answer clicks, and each announced it, under its
			// own message_id, so no dedupe by id could undo the double count.
			const creates = landed.filter((e) =>
				e.type === "track" && e.name === "generate.create" && e.at_ms >= since
			);
			if (creates.length !== 1) {
				throw new Error(
					`One deck made landed ${creates.length} generate.create tracks: ${
						JSON.stringify(creates)
					}`,
				);
			}
			const [track] = creates;
			const properties = JSON.parse(track.properties);
			if (
				JSON.stringify(properties.fields) !== "[]" ||
				typeof properties.params !== "object"
			) {
				throw new Error(
					`The deck's track carries ${track.properties}, not its params and no field`,
				);
			}
			if (JSON.stringify(landed).includes("Bichos do Cerrado")) {
				throw new Error("A typed value reached the lake");
			}
		},
	},
	{
		id: "landing-clicks-and-consent-rows",
		accepts: ["accept-ads-consent"],
		// The reader arrives holding the choice the bar stores on Accept: the shell
		// records it, and the landing's clicks, as rows.
		// fbclid is case-sensitive and must reach the row byte-exact.
		async run(page, api) {
			const base = readerOrigin(api);
			await page.addInitScript(() =>
				localStorage.setItem(
					"pronto-consent",
					JSON.stringify({
						version: "2026-11-22",
						advertising: "granted",
						at: new Date().toISOString(),
					}),
				)
			);
			await page.goto(`${base}/kids?gclid=TEST-GCLID&fbclid=AbC`, {
				waitUntil: "domcontentloaded",
			});
			await waitForPronto(page);
			await page.mouse.click(5, 5);
			if (
				await page.evaluate(() => localStorage.getItem("pronto-token")) !== null
			) {
				throw new Error(
					"Passive landing minted a guest token before any write",
				);
			}
			await page.locator('.landing-link[data-route="cards"]').click();
			await waitForPronto(page);
			await page.locator(".card-set-item .when-unset .btn-fav").first().click();
			await page.locator(".card-set-item .when-set .btn-fav").first().waitFor({
				state: "visible",
			});
			const owner = await guestSubject(page);
			const clicks = await until("the guest's click rows", async () => {
				const rows = await operatorQuery<
					{ kind: string; click_id: string; landing: string }
				>(
					"select kind, click_id, landing from pronto_attribution where owner = $1 order by kind",
					[owner],
				);
				return rows.length >= 2 ? rows : false;
			});
			const wanted = [{ kind: "fbclid", click_id: "AbC" }, {
				kind: "gclid",
				click_id: "TEST-GCLID",
			}];
			if (
				JSON.stringify(clicks.map(({ kind, click_id }) => ({ kind, click_id }))) !==
					JSON.stringify(wanted)
			) {
				throw new Error(
					`Attribution rows ${JSON.stringify(clicks)}, wanted ${
						JSON.stringify(wanted)
					}`,
				);
			}
			if (clicks.some((c) => !c.landing.endsWith("/kids"))) {
				throw new Error(
					`Landing is not the page's origin and path: ${JSON.stringify(clicks)}`,
				);
			}
			const consent = await until("the guest's consent row", async () => {
				const rows = await operatorQuery<
					{
						advertising: string;
						source: string;
						user_agent: string | null;
						page: string | null;
					}
				>(
					"select advertising, source, user_agent, page from pronto_consent where owner = $1",
					[owner],
				);
				return rows.length >= 1 ? rows : false;
			});
			if (
				consent.length !== 1 || consent[0].advertising !== "granted" ||
				consent[0].source !== "bar"
			) {
				throw new Error(
					`Consent rows ${JSON.stringify(consent)}, wanted one granted from the bar`,
				);
			}
			// Meta's website events need the browser and the page even without a click.
			if (!consent[0].user_agent || !consent[0].page?.endsWith("/kids")) {
				throw new Error(
					`The consent row carries no user agent or page: ${
						JSON.stringify(consent)
					}`,
				);
			}
		},
	},
	{
		id: "paid-order-reports-its-margin",
		accepts: ["accept-conversion-print-paid"],
		// The order's value is its margin, in BRL: what Stripe pays out at the
		// quote's reference rate less the printer's cost at the same rate.
		async run(page, api) {
			await landFromAd(page, readerOrigin(api), "granted");
			const order = await paidOrder(page, api);
			const conversion = await settledConversion("print_paid", order);
			if (
				conversion.google_status !== "sent" || conversion.meta_status !== "sent"
			) {
				throw new Error(`print_paid settled ${JSON.stringify(conversion)}`);
			}
			const [{ margin, fx_brl, cost, rate }] = await operatorQuery<
				{ margin: number; fx_brl: number; cost: number; rate: string }
			>(
				"select margin, fx_brl, cost, fx_rates->'usd'->'rate_details'->>'reference_rate' as rate from print_order where id = $1",
				[order],
			);
			// In exact decimals, as Postgres's numeric round(): half away from zero.
			const [whole, fraction = ""] = rate.split(".");
			const [num, den] = [BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
			const expected = fx_brl -
				Number((2n * BigInt(cost) * num + den) / (2n * den));
			if (margin !== expected || !(margin > 0)) {
				throw new Error(
					`Margin ${margin}, wanted ${fx_brl} - round(${cost} × ${rate}) = ${expected}`,
				);
			}
			if (Number(conversion.amount) !== margin) {
				throw new Error(
					`Margin ${margin}, conversion amount ${conversion.amount}`,
				);
			}
			const { google, meta } = await adsEvents(conversion.id);
			if (google.length !== 1 || meta.length !== 1) {
				throw new Error(
					`print_paid reached Google ${google.length} and Meta ${meta.length} times`,
				);
			}
			const [event] = google[0].body.events;
			if (
				event.conversionValue !== margin / 100 || event.currency !== "BRL" ||
				event.adIdentifiers?.gclid !== "TEST-GCLID"
			) {
				throw new Error(
					`Google's event ${JSON.stringify(event)}, margin ${margin}`,
				);
			}
			const [capi] = meta[0].body.data;
			if (
				capi.event_name !== "Purchase" ||
				capi.custom_data.value !== margin / 100 ||
				!capi.user_data.fbc?.endsWith(".AbC")
			) {
				throw new Error(`Meta's event ${JSON.stringify(capi)}`);
			}
		},
	},
	{
		id: "first-deck-reports-once",
		accepts: ["accept-conversion-deck-created"],
		// Keyed by the person, so a second deck proposes no second row.
		async run(page, api) {
			await landFromAd(page, readerOrigin(api), "granted");
			await page.locator('.landing-link[data-route="cards"]').click();
			await waitForPronto(page);
			await page.locator(".card-set-item .when-unset .btn-fav").first().click();
			await page.locator(".card-set-item .when-set .btn-fav").first().waitFor({
				state: "visible",
			});
			const owner = await guestSubject(page);
			const deck = (n: number) =>
				page.evaluate(async ({ owner, n }) => {
					const held = JSON.parse(localStorage.getItem("pronto-token") ?? "{}");
					const res = await fetch("/crud/card_set", {
						method: "POST",
						headers: {
							authorization: `Bearer ${held.token}`,
							"content-type": "application/json",
						},
						body: JSON.stringify({
							id: `conversion-${owner}-${n}`,
							name: `Deck ${n}`,
							category: "animals",
							locale: "en",
							region: "US",
							count: 0,
							cover_emoji: "🦊",
						}),
					});
					if (!res.ok) {
						throw new Error(
							`Writing a deck answered ${res.status}: ${await res.text()}`,
						);
					}
				}, { owner, n });
			const firstDeckOnce = async () => {
				const conversion = await settledConversion("deck_created", owner);
				if (
					conversion.google_status !== "sent" ||
					conversion.meta_status !== "sent" || conversion.amount !== "500"
				) {
					throw new Error(`deck_created settled ${JSON.stringify(conversion)}`);
				}
				const first = await adsEvents(conversion.id);
				if (first.google.length !== 1 || first.meta.length !== 1) {
					throw new Error(
						`deck_created reached Google ${first.google.length} and Meta ${first.meta.length} times`,
					);
				}
				const lead = first.meta[0].body.data[0];
				if (
					lead.event_name !== "Lead" || !lead.user_data.client_user_agent ||
					!lead.event_source_url
				) {
					throw new Error(`Meta's event ${JSON.stringify(lead)}`);
				}
				// The reducer and the claim run in the deck's own transaction, so once
				// the write answers there is nothing left to wait for.
				await deck(2);
				const rows = await operatorQuery<{ n: number }>(
					"select count(*)::int as n from conversion where name = 'deck_created' and key = $1",
					[owner],
				);
				const second = await adsEvents(conversion.id);
				if (
					rows[0].n !== 1 || second.google.length !== 1 ||
					second.meta.length !== 1
				) {
					throw new Error(
						`A second deck added ${rows[0].n - 1} rows, ${
							second.google.length - 1
						} Google and ${second.meta.length - 1} Meta events`,
					);
				}
			};
			// The decks are public and coverless: the library would list them to
			// every later case, so they leave when the case does.
			const drop = () =>
				page.evaluate(async (owner) => {
					const held = JSON.parse(localStorage.getItem("pronto-token") ?? "{}");
					for (const n of [1, 2]) {
						const res = await fetch(
							`/crud/card_set?id=eq.conversion-${owner}-${n}`,
							{ method: "DELETE", headers: { authorization: `Bearer ${held.token}` } },
						);
						if (!res.ok) {
							throw new Error(
								`Deleting deck ${n} answered ${res.status}: ${await res.text()}`,
							);
						}
					}
				}, owner);
			try {
				await deck(1);
				await firstDeckOnce();
			} finally {
				await drop();
			}
		},
	},
	{
		id: "refused-advertising-reports-nothing",
		accepts: ["accept-conversion-consent"],
		async run(page, api) {
			await landFromAd(page, readerOrigin(api), "denied");
			const order = await paidOrder(page, api);
			const conversion = await settledConversion("print_paid", order);
			if (
				conversion.google_status !== "sent" || conversion.meta_status !== "sent"
			) {
				throw new Error(`print_paid settled ${JSON.stringify(conversion)}`);
			}
			if (
				JSON.stringify(conversion.outcomes) !==
					JSON.stringify([{ skipped: "consent" }, { skipped: "consent" }])
			) {
				throw new Error(
					`Refused advertising answered ${JSON.stringify(conversion.outcomes)}`,
				);
			}
			const { google, meta } = await adsEvents(conversion.id);
			if (google.length || meta.length) {
				throw new Error(
					`Refused advertising reached Google ${google.length} and Meta ${meta.length} times`,
				);
			}
		},
	},
	{
		id: "hindi-about-devanagari",
		accepts: ["accept-browse"],
		async run(page, api) {
			const base = readerOrigin(api);
			// Nunito and DM Sans ship Latin alone: Hindi fell to whatever face the phone had.
			// The browser's own request: in the cluster only it resolves the reader's host.
			const response = await page.goto(`${base}/hi/about`, { waitUntil: "domcontentloaded" });
			const served = await response!.text();
			if (
				!/<html[^>]*\blang="hi"/.test(served) || /<html[^>]*\bdir="rtl"/.test(served)
			) {
				throw new Error("/hi/about is not served as left-to-right Hindi");
			}
			await waitForPronto(page);
			const face = await page.evaluate(async () => {
				const heading = document.querySelector(".shell-screen:not([hidden]) h1")!;
				await document.fonts.ready;
				return {
					dir: getComputedStyle(heading).direction,
					text: heading.textContent ?? "",
					devanagari: [...document.fonts].some((f) =>
						f.status === "loaded" && f.unicodeRange.includes("U+900-97F")
					),
				};
			});
			if (face.dir !== "ltr" || !/[ऀ-ॿ]/.test(face.text) || !face.devanagari) {
				throw new Error(
					`/hi/about does not set Hindi in its own face: ${JSON.stringify(face)}`,
				);
			}
		},
	},
	{
		id: "library-return-scroll",
		accepts: ["accept-browse"],
		async run(page, api) {
			const base = readerOrigin(api);
			const gallery = `${base}/en/gallery`;
			const deckId = "8c406e8f-abb7-181c-7904-3551846fe884";
			const deck = page.locator(
				`.shell-screen:not([hidden]) .card-set-title a[data-param-deck="${deckId}"]`,
			);
			const back = page.locator(".shell-screen:not([hidden]) .nav-back-link");
			for (const [width, advance] of [[390, false], [1280, true]] as const) {
				await page.setViewportSize({ width, height: 600 });
				await page.goto(gallery, { waitUntil: "domcontentloaded" });
				await waitForPronto(page);
				await deck.scrollIntoViewIfNeeded();
				const scroll = await page.evaluate(() => window.scrollY);
				if (scroll <= 0) {
					throw new Error("The gallery must scroll before opening a deck");
				}
				await deck.click();
				await page.waitForURL(/\/explore\/[^/]+\/[^/]+$/);
				await waitForPronto(page);
				const card = page.url();
				if (advance) {
					await page.locator(".shell-screen:not([hidden]) #btn-next").click();
					await page.waitForURL((url) =>
						url.href !== card && /\/explore\/[^/]+\/[^/]+$/.test(url.pathname)
					);
					await waitForPronto(page);
				}
				await back.click();
				await page.waitForURL(/\/en(?:\/gallery)?$/);
				await waitForPronto(page);
				const restored = await page.evaluate(() => window.scrollY);
				if (page.url() !== gallery || restored !== scroll) {
					throw new Error(
						`Back to Library returned to ${page.url()} at scroll ${restored}, expected ${gallery} at ${scroll}`,
					);
				}
				await page.goForward();
				await page.waitForURL(card);
				await waitForPronto(page);
			}
			await page.goto(`${base}/en/generate`, { waitUntil: "domcontentloaded" });
			await page.goto(`${base}/en/explore/${deckId}`, {
				waitUntil: "domcontentloaded",
			});
			await page.waitForURL(/\/explore\/[^/]+\/[^/]+$/);
			await waitForPronto(page);
			await back.click();
			await page.waitForURL(`${base}/en`);
			await waitForPronto(page);
		},
	},
];

export const JOURNEY_IDS: ReadonlySet<string> = new Set(
	JOURNEYS.map((journey) => journey.id),
);

/** Runs the journeys against the stack at `api`; 0 when every one passed. */
export async function runHostJourneys(options: {
	api: string;
	browserArgs: string[];
	filter?: string;
	/** Where the report lands, beside the planned machines' `acceptance`. */
	directory?: URL;
}): Promise<number> {
	const selected = options.filter
		? JOURNEYS.filter((journey) => journey.id === options.filter)
		: JOURNEYS;
	if (options.filter && !selected.length) return 0;
	let browser: Browser | undefined;
	const readerFor = async () => {
		browser ??= await chromium.launch({
			args: [
				"--ignore-certificate-errors",
				"--no-sandbox",
				"--disable-setuid-sandbox",
				...options.browserArgs,
			],
		});
		const context = await browser.newContext({
			locale: "pt-BR",
			viewport: { width: 1280, height: 900 },
			ignoreHTTPSErrors: true,
		});
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("console", (m) => {
			if (
				m.type() === "error" && !m.text().includes("ERR_INTERNET_DISCONNECTED")
			) errors.push(m.text());
		});
		page.on("pageerror", (err) => errors.push(err.message));
		return { page, errors };
	};
	const cases: BatteryCase[] = JOURNEYS.map((journey) => ({
		id: journey.id,
		title: journey.id,
		origin: "authored",
		host: "playwright-chromium",
		// Browser contexts are fresh; every journey acts on the one stack.
		isolation: "shared",
		planningCost: 1,
		obligations: [...journey.accepts, `acceptance-case:${journey.id}`],
		reuse: "opaque",
		async run(context) {
			const { page, errors } = await readerFor();
			try {
				await context.step("browser journey", async () => {
					let failure: unknown;
					try {
						await journey.run(page, options.api);
					} catch (error) {
						failure = error;
					}
					if (errors.length > 0) {
						const browserFailure = new Error(
							`Console/page errors occurred during ${journey.id}: ${
								errors.join(" | ")
							}`,
						);
						if (failure !== undefined) {
							throw new AggregateError(
								[failure, browserFailure],
								`${
									failure instanceof Error ? failure.message : String(failure)
								}\nBrowser errors:\n${errors.join("\n")}`,
							);
						}
						throw browserFailure;
					}
					if (failure !== undefined) throw failure;
				});
			} finally {
				context.evidence("browser-errors", errors);
				await page.context().close();
			}
		},
	}));
	const ids = new Set(selected.map((journey) => journey.id));
	const reportCase = (result: BatteryCaseReport) => {
		if (result.status === "skipped") return;
		const accepts = result.obligations.filter((o) => o.startsWith("accept-"));
		if (result.status === "passed") {
			console.log(`PASS  ${result.id}  [${accepts.join(" ")}]`);
			return;
		}
		console.log(
			`FAIL  ${result.id}  [${accepts.join(" ")}]\n      ${
				result.history.errors.map((error) => error.message).join("\n      ")
			}`,
		);
	};
	let report;
	try {
		report = await executeBattery(cases, {
			seed: batterySeed().seed,
			filter: (test) => ids.has(test.id),
			requiredObligations: [
				...new Set(
					cases.filter((test) => ids.has(test.id)).flatMap((test) =>
						test.obligations
					),
				),
			],
			onCase(result) {
				if (result.status === "passed") reportCase(result);
			},
		});
	} finally {
		await browser?.close();
	}
	await writeBatteryReport(
		"acceptance-journeys",
		report,
		new URL("../", import.meta.url),
		options.directory,
	);
	// CI reports the tail of the shared stack log when a check fails.
	for (const result of report.cases) {
		if (result.status !== "passed") reportCase(result);
	}
	console.log(
		report.statuses.failed === 0
			? `journeys: ${selected.length}/${selected.length} PASS`
			: `journeys: ${report.statuses.failed} failing`,
	);
	try {
		assertBattery(report);
	} catch (error) {
		if (error instanceof BatteryAssertionError) return 1;
		throw error;
	}
	return 0;
}

if (import.meta.main) {
	const { baseUrl } = await import("./host-services.ts");
	Deno.exit(
		await runHostJourneys({
			api: await baseUrl(Deno.args[0] ?? "."),
			browserArgs: browserArgs(),
			filter: Deno.env.get("CASE_FILTER"),
		}),
	);
}
