/// <reference lib="dom" />
import { until } from "@bonisoft3/omnishell/test/browser-wait.ts";
import type { Page } from "playwright";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
	type BrowserObservation,
	domOracle,
} from "@bonisoft3/mecha/packages/machine-test/dom-oracle.ts";

export function browserOracle(oracle: string) {
	return [
			"print-calls",
			"print-deck",
			"generated-deck",
			"generation-ready",
			"generation-settled",
			"redraw",
		].includes(oracle)
		? snapcardsOracle
		: domOracle;
}

export const oracleTimeout = (oracle: string) =>
	oracle === "generation-settled" ? 120_000 : 30_000;

export function waitForOracle(
	page: Page,
	query: { oracle: string; params: Record<string, JsonValue> },
) {
	const check = browserOracle(query.oracle);
	const serialized = JSON.stringify({ ...query, wait: true });
	return until(page, async () => await page.evaluate(check, serialized) === true, {
		label: query.oracle,
		timeout: oracleTimeout(query.oracle),
	});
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
		case "print-deck": {
			const id = document.querySelector(".print-container")?.getAttribute("data-set-id");
			const count = Number(document.querySelector(
				`.deck-picker-card[data-id="${CSS.escape(String(p.deck))}"] .meta-tag b`,
			)?.textContent);
			const cards = [...document.querySelectorAll(".sheet-paper-primary .print-card")];
			const cardReady = (card: Element) => {
				const src = card.querySelector(".print-card-illustration img")?.getAttribute("src");
				return card.getAttribute("data-set-id") === p.deck && Boolean(src) && !src!.startsWith("{");
			};
			const ready = cards.filter(cardReady).length;
			pass = id === p.deck && count > 0 && count === cards.length && ready === count;
			const detail = (card: Element) => ({
				id: card.getAttribute("data-id"),
				setId: card.getAttribute("data-set-id"),
				exit: Boolean(card.closest("[data-exit]")),
				src: card.querySelector(".print-card-illustration img")?.getAttribute("src") ?? null,
			});
			const unready = pass ? [] : cards.filter((card) => !cardReady(card)).map(detail);
			actual = {
				id: id ?? null,
				count: Number.isFinite(count) ? count : null,
				cards: cards.length,
				ready,
				...(pass ? {} : unready.length > 0 ? { unready } : cards.length !== count ? { cardsDetail: cards.map(detail) } : {}),
			};
			break;
		}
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
