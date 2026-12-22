import { suite } from "../tests/battery.ts";
const testCase = suite({ id: "commerce-effects", host: "http-simulator", origin: "authored" });

// Residual white-box and PDF-geometry checks; request/response contracts and
// stateful simulator lifecycles live declaratively in program_commerce.cue.
import { strict as assert } from "node:assert";
import * as sessionEffect from "../effects/print-session.js";
import * as statusBrEffect from "../effects/print-status-br.js";
import { flipDeck, md5Hex, postcard } from "./catalogue.ts";
import { createCloudprinterSimulator } from "./cloudprinter-simulator.ts";
import { createSimulator } from "./simulator.ts";
import { currencyScale } from "./money.ts";
import { PDFDocument, PDFName } from "@pdfme/pdf-lib";

import "./pdf-endowment.ts";

function checkBoxes(pdf: PDFDocument, width: number, height: number, trimWidth: number, trimHeight: number) {
	for (const page of pdf.getPages()) {
		assert.ok(page.node.has(PDFName.of("BleedBox")));
		assert.deepEqual(page.getBleedBox(), page.getMediaBox());
		const trim = page.getTrimBox();
		assert.ok(Math.abs(page.getWidth() - width) < 0.001 && Math.abs(page.getHeight() - height) < 0.001);
		assert.ok(Math.abs(trim.width - trimWidth) < 0.001 && Math.abs(trim.height - trimHeight) < 0.001);
		assert.ok(Math.abs(trim.x * 2 + trim.width - width) < 0.001 && Math.abs(trim.y * 2 + trim.height - height) < 0.001);
	}
}

const json = (body: unknown) =>
	JSON.stringify(body, (_, v) => v instanceof Uint8Array ? btoa(String.fromCharCode(...v)) : v);

// deno-lint-ignore no-explicit-any
const handler = (module: { issue: unknown }) => module.issue as (...args: any[]) => Promise<any>;
const session = handler(sessionEffect);
const statusBr = handler(statusBrEffect);

type Fetcher = (req: Request) => Promise<Response> | Response;
const ORIGIN = "https://app.example";
const KEYS = { STRIPE_PUBLISHABLE_KEY: "pk_test_deployment" };
function sinkOf(fetcher: Fetcher, headers: Record<string, string>, key: string, contentType = "application/json", blobs = new Map<string, Uint8Array>()) {
	return {
		key,
		origin: ORIGIN,
		blob: (k: string) => { const b = blobs.get(k); return b ? Promise.resolve(new Blob([b as Uint8Array<ArrayBuffer>])) : Promise.reject(new Error(`no blob ${k}`)); },
		async fetch(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
			const res = await fetcher(new Request(`http://sink${path}`, {
				method: init.method ?? "GET",
				headers: { ...init.headers, ...headers, "Idempotency-Key": key, ...(init.body === undefined ? {} : { "Content-Type": contentType }) },
				...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : json(init.body) }),
			}));
			const text = await res.text();
			return { status: res.status, body: (res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : text };
		},
	};
}
const ID = "11111111-1111-4111-8111-111111111111";

// A whole JPEG of the print area's size, as the checkout stores each card.
async function artwork() {
	const canvas = new Uint8Array([
		0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, postcard.heightPx >> 8, postcard.heightPx & 255, postcard.widthPx >> 8, postcard.widthPx & 255, 3,
		1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9,
	]);
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", canvas));
	return { bytes: canvas, key: `${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}.jpg` };
}

// A handler imports nothing, so its scales are its own; one drifted from
// Stripe's would charge a hundred times too much or too little.
testCase("the price's scales are money.ts's for every currency an order is charged in", async () => {
	const source = await Deno.readTextFile(new URL("../effects/print-fx.js", import.meta.url));
	const table = Object.fromEntries([...source.matchAll(/(\w{3}): (\d+)n/g)].map((m) => [m[1], Number(m[2])]));
	for (const currency of ["brl", "ars", "ils", "usd", "gbp", "cny", "inr"]) assert.equal(table[currency], currencyScale(currency), currency);
});

