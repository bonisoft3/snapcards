import assert from "node:assert/strict";
import { chromium } from "playwright";
import { browserOracle, oracleTimeout, waitForOracle } from "./host-browser-oracles.ts";
Deno.test("browser oracles reject missing evidence and detect invalid redraw and generation states", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(
			`<div class="job"><i class="deck-level-state" data-level="3" data-state="running"></i></div><form data-redraw="running"><i class="card-edit-progress" data-art="drawn"></i></form><img src="before"><span class="title">Solar</span>`,
		);
		const observe = async (oracle: string, params: Record<string, unknown>) => {
			const result = await page.evaluate(
				browserOracle(oracle),
				JSON.stringify({ oracle, params }),
			);
			assert.notEqual(typeof result, "boolean");
			return typeof result !== "boolean" && result.pass;
		};
		assert.equal(
			await observe("text", {
				selector: ".missing",
				contains: "Solar",
				all: true,
			}),
			false,
		);
		assert.equal(
			await observe("text", {
				selector: ".title",
				contains: "solar",
				ignoreCase: true,
				all: true,
			}),
			true,
		);
		assert.equal(
			await observe("text", { selector: ".title", value: "Solar" }),
			true,
		);
		assert.equal(
			await observe("text", { selector: ".title", value: "Sol" }),
			false,
		);
		assert.equal(
			await observe("changed", {
				selector: "img",
				name: "src",
				value: "before",
			}),
			false,
		);
		assert.equal(
			await observe("changed", {
				selector: ".missing",
				name: "src",
				value: "before",
			}),
			false,
		);
		assert.equal(
			await observe("redraw", { selector: "form", value: "drawn" }),
			false,
		);
		assert.equal(
			await observe("generation-settled", { selector: ".job" }),
			false,
		);
		assert.equal(
			await observe("generation-ready", { selector: ".job" }),
			false,
		);
		await page.locator(".job").evaluate((node) =>
			node.innerHTML =
				'<i class="deck-level-state" data-level="2" data-state="complete"></i><i class="deck-level-state" data-level="3" data-state="failed"></i>'
		);
		assert.equal(
			await observe("generation-settled", { selector: ".job" }),
			true,
		);
		assert.equal(
			await observe("generation-ready", { selector: ".job" }),
			false,
		);
		await page.locator('.deck-level-state[data-level="3"]').evaluate((node) =>
			node.setAttribute("data-state", "complete")
		);
		assert.equal(await observe("generation-ready", { selector: ".job" }), true);
		assert.equal(await observe("fits", { selector: ".missing" }), false);
		assert.equal(await observe("fits", {}), false);
		await page.locator("form").evaluate((node) =>
			node.setAttribute("data-redraw", "settled")
		);
		await page.locator(".deck-level-state").first().evaluate((node) =>
			node.setAttribute("data-state", "completed")
		);
		assert.equal(
			await observe("redraw", { selector: "form", value: "drawn" }),
			true,
		);
		assert.equal(
			await observe("generation-settled", { selector: ".job" }),
			true,
		);
		await page.locator(".card-edit-progress").evaluate((node) =>
			node.setAttribute("data-art", "failed")
		);
		assert.equal(
			await observe("redraw", { selector: "form", value: "drawn" }),
			false,
		);
		assert.equal(
			await observe("redraw", { selector: "form", value: "failed" }),
			true,
		);
		// The selected ID can change before the previous deck leaves the sheet.
		await page.setContent(`
			<div class="print-container" data-set-id="ocean"></div>
			<button class="deck-picker-card" data-id="ocean"><span class="meta-tag"><b>1</b></span></button>
			<div class="sheet-paper-primary"><div class="print-card" data-set-id="fruit">
				<div class="print-card-illustration"><img src="fruit"></div>
			</div></div>`);
		const printable = () => observe("print-deck", { deck: "ocean" });
		assert.equal(await printable(), false);
		await page.evaluate(() => {
			document.querySelector(".print-card")!.setAttribute("data-set-id", "ocean");
			document.querySelector("img")!.setAttribute("src", "{back}");
		});
		assert.equal(await printable(), false);
		const deck = waitForOracle(page, { oracle: "print-deck", params: { deck: "ocean" } });
		await page.locator("img").evaluate((image) => image.setAttribute("src", "whale"));
		await deck;
		assert.equal(await printable(), true);
		// Checkout reads every cell, including any inert exit left by the previous deck.
		await page.locator(".sheet-paper-primary").evaluate((sheet) =>
			sheet.insertAdjacentHTML("beforeend", '<div data-exit inert><div class="print-card" data-set-id="fruit"></div></div>')
		);
		assert.equal(await printable(), false);
		await page.locator("[data-exit]").evaluate((cell) => cell.remove());
		assert.equal(await printable(), true);
		await page.locator(".meta-tag b").evaluate((count) => count.textContent = "2");
		assert.equal(await printable(), false);
		await page.route(
			"http://oracle.test/**",
			(route) =>
				route.fulfill({ contentType: "text/html", body: "route fixture" }),
		);
		await page.goto(
			"http://oracle.test/en?clock=manual&epoch=2026-01-01&q=cards",
		);
		assert.equal(
			await observe("url", {
				path: "/en?q=cards",
				ignoreQuery: ["clock", "epoch"],
			}),
			true,
		);
		assert.equal(
			await observe("url", {
				path: "/en?q=wrong",
				ignoreQuery: ["clock", "epoch"],
			}),
			false,
		);
		assert.equal(await observe("url", { path: "/en?q=cards" }), false);
	} finally {
		await browser.close();
	}
});

Deno.test("only generation settlement uses the deck generation deadline", () => {
	assert.deepEqual(
		["generated-deck", "generation-settled", "generation-ready", "visible"].map(oracleTimeout),
		[30_000, 120_000, 30_000, 30_000],
	);
});
