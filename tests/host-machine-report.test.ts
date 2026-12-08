import assert from "node:assert/strict";
import { machineCaseOutcomes } from "@bonisoft3/mecha/packages/machine-test/machine-report.ts";
import type {
	MachineCase,
	MachineExecutionReport,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

Deno.test("a failed shared-prefix check does not falsify completed or unexecuted cases", () => {
	const cases: MachineCase[] = ["before", "failed", "later", "opaque"].map(
		(id) => ({
			id,
			machine: id === "opaque" ? "opaque" : "study",
			path: [],
			selection: "mandatory",
			covers: [],
		}),
	);
	const schedule = {
		cases: cases.map((test) => test.id),
		snapshots: [],
		workers: [{
			id: 0,
			groups: [{
				id: "study",
				actions: cases.map((test) => ({
					kind: "check" as const,
					case: test.id,
				})),
			}],
		}],
	};
	const execution: MachineExecutionReport = {
		selected: schedule.cases,
		omitted: [],
		receipt: {
			actions: [{
				worker: 0,
				group: "study",
				index: 0,
				action: { kind: "check", case: "before" },
				status: "passed",
				elapsedMs: 1,
			}, {
				worker: 0,
				group: "study",
				index: 1,
				action: { kind: "check", case: "failed" },
				status: "failed",
				elapsedMs: 1,
				error: "wrong value",
			}],
		},
		observations: [{
			worker: 0,
			group: "study",
			index: 1,
			kind: "assert",
			id: "value",
			status: "failed",
			elapsedMs: 1,
			error: "wrong value",
		}],
	};
	const outcomes = machineCaseOutcomes(schedule, cases, execution);
	assert.deepEqual(outcomes.map((test) => test.status), [
		"passed",
		"failed",
		"blocked",
		"blocked",
	]);
	assert.equal(outcomes[1].history.errors[0].step, "value");
	assert.deepEqual(outcomes.slice(0, 2).map((test) => test.elapsedMs), [1, 1]);
	const withCleanup = machineCaseOutcomes(schedule, cases, {
		...execution,
		receipt: {
			actions: [...execution.receipt.actions, {
				worker: 0,
				group: "study",
				index: 0,
				action: { kind: "close" },
				status: "failed",
				elapsedMs: 1,
				error: "cleanup failed",
				cleanup: true,
			}],
		},
	});
	assert.deepEqual(
		withCleanup[1].history.errors.map((error) => error.message),
		["wrong value", "cleanup failed"],
	);
	const cleanup = machineCaseOutcomes(schedule, cases, {
		...execution,
		receipt: {
			actions: [execution.receipt.actions[0], {
				worker: 0,
				group: "study",
				index: 1,
				action: { kind: "close" },
				status: "failed",
				elapsedMs: 1,
				error: "close failed",
			}],
		},
		observations: [],
	});
	assert.deepEqual(cleanup.map((test) => test.status), [
		"failed",
		"blocked",
		"blocked",
		"blocked",
	]);
});

Deno.test("case timing includes its assertions and resets at the next open", () => {
	const cases: MachineCase[] = ["first", "second"].map((id) => ({
		id,
		machine: "m",
		path: [],
		selection: "mandatory",
		covers: [],
	}));
	const actions = [
		{ kind: "open" as const },
		{ kind: "check" as const, case: "first" },
		{ kind: "close" as const },
		{ kind: "open" as const },
		{ kind: "check" as const, case: "second" },
		{ kind: "close" as const },
	];
	const schedule = {
		cases: cases.map((test) => test.id),
		snapshots: [],
		workers: [{ id: 0, groups: [{ id: "m", actions }] }],
	};
	const execution: MachineExecutionReport = {
		selected: schedule.cases,
		omitted: [],
		observations: [],
		receipt: {
			actions: actions.map((action, index) => ({
				worker: 0,
				group: "m",
				index,
				action,
				status: "passed",
				elapsedMs: index === 2 ? 100 : 2,
			})),
		},
	};
	assert.deepEqual(
		machineCaseOutcomes(schedule, cases, execution).map((test) =>
			test.elapsedMs
		),
		[4, 4],
	);
});