testCase("postcard and Brazil coil PDF geometry, source constants, and CloudCore textbook preflight rejection hold", async () => {
	const card = await artwork();
	const cpSecrets = { CLOUDPRINTER_API_KEY: "cp_sim" };
	const files = new Map<string, Uint8Array>();
	const hooks: { type: string; order: string; order_reference: string }[] = [];
	const door = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, async (req) => {
		const url = new URL(req.url);
		if (url.pathname === "/signal/cloudprinter") {
			hooks.push(await req.json());
			return new Response("{}");
		}
		const key = url.pathname.replace(/^\/blobs\/mecha-objects\//, "");
		const bytes = files.get(key);
		if (!bytes) return new Response("not found", { status: 404 });
		return new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { "content-type": "application/pdf" } });
	});
	const doorOrigin = `http://127.0.0.1:${door.addr.port}`;
	const cp = createCloudprinterSimulator({ apiKey: "cp_sim", door: doorOrigin, webhookUrl: `${doorOrigin}/signal/cloudprinter` });
	const stripe = createSimulator({ secretKey: "simulator", webhookSecret: "w", webhookUrl: "http://127.0.0.1:1/", checkoutOrigin: "http://checkout" });
	try {
		const stripeSink = (key: string) =>
			sinkOf(stripe.fetch, { Authorization: "Bearer simulator" }, key, "application/x-www-form-urlencoded", new Map([[card.key, card.bytes]]));
		const cpSink = (key: string) => sinkOf(cp.fetch, {}, key, "application/json", files);

		const postcardSession = (await session({
			id: ID,
			total: 6728,
			currency: "brl",
			title: "Deck",
			artwork: [card.key],
			opened_epoch: Math.floor(Date.now() / 1000),
		}, stripeSink(`print-session:${ID}`), KEYS)).done;
		const postcardPdf = await PDFDocument.load(postcardSession.file.$blob.bytes, { updateMetadata: false });
		assert.equal(postcardPdf.getPageCount(), 2, "a page per face");
		const pt = 72 / postcard.dpi;
		checkBoxes(postcardPdf, postcard.panels.front.width * pt, postcard.heightPx * pt, postcard.trim.width * pt, postcard.trim.height * pt);

		const quoteBrSrc = await Deno.readTextFile(new URL("../effects/print-quote-br.js", import.meta.url));
		const placeBrSrc = await Deno.readTextFile(new URL("../effects/print-place-br.js", import.meta.url));
		const sessionSrc = await Deno.readTextFile(new URL("../effects/print-session.js", import.meta.url));
		assert.ok(sessionSrc.includes(`const COIL_MIN_PAGES = ${flipDeck.minPages};`));
		for (const src of [quoteBrSrc, placeBrSrc]) {
			assert.ok(src.includes(`Math.max(${flipDeck.minPages}, input.cards * 2)`));
			assert.ok(src.includes(flipDeck.stocks.gloss.pageblock) && src.includes(flipDeck.stocks.mohawk.pageblock));
			assert.ok(src.includes("BR-Sao Paulo Metropolitan Region and suburbs") && src.includes("BR-Rio Grande do Sul"));
		}

		for (const [totalPages, pageblockPages] of [["18", "18"], ["25", "25"], ["24", "20"]] as const) {
			const badOpts = [
				{ type: "total_pages", count: totalPages },
				{ type: flipDeck.stocks.gloss.pageblock, count: pageblockPages },
				{ type: flipDeck.stocks.gloss.cover, count: "1" },
				{ type: flipDeck.stocks.gloss.finish, count: "1" },
				{ type: flipDeck.stocks.gloss.binding, count: "1" },
			];
			const qBad = await cp.fetch(new Request("http://cp/cloudcore/1.0/orders/quote", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					apikey: "cp_sim",
					currency: "USD",
					country: "BR",
					state: "BR-Sao Paulo Metropolitan Region and suburbs",
					items: [{ reference: "deck-1", product: flipDeck.sku, count: "1", options: badOpts }],
				}),
			}));
			assert.equal(qBad.status, 400);
		}

		let coverMd5 = "";
		for (const [cards, wantPages] of [[1, 24], [10, 24], [12, 24], [13, 26]] as const) {
			const s = (await session({
				id: crypto.randomUUID(),
				total: 6389,
				currency: "brl",
				country: "BR",
				title: "Animais",
				artwork: Array(cards).fill(card.key),
				opened_epoch: Math.floor(Date.now() / 1000),
			}, stripeSink(`session-br:${cards}`), KEYS)).done;
			assert.ok(s.cover?.$blob, "BR session emits cover PDF alongside book PDF");
			const bookPdf = await PDFDocument.load(s.file.$blob.bytes, { updateMetadata: false });
			const coverPdf = await PDFDocument.load(s.cover.$blob.bytes, { updateMetadata: false });
			assert.equal(bookPdf.getPageCount(), wantPages, `cards=${cards}`);
			assert.equal(coverPdf.getPageCount(), 2, "Coil cover is 2 pages (front + back)");
			for (const pdf of [bookPdf, coverPdf]) {
				checkBoxes(pdf, flipDeck.pagePt.width, flipDeck.pagePt.height, 148 * 72 / 25.4, 105 * 72 / 25.4);
			}
			if (cards === 10) {
				files.set("effects/book.pdf", s.file.$blob.bytes);
				files.set("effects/cover.pdf", s.cover.$blob.bytes);
				coverMd5 = md5Hex(s.cover.$blob.bytes);
			}
		}

		// /orders/add rejects odd page counts synchronously, while 20-page blocks register (201)
		// at CloudCore and fail asynchronously in textbook preflight (ItemProduceError).
		const doc20 = await PDFDocument.create({ updateMetadata: false });
		for (let i = 0; i < 20; i++) doc20.addPage([flipDeck.pagePt.width, flipDeck.pagePt.height]);
		const bytes20 = await doc20.save({ objectsPerTick: Infinity });
		files.set("effects/book-20.pdf", bytes20);
		const addPayload = (reference: string, pages: string, bookKey: string, bookBytes: Uint8Array) => ({
			apikey: "cp_sim",
			reference,
			email: "davi@davi.eng.br",
			addresses: [{
				type: "delivery",
				firstname: "Marina",
				lastname: "Albuquerque",
				street1: "Rua Augusta, 1508",
				zip: "01305-100",
				city: "São Paulo",
				state: "BR-Sao Paulo Metropolitan Region and suburbs",
				country: "BR",
				email: "buyer@example.test",
				phone: "+55 11 00000-0000",
				customer_identification: "123.456.789-09",
			}],
			items: [{
				reference: "deck-1",
				product: flipDeck.sku,
				shipping_level: "cp_saver",
				title: "Animais",
				count: "1",
				files: [
					{ type: "cover", url: `${ORIGIN}/blobs/mecha-objects/effects/cover.pdf`, md5sum: coverMd5 },
					{ type: "book", url: `${ORIGIN}/blobs/mecha-objects/${bookKey}`, md5sum: md5Hex(bookBytes) },
				],
				options: [
					{ type: "total_pages", count: pages },
					{ type: flipDeck.stocks.gloss.pageblock, count: pages },
					{ type: flipDeck.stocks.gloss.cover, count: "1" },
					{ type: flipDeck.stocks.gloss.finish, count: "1" },
					{ type: flipDeck.stocks.gloss.binding, count: "1" },
				],
			}],
		});
		const oddAdd = addPayload("odd-25", "25", "effects/book.pdf", files.get("effects/book.pdf")!);
		assert.equal((await cp.fetch(new Request("http://cp/cloudcore/1.0/orders/add", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(oddAdd),
		}))).status, 400);

		const parkedRef = "00f28b49-aeee-427f-8863-a32e36eb460f";
		const reg20 = await cp.fetch(new Request("http://cp/cloudcore/1.0/orders/add", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(addPayload(parkedRef, "20", "effects/book-20.pdf", bytes20)),
		}));
		assert.equal(reg20.status, 201);
		await cp.settled();
		assert.equal(hooks.at(-1)?.type, "CloudprinterItemError");
		assert.equal(hooks.at(-1)?.order_reference, parkedRef);
		assert.deepEqual(await statusBr({ id: parkedRef, vendor_order_id: `cp_${parkedRef.replaceAll("-", "").slice(0, 12)}` }, cpSink("status-br:parked"), cpSecrets), {
			failed: { state: "ItemProduceError" },
		});
	} finally {
		await cp.settled();
		await door.shutdown();
	}
});
