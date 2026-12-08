/// <reference lib="dom" />
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
	type BrowserObservation,
	domOracle,
} from "@bonisoft3/mecha/packages/machine-test/dom-oracle.ts";

export function browserOracle(oracle: string) {
	return [
			"print-calls",
			"generated-deck",
			"generation-ready",
			"generation-settled",
			"redraw",
		].includes(oracle)
		? snapcardsOracle
		: domOracle;
}

// This function crosses the browser boundary; every dependency stays inside it.
function snapcardsOracle(serialized: string): BrowserObservation | boolean {
	const query = JSON.parse(serialized) as {
		oracle: string;
		params: Record<string, JsonValue>;
		wait?: boolean;
	};
	const p = query.params;
	const element = typeof p.selector === "string"
		? document.querySelector(p.selector)
		: null;
	let pass = false;
	let actual: JsonValue = null;
	switch (query.oracle) {
		case "print-calls":
			actual = (globalThis as unknown as { __machinePrintCalls?: number })
				.__machinePrintCalls ?? null;
			pass = actual === p.value;
			break;
		case "generated-deck": {
			const id =
				document.querySelector("#preview-card-container")?.getAttribute(
					"data-set-id",
				) ?? "";
			const name = document.querySelector(
				`.gen-job-row[data-set-id="${id}"] .gen-job-name`,
			)?.textContent?.trim() ?? null;
			actual = { id, name };
			pass =
				/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
					.test(id) && name === p.title;
			break;
		}
		case "generation-ready":
		case "generation-settled": {
			const levels = Array.from(
				element?.querySelectorAll(".deck-level-state") ?? [],
			).map((node) => ({
				level: node.getAttribute("data-level"),
				state: node.getAttribute("data-state"),
			}));
			actual = levels;
			pass = levels.some((row) => row.level === "3") &&
				!levels.some((row) => row.state === "running");
			if (query.oracle === "generation-ready") {
				pass = levels.length === 2 && levels.some((row) => row.level === "2") &&
					levels.some((row) => row.level === "3") && levels.every((row) =>
						row.state === "complete"
					);
			}
			break;
		}
		case "redraw": {
			actual = {
				redraw: element?.getAttribute("data-redraw") ?? null,
				art: element?.querySelector(".card-edit-progress")?.getAttribute(
					"data-art",
				) ?? null,
			};
			pass = actual.redraw === "settled" && actual.art === p.value;
			break;
		}
		default:
			throw Error(`Unknown browser oracle ${query.oracle}`);
	}
	return query.wait ? pass : { pass, actual };
}
