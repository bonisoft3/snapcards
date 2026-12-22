// mecha's Pdf endowment, which the session's handler declares, as the cage grants it
// (libraries/mecha/services/airlock/pdf.ts): the tests run with the app's files alone.
// A module, so the tests that import it share one global.
import { PDFDocument } from "@pdfme/pdf-lib";

type Size = { width: number; height: number };
type Page = { jpeg: Uint8Array; x: number; y: number; width: number; height: number };
Object.defineProperty(globalThis, "Pdf", {
	value: Object.freeze({
		async fromJpegs({ size, trim, title, pages }: { size: Size; trim?: Size; title?: string; pages: Page[] }) {
			if (trim !== undefined && !(
				Number.isFinite(trim?.width) && trim.width > 0 && trim.width <= size.width &&
				Number.isFinite(trim?.height) && trim.height > 0 && trim.height <= size.height
			)) {
				throw new TypeError("Pdf.fromJpegs: trim must fit inside the page");
			}
			const doc = await PDFDocument.create({ updateMetadata: false });
			if (title !== undefined) doc.setTitle(title);
			for (const { jpeg, ...at } of pages) {
				const sheet = doc.addPage([size.width, size.height]);
				if (trim) {
					sheet.setBleedBox(0, 0, size.width, size.height);
					sheet.setTrimBox((size.width - trim.width) / 2, (size.height - trim.height) / 2, trim.width, trim.height);
				}
				sheet.drawImage(await doc.embedJpg(jpeg), at);
			}
			return await doc.save({ objectsPerTick: Infinity });
		},
	}),
});
