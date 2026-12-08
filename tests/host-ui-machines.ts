import type {
	MachineAssertion,
	MachineCase,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import {
	attribute,
	oracle,
	transition as step,
	visible,
} from "./host-machine-authoring.ts";
const click = (selector: string, settled: MachineAssertion) => ({
	kind: "click",
	selector,
	settled,
});
const desktop = { viewport: { width: 1280, height: 900 }, locale: "en-US" };
const library = ".shell-screen:not([hidden]) .library-shell";
const shelf = (value: string) =>
	attribute(library, "data-author-filter", value);
const route = (path: string) => oracle("url", { path });
const currentNav = (path: string) => [
	oracle("count", {
		selector: 'body > nav > a[aria-current="page"]',
		value: 1,
	}),
	attribute('body > nav > a[aria-current="page"]', "href", path),
];
const searchResults = oracle("text", {
	selector: `${library} .card-set-title`,
	contains: "solar",
	ignoreCase: true,
	all: true,
});
const searched = [
	route("/en/gallery"),
	shelf("gallery"),
	oracle("value", { selector: `${library} #library-search`, value: "solar" }),
	oracle("hidden", { selector: `${library} .featured-hero` }),
	searchResults,
];
const libraryMachine: TestMachine = {
	id: "library-navigation",
	input: desktop,
	initial: "empty",
	states: {
		empty: {},
		home: { assertions: [route("/en"), shelf(""), ...currentNav("/en")] },
		gallery: {
			assertions: [
				route("/en/gallery"),
				shelf("gallery"),
				...currentNav("/en/gallery"),
			],
		},
		searched: { assertions: searched },
		deck: {
			assertions: [visible("#btn-next"), visible(".card-front[data-front]")],
		},
		returned: { assertions: searched },
		mine: {
			assertions: [route("/en/mine"), shelf("mine"), ...currentNav("/en/mine")],
		},
		about: {
			assertions: [
				visible('.shell-screen:not([hidden]) [data-screen="about"]'),
			],
		},
	},
	transitions: [
		step("load", "empty", "home", { kind: "goto", path: "/en" }),
		step(
			"gallery",
			"home",
			"gallery",
			click('body > nav > a[data-param-shelf="gallery"]', shelf("gallery")),
		),
		step("search", "gallery", "searched", {
			kind: "fill",
			selector: `${library} #library-search`,
			value: "solar",
			settled: searchResults,
		}),
		step(
			"open-result",
			"searched",
			"deck",
			click(`${library} .card-set-title a:visible`, visible("#btn-next")),
		),
		step("return", "deck", "returned", {
			kind: "back",
			settled: searchResults,
		}),
		step(
			"mine",
			"returned",
			"mine",
			click('body > nav > a[data-param-shelf="mine"]', shelf("mine")),
		),
		step(
			"home",
			"mine",
			"home",
			click(
				'body > nav > a[data-route="cards"]:not([data-param-shelf])',
				shelf(""),
			),
		),
		step(
			"about",
			"gallery",
			"about",
			click(
				'body > nav > a[data-route="about"]',
				visible('.shell-screen:not([hidden]) [data-screen="about"]'),
			),
		),
		step(
			"about-mine",
			"about",
			"mine",
			click('body > nav > a[data-param-shelf="mine"]', shelf("mine")),
		),
	],
};

const front = ".shell-screen:not([hidden]) .card-front[data-front]";
const puma = oracle("attribute", {
	selector: front,
	name: "data-front",
	value: "puma",
	ignoreCase: true,
});
const advanced = oracle("attribute-not", {
	selector: front,
	name: "data-front",
	value: "puma",
	ignoreCase: true,
});
const flipped = oracle("attribute-in", {
	selector: ".flashcard-frame",
	name: "data-flipped",
	values: ["yes", "back", "true"],
});
const playStatus = (value: string) =>
	attribute(".play-container", "data-status", value);
const studyMachine: TestMachine = {
	id: "seeded-study",
	input: { ...desktop, locale: "pt-BR" },
	initial: "empty",
	states: {
		empty: {},
		puma: {
			assertions: [
				puma,
				oracle("attribute", {
					selector: `${front} .card-illustration-img`,
					name: "src",
					startsWith: "/img/insecure/",
				}),
				visible("#btn-next"),
			],
		},
		back: {
			assertions: [
				flipped,
				oracle("text", {
					selector: ".card-back-title",
					value: "puma",
					ignoreCase: true,
				}),
			],
		},
		next: { assertions: [advanced] },
		previous: { assertions: [puma] },
		fullscreen: {
			assertions: [playStatus("fullscreen"), visible(".fullscreen-topbar")],
		},
		playing: { assertions: [playStatus("playing"), puma] },
	},
	transitions: [
		step("load", "empty", "puma", {
			kind: "goto",
			path: "/explore/69618be6-9206-f9c7-59eb-b5e4b072cf3d/puma",
		}),
		step("flip", "puma", "back", click("#card-flip, .card-inner", flipped)),
		step("next", "back", "next", click("#btn-next", advanced)),
		step("previous", "next", "previous", click("#btn-prev", puma)),
		step(
			"fullscreen",
			"previous",
			"fullscreen",
			click("#btn-fullscreen-toggle", playStatus("fullscreen")),
		),
		step(
			"exit",
			"fullscreen",
			"playing",
			click("#btn-fullscreen-exit", playStatus("playing")),
		),
		step("next-front", "puma", "next", click("#btn-next", advanced)),
	],
};

const preview = ".print-sheet-preview";
const printAttribute = (name: string, value: string) =>
	attribute(preview, `data-${name}`, value);
const printed = oracle("print-calls", { value: 1 });
const printMachine: TestMachine = {
	id: "print-layout",
	input: desktop,
	initial: "empty",
	states: {
		empty: {},
		fold: {
			assertions: [
				visible(".sheet-paper-primary .print-card"),
				visible("#btn-print-trigger"),
				oracle("hidden", { selector: "#btn-order-print" }),
				oracle("count", { selector: 'a[href*="prodigi.com"]', value: 0 }),
				printAttribute("paper", "a4"),
				printAttribute("orientation", "portrait"),
				printAttribute("layout", "fold"),
			],
		},
		letter: { assertions: [printAttribute("paper", "letter")] },
		landscape: {
			assertions: [
				printAttribute("orientation", "landscape"),
				printAttribute("paper", "letter"),
			],
		},
		duplex: {
			assertions: [
				printAttribute("layout", "duplex_h"),
				visible(".sheet-paper-duplex-back"),
			],
		},
		observed: { assertions: [oracle("print-calls", { value: 0 })] },
		printed: {
			assertions: [
				printed,
				printAttribute("layout", "duplex_h"),
				printAttribute("orientation", "landscape"),
			],
		},
	},
	transitions: [
		step("load", "empty", "fold", { kind: "goto", path: "/en/print" }),
		step(
			"letter",
			"fold",
			"letter",
			click("#btn-print-paper", printAttribute("paper", "letter")),
		),
		step(
			"landscape",
			"letter",
			"landscape",
			click(
				"#btn-print-orientation",
				printAttribute("orientation", "landscape"),
			),
		),
		step(
			"duplex",
			"landscape",
			"duplex",
			click("#btn-print-grid", printAttribute("layout", "duplex_h")),
		),
		step("observe-print", "duplex", "observed", { kind: "observe-print" }),
		step("print", "observed", "printed", click("#btn-print-trigger", printed)),
	],
};

export const uiMachines: TestMachine[] = [
	libraryMachine,
	studyMachine,
	printMachine,
];
export const uiCases: MachineCase[] = [
	{
		id: "library-gallery-search",
		machine: libraryMachine.id,
		path: ["load", "gallery", "search"],
		covers: ["accept-browse", "ui:gallery-search-intersection"],
	},
	{
		id: "library-history-and-shelves",
		machine: libraryMachine.id,
		path: [
			"load",
			"gallery",
			"search",
			"open-result",
			"return",
			"mine",
			"home",
		],
		covers: [
			"accept-browse",
			"ui:search-survives-history",
			"ui:single-selected-shelf",
		],
	},
	{
		id: "seeded-card-deeplink-and-flip",
		machine: studyMachine.id,
		path: ["load", "flip"],
		covers: [
			"accept-play-flip",
			"ui:seeded-card-deeplink",
			"ui:card-front-and-back",
		],
	},
	{
		id: "seeded-card-navigation-and-fullscreen",
		machine: studyMachine.id,
		path: ["load", "flip", "next", "previous", "fullscreen", "exit"],
		covers: [
			"accept-play-flip",
			"ui:card-next-previous",
			"ui:fullscreen-return",
		],
	},
	{
		id: "print-layout-and-browser-hatch",
		machine: printMachine.id,
		path: ["load", "letter", "landscape", "duplex", "observe-print", "print"],
		covers: [
			"accept-print-layout",
			"ui:print-settings-compose",
			"ui:browser-print-hatch",
		],
	},
].map((test) => ({
	...test,
	selection: "mandatory",
	assertions: [oracle("no-errors")],
}));
