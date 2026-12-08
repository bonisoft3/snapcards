import type { Page } from "playwright";

export const hostClock = {
	mode: "manual",
	epoch: "2026-11-24T00:00:00Z",
	nativeServices:
		"host time; provider inputs observed before browser polls advance",
} as const;

export function manualClockUrl(path: string, base: string): string {
	const url = new URL(path, base);
	url.searchParams.set("clock", hostClock.mode);
	url.searchParams.set("epoch", hostClock.epoch);
	return url.href;
}

export type ClockWait = {
	in: number;
	label: { kind: string; [key: string]: unknown };
};

export async function withManualClock<T>(
	page: () => Page,
	run: () => Promise<T>,
	policy?: { kinds: string[]; maxAdvances: number },
	observe?: (page: Page, wait: ClockWait) => Promise<boolean>,
): Promise<T> {
	if (!policy) return await run();
	if (
		!Number.isSafeInteger(policy.maxAdvances) || policy.maxAdvances < 1 ||
		!policy.kinds.length
	) throw Error("Invalid manual clock policy");
	let advances = 0;
	let done = false;
	const action = Promise.resolve().then(run).finally(() => {
		done = true;
	});
	const pump = (async () => {
		while (!done) {
			try {
				const currentPage = page();
				const due = await currentPage.evaluate(async (kinds) => {
					await new Promise<void>((resolve) =>
						requestAnimationFrame(() => resolve())
					);
					const clock = (globalThis as typeof globalThis & {
						__prontoClock?: { due(): ClockWait[] };
					}).__prontoClock;
					return clock?.due().find(({ label }) => kinds.includes(label.kind));
				}, policy.kinds);
				if (!due || (observe && !await observe(currentPage, due))) continue;
				const advanced = await currentPage.evaluate(({ due, remaining }) => {
					const clock = (globalThis as typeof globalThis & {
						__prontoClock?: { due(): ClockWait[]; advance(ms: number): number };
					}).__prontoClock;
					if (!clock) return;
					// A response may arrive after another task cancelled or replaced this wait.
					if (
						!clock.due().some((wait) =>
							wait.in === due.in &&
							JSON.stringify(wait.label) === JSON.stringify(due.label)
						)
					) return;
					if (remaining === 0) {
						throw Error(
							`Authored clock advance limit exhausted at ${
								JSON.stringify(due)
							}`,
						);
					}
					clock.advance(Math.max(0, due.in));
					return true;
				}, { due, remaining: policy.maxAdvances - advances });
				if (advanced) advances++;
			} catch (error) {
				if (
					!(error instanceof Error) ||
					!error.message.includes("Execution context was destroyed")
				) throw error;
				// Navigation discards that page's waits; continue with its new clock.
			}
		}
	})();
	try {
		const [result] = await Promise.all([action, pump]);
		return result;
	} finally {
		done = true;
		await pump;
	}
}
