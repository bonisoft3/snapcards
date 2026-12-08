import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
	MachineAssertion,
	MachineCase,
	MachineTransition,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

export const oracle = (
	oracle: string,
	params: JsonValue = {},
): MachineAssertion => ({ oracle, params, fuel: 1 });

export const visible = (selector: string) => oracle("visible", { selector });
export const hidden = (selector: string) => oracle("hidden", { selector });
export const attribute = (selector: string, name: string, value: string) =>
	oracle("attribute", { selector, name, value });

export const transition = (
	id: string,
	from: string,
	to: string,
	operation: JsonValue,
): MachineTransition => ({ id, from, to, operation, fuel: 1 });

type SequentialMachineOptions = {
	id: string;
	input: JsonValue;
	caseAssertions?: MachineAssertion[];
};

export function sequentialMachine({
	id,
	input,
	caseAssertions,
}: SequentialMachineOptions) {
	const states: TestMachine["states"] = { empty: {} };
	const transitions: MachineTransition[] = [];
	const machine: TestMachine = {
		id,
		input,
		initial: "empty",
		states,
		transitions,
	};
	const cases: MachineCase[] = [];
	const path: string[] = [];
	const step = (
		stepId: string,
		operation: JsonValue,
		assertions: MachineAssertion[] = [],
		fuel = 1,
	) => {
		if (states[stepId] || transitions.some(({ id }) => id === stepId)) {
			throw Error(`Duplicate host machine step: ${stepId}`);
		}
		const clock = (operation as { clock?: { maxAdvances?: number } }).clock;
		states[stepId] = { assertions };
		transitions.push({
			id: stepId,
			from: path.at(-1) ?? "empty",
			to: stepId,
			operation,
			fuel: fuel + (clock?.maxAdvances ?? 0),
		});
		path.push(stepId);
	};
	const checkpoint = (caseId: string, covers: string[]) => {
		cases.push({
			id: caseId,
			machine: machine.id,
			path: [...path],
			selection: "mandatory",
			covers,
			...(caseAssertions ? { assertions: caseAssertions } : {}),
		});
	};
	return { machine, cases, step, checkpoint };
}
