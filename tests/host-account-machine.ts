import type {
	MachineCase,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import {
	hidden,
	oracle,
	transition as step,
	visible,
} from "./host-machine-authoring.ts";
const input = { viewport: { width: 1280, height: 900 }, locale: "pt-BR" };
const panel = "body > nav .shell-signin-panel";
const entry = "body > nav .shell-passkey-form input";
const signin: TestMachine = {
	id: "account-signin-entry",
	input: { ...input, passkey: true },
	initial: "empty",
	states: {
		empty: {},
		library: {
			assertions: [
				visible(".card-set-item"),
				visible("body > nav .shell-signin"),
				hidden(panel),
			],
		},
		choices: {
			assertions: [
				visible(panel),
				visible(`${panel} .shell-passkey[data-auth-action="accounts"]`),
				oracle("count", { selector: `${panel} .shell-provider`, value: 0 }),
				oracle("count", {
					selector:
						'main [role="dialog"][aria-modal="true"], main [data-auth-action="passkey-signin"]',
					value: 0,
				}),
			],
		},
		device: {
			assertions: [visible(entry), visible("body > nav .shell-passkey-go")],
		},
	},
	transitions: [
		step("load", "empty", "library", {
			kind: "goto",
			path: "/",
			settled: visible("body > nav .shell-signin"),
		}),
		step("signin", "library", "choices", {
			kind: "click",
			selector: "body > nav .shell-signin",
			settled: visible(panel),
		}),
		step("this-device", "choices", "device", {
			kind: "click",
			selector: `${panel} .shell-passkey`,
			settled: visible(entry),
		}),
	],
};

const deck = '.card-set-item[data-id="09440a66-ff6f-494a-39c9-60e67740a0a3"]';
const arm = (marked: boolean) => `${deck} .when-${marked ? "set" : "unset"}`;
const count = (marked: boolean, value: number) =>
	oracle("text-delta", {
		selector: `${arm(marked)} .fav-count`,
		memory: "favoriteCount",
		delta: value,
	});
const favoriteState = (
	marked: boolean,
	value: number,
) => [
	visible(`${arm(marked)} .btn-fav`),
	hidden(`${arm(!marked)} .btn-fav`),
	count(marked, value),
];
const favorite: TestMachine = {
	id: "account-favorite-roundtrip",
	input,
	initial: "empty",
	states: {
		empty: {},
		loaded: {
			assertions: [
				visible(`${arm(false)} .btn-fav`),
				hidden(`${arm(true)} .btn-fav`),
			],
		},
		ready: { assertions: favoriteState(false, 0) },
		marked: { assertions: favoriteState(true, 1) },
		reader: {},
		observed: { assertions: favoriteState(false, 1) },
		owner: { assertions: favoriteState(true, 1) },
		restored: { assertions: favoriteState(false, 0) },
		readerAgain: {},
		finished: { assertions: favoriteState(false, 0) },
	},
	transitions: [
		step("load", "empty", "loaded", {
			kind: "goto",
			path: "/",
			settled: visible(`${arm(false)} .btn-fav`),
		}),
		step("baseline", "loaded", "ready", {
			kind: "remember",
			source: "text",
			selector: `${arm(false)} .fav-count`,
			memory: "favoriteCount",
		}),
		step("favorite", "ready", "marked", {
			kind: "click",
			selector: `${arm(false)} .btn-fav`,
			settled: count(true, 1),
		}),
		step("reader", "marked", "reader", { kind: "actor", name: "reader" }),
		step("observe", "reader", "observed", {
			kind: "goto",
			path: "/",
			settled: count(false, 1),
		}),
		step("owner", "observed", "owner", { kind: "actor", name: "owner" }),
		step("unfavorite", "owner", "restored", {
			kind: "click",
			selector: `${arm(true)} .btn-fav`,
			settled: count(false, 0),
		}),
		step("reader-again", "restored", "readerAgain", {
			kind: "actor",
			name: "reader",
		}),
		step("observe-restored", "readerAgain", "finished", {
			kind: "wait",
			settled: count(false, 0),
		}),
	],
};

export const accountMachines: TestMachine[] = [signin, favorite];
export const accountCases: MachineCase[] = [
	{
		id: "signin-local-device-choice",
		machine: signin.id,
		path: ["load", "signin"],
		covers: ["accept-signin", "ui:nav-signin-choice"],
	},
	{
		id: "signin-empty-device-entry",
		machine: signin.id,
		path: ["load", "signin", "this-device"],
		covers: ["accept-signin", "ui:empty-device-account-entry"],
	},
	{
		id: "favorite-reader-isolation-roundtrip",
		machine: favorite.id,
		path: [
			"load",
			"baseline",
			"favorite",
			"reader",
			"observe",
			"owner",
			"unfavorite",
			"reader-again",
			"observe-restored",
		],
		covers: [
			"accept-favorite",
			"ui:favorite-reader-isolation",
			"ui:favorite-shared-count",
			"ui:favorite-roundtrip",
		],
	},
].map((test) => ({
	...test,
	selection: "mandatory",
	assertions: [oracle("no-errors")],
}));
