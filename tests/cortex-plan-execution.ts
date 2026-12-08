import assert from "node:assert/strict";
import {
	type CortexScheduleJob,
	executeCortexSchedule,
} from "@bonisoft3/mecha/packages/machine-test/cortex-schedule-executor.ts";
import {
	checkCortexCase,
	type CortexBatteryOptions,
	cortexCoverage,
	type cortexFixture,
	type CortexReport,
	validateCortexCases,
} from "./cortex-battery.ts";
import type { CortexCase } from "./cortex-cases.ts";

export type CortexPlanJob = CortexScheduleJob<CortexCase>;

export async function executeCortexPlan(
	fixture: Awaited<ReturnType<typeof cortexFixture>>,
	job: CortexPlanJob,
	options: CortexBatteryOptions = {},
): Promise<CortexReport> {
	validateCortexCases(fixture, job.candidates);
	const started = performance.now();
	const executed = await executeCortexSchedule(fixture.session, job, {
		async check(session, candidate, steps, initial) {
			assert.deepEqual(
				steps.map((step) => {
					assert.equal(step.stimulus.kind, "event");
					return "payload" in step.stimulus ? step.stimulus.payload : undefined;
				}),
				[...candidate.seed, ...candidate.steps],
				"plan reached the wrong case history",
			);
			return await checkCortexCase(session, candidate, [...steps], initial);
		},
		capture: options.capture
			? async ({ candidate, checked }) => {
				await options.capture!({ id: candidate.id, checked });
			}
			: undefined,
	});
	const cases = executed.checked.map((result) => result.checked.test);
	const scenarios = executed.checked.map((result) => result.checked.scenario);
	return {
		version: 1,
		host: "pglite-cortex",
		code: fixture.session.code,
		rowReports: cortexCoverage(fixture.machines, cases),
		cases,
		scenarios,
		execution: {
			elapsedMs: performance.now() - started,
			...executed.execution,
			oracleQueries: scenarios.reduce(
				(sum, scenario) => sum + scenario.sqlAssertions,
				0,
			),
		},
	};
}
