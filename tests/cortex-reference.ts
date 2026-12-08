import type { Recorded } from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import {
	checkCortexCase,
	type CortexBatteryOptions,
	cortexCoverage,
	type cortexFixture,
	type CortexReport,
	validateCortexCases,
} from "./cortex-battery.ts";
import { type CortexCase, scenarios } from "./cortex-cases.ts";

// Fresh per-case execution is the independent oracle for scheduled prefix reuse.
export async function runCortexBattery(
	fixture: Awaited<ReturnType<typeof cortexFixture>>,
	candidates: readonly CortexCase[] = scenarios,
	options: CortexBatteryOptions = {},
): Promise<CortexReport> {
	validateCortexCases(fixture, candidates);
	const start = performance.now();
	const initial = await fixture.session.observe();
	const cases: CortexReport["cases"] = [];
	const results: CortexReport["scenarios"] = [];
	let deliveries = 0;
	for (const candidate of candidates) {
		const session = await fixture.session.fork();
		let failed = false;
		let failure: unknown;
		try {
			const steps: Recorded[] = [];
			for (const input of [...candidate.seed, ...candidate.steps]) {
				const stimulus = {
					kind: "event" as const,
					event: "deliver",
					payload: input,
				};
				steps.push({ stimulus, outcome: await session.step(stimulus) });
				deliveries++;
			}
			const checked = await checkCortexCase(session, candidate, steps, initial);
			cases.push(checked.test);
			results.push(checked.scenario);
			if (options.capture) {
				await options.capture({
					id: candidate.id,
					checked,
				});
			}
		} catch (error) {
			failed = true;
			failure = error;
			throw error;
		} finally {
			try {
				await session.close();
			} catch (cleanup) {
				if (failed) {
					throw new AggregateError(
						[failure, cleanup],
						"reference execution and cleanup failed",
					);
				}
				throw cleanup;
			}
		}
	}
	return {
		version: 1,
		host: "pglite-cortex",
		code: fixture.session.code,
		cases,
		scenarios: results,
		rowReports: cortexCoverage(fixture.machines, cases),
		execution: {
			elapsedMs: performance.now() - start,
			deliveries,
			forks: candidates.length,
			opens: candidates.length,
			checkpoints: 0,
			assertions: candidates.length,
			oracleQueries: results.reduce((n, result) => n + result.sqlAssertions, 0),
			independentDeliveries: deliveries,
		},
	};
}
