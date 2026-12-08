import type {
	MachineCase,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import { transition } from "./host-machine-authoring.ts";

export function addHostVisualCases(
	machines: TestMachine[],
	cases: MachineCase[],
) {
	const tablet: TestMachine = {
		id: "visual-tablet",
		input: { viewport: { width: 820, height: 1180 }, locale: "en-US" },
		initial: "empty",
		states: { empty: {}, library: {} },
		transitions: [transition(
			"library",
			"empty",
			"library",
			{ kind: "goto", path: "/en" },
		)],
	};
	machines.push(tablet);
	const candidates: MachineCase[] = [
		...cases.filter((test) => {
			const machine = machines.find((machine) => machine.id === test.machine)!;
			return !(machine.input as Record<string, unknown>).target;
		}),
		{
			id: "tablet-library",
			machine: tablet.id,
			path: ["library"],
			selection: "mandatory",
			covers: [],
		},
	];
	const floors = new Set([
		"mobile-header-controls-fit",
		"print-layout-and-browser-hatch",
		"tablet-library",
	]);
	for (const candidate of candidates) {
		const index = machines.findIndex((machine) =>
			machine.id === candidate.machine
		);
		const machine = machines[index];
		const edge = machine.transitions.find((edge) =>
			edge.id === candidate.path.at(-1)
		)!;
		const id = `visual:${candidate.id}`;
		machines[index] = {
			...machine,
			states: {
				...machine.states,
				[id]: { assertions: [{ oracle: "visual-clean", fuel: 1 }] },
			},
			transitions: [...machine.transitions, {
				id,
				from: edge.to,
				to: id,
				operation: { kind: "measure-visual", id },
				fuel: 3,
			}],
		};
		cases.push({
			id,
			machine: machine.id,
			path: [...candidate.path, id],
			selection: floors.has(candidate.id) ? "mandatory" : "budgeted",
			covers: [id],
		});
	}
}
