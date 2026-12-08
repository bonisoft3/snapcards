import assert from "node:assert/strict";
import { chromium } from "playwright";
import { browserOracle } from "./host-browser-oracles.ts";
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
