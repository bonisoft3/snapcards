import assert from "node:assert/strict";
import { PDFDocument, PDFName } from "npm:@pdfme/pdf-lib@6.2.8";
import type { Page } from "playwright";

export async function downloadDeck(page: Page) {
	const [download] = await Promise.all([
		page.waitForEvent("download", { timeout: 60_000 }).catch(async (cause) => {
			if (page.isClosed()) throw cause;
			const status = await page.evaluate(() => {
				const el = document.querySelector("#print-shop-status");
				return el ? `${el.getAttribute("data-state")} ${el.textContent}` : "missing";
			});
			throw new Error(`Print shop failed to download the PDF (status: ${status})`, { cause });
		}),
		page.locator("#btn-shop-download").click(),
	]);
	assert.match(download.suggestedFilename(), /^snapcards-.*-a6\.pdf$/);
	return await Deno.readFile(await download.path());
}

export async function checkDeck(bytes: Uint8Array, cards: number, landscape = false) {
	const pdf = await PDFDocument.load(bytes);
	assert.equal(pdf.getPageCount(), cards * 2);
	const [width, height] = landscape ? [154, 111] : [111, 154];
	for (const page of pdf.getPages()) {
		for (const [name, box, inset] of [
			["MediaBox", page.getMediaBox(), 0],
			["BleedBox", page.getBleedBox(), 0],
			["TrimBox", page.getTrimBox(), 3],
		] as const) {
			// PDF readers silently substitute the crop box for absent production boxes.
			assert.ok(page.node.has(PDFName.of(name)), name);
			const mm = [box.x, box.y, box.width, box.height].map((pt) => Math.round(pt * 25.4 / 72 * 1000) / 1000);
			assert.deepEqual(mm, [inset, inset, width - 2 * inset, height - 2 * inset], name);
		}
	}
	return pdf;
}
