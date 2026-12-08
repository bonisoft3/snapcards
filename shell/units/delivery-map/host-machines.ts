import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
	MachineAssertion,
	MachineCase,
	MachineTransition,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

const labels = {
	locate: "Use my location",
	locating: "Finding you…",
	denied: "Location is off for this site. Type the address instead.",
	unavailable: "We could not find your location. Type the address instead.",
	hint: "The pin is only a hint for the courier.",
	adjust: "Adjust pin",
	done: "Done",
};
const home = { latitude: "-23.557000", longitude: "-46.661000" };
const rio = { latitude: "-22.906800", longitude: "-43.172900" };
const mapProps = { mode: "map", ...home, ...labels };
const locateProps = {
	mode: "locate",
	latitude: "",
	longitude: "",
	near: "",
	...labels,
};

const oracle = (oracle: string, params: JsonValue = {}): MachineAssertion => ({
	oracle,
	params,
	fuel: 1,
});
const step = (
	id: string,
	from: string,
	to: string,
	operation: JsonValue,
): MachineTransition => ({ id, from, to, operation, fuel: 1 });
const props = (value: Record<string, string>) => ({
	kind: "props",
	props: value,
});
const locate = (pressed: boolean, label = labels.locate) =>
	oracle("locate", { pressed, label });
const map = (editing: boolean, at: Record<string, string>) =>
	oracle("map", { editing, ...at });

const grantedLocation: TestMachine = {
	id: "delivery-map-location-granted",
	input: { target: "delivery-map", permission: "granted" },
	initial: "empty",
	states: {
		empty: { assertions: [oracle("ready")] },
		offered: { assertions: [locate(false), oracle("height", { minimum: 1 })] },
		watching: {},
		located: {
			assertions: [oracle("pin-protocol", { source: "gps", ...home })],
		},
		echoed: { assertions: [locate(true), oracle("no-new-event")] },
		cleared: {
			assertions: [oracle("pin-protocol", {
				source: "",
				latitude: "",
				longitude: "",
			})],
		},
	},
	transitions: [
		step("offer", "empty", "offered", props(locateProps)),
		step("remember-before-locate", "offered", "watching", {
			kind: "events.remember",
		}),
		step("locate", "watching", "located", { kind: "locate.click" }),
		step("remember-gps", "located", "watching", { kind: "events.remember" }),
		step(
			"echo-gps",
			"watching",
			"echoed",
			props({ ...locateProps, near: `${home.latitude},${home.longitude}` }),
		),
		step("turn-off", "echoed", "cleared", { kind: "locate.click" }),
	],
};

const deniedLocation: TestMachine = {
	id: "delivery-map-location-denied",
	input: { target: "delivery-map", permission: "denied" },
	initial: "empty",
	states: {
		empty: { assertions: [oracle("ready")] },
		offered: { assertions: [locate(false)] },
		watching: {},
		refused: {
			assertions: [locate(false, labels.denied), oracle("no-new-event")],
		},
	},
	transitions: [
		step("offer", "empty", "offered", props(locateProps)),
		step("remember", "offered", "watching", { kind: "events.remember" }),
		step("locate", "watching", "refused", { kind: "locate.click" }),
	],
};

const adjustment: TestMachine = {
	id: "delivery-map-adjustment",
	input: { target: "delivery-map", permission: "granted" },
	initial: "empty",
	states: {
		empty: { assertions: [oracle("ready")] },
		blank: { assertions: [oracle("map-hidden")] },
		preview: {
			assertions: [
				map(false, home),
				oracle("height", { minimum: 130, maximum: 200 }),
			],
		},
		previewMeasured: {},
		previewPinned: {},
		previewStill: {
			assertions: [
				map(false, home),
				oracle("camera-unchanged"),
				oracle("pin-unchanged"),
				oracle("no-new-event"),
			],
		},
		adjusting: { assertions: [map(true, home), oracle("no-new-event")] },
		adjustmentPinned: {},
		looking: {
			assertions: [
				map(true, home),
				oracle("camera-changed"),
				oracle("pin-unchanged"),
				oracle("no-new-event"),
			],
		},
		dropWatching: {},
		dropped: {
			assertions: [
				oracle("pin-protocol", { source: "map", differentFrom: home }),
			],
		},
		echoWatching: {},
		stale: { assertions: [oracle("pin-last-event"), oracle("no-new-event")] },
		echoed: { assertions: [oracle("pin-last-event"), oracle("no-new-event")] },
		moved: { assertions: [map(true, rio), oracle("no-new-event")] },
		done: { assertions: [map(false, rio), oracle("no-new-event")] },
	},
	transitions: [
		step(
			"empty-map",
			"empty",
			"blank",
			props({ mode: "map", latitude: "", longitude: "", ...labels }),
		),
		step("show-preview", "blank", "preview", props(mapProps)),
		step("remember-preview-camera", "preview", "previewMeasured", {
			kind: "map.remember-camera",
		}),
		step("remember-preview-pin", "previewMeasured", "previewPinned", {
			kind: "map.remember-pin",
		}),
		step("preview-gesture", "previewPinned", "previewStill", {
			kind: "map.preview-gesture",
		}),
		step("adjust", "previewStill", "adjusting", { kind: "map.adjust" }),
		step("remember-adjustment-pin", "adjusting", "adjustmentPinned", {
			kind: "map.remember-pin",
		}),
		step("look-around", "adjustmentPinned", "looking", {
			kind: "map.look-around",
		}),
		step("remember-before-drop", "looking", "dropWatching", {
			kind: "events.remember",
		}),
		step("drop-pin", "dropWatching", "dropped", { kind: "map.drag-pin" }),
		step("remember-drop", "dropped", "echoWatching", {
			kind: "events.remember",
		}),
		step("redeliver-stale", "echoWatching", "stale", props(mapProps)),
		step("echo-drop", "stale", "echoed", {
			kind: "props.echo-last-pin",
			base: mapProps,
		}),
		step("move-place", "echoed", "moved", props({ ...mapProps, ...rio })),
		step("done", "moved", "done", { kind: "map.done" }),
	],
};

export const mapMachines = [grantedLocation, deniedLocation, adjustment];
export const mapCases: MachineCase[] = [
	{
		id: "delivery-map-location-granted",
		machine: grantedLocation.id,
		path: [
			"offer",
			"remember-before-locate",
			"locate",
			"remember-gps",
			"echo-gps",
			"turn-off",
		],
		selection: "mandatory",
		covers: ["delivery-map:location-granted"],
		assertions: [oracle("no-errors")],
	},
	{
		id: "delivery-map-location-denied",
		machine: deniedLocation.id,
		path: ["offer", "remember", "locate"],
		selection: "mandatory",
		covers: ["delivery-map:location-denied"],
		assertions: [oracle("no-errors")],
	},
	{
		id: "delivery-map-preview-and-adjustment",
		machine: adjustment.id,
		path: [
			"empty-map",
			"show-preview",
			"remember-preview-camera",
			"remember-preview-pin",
			"preview-gesture",
			"adjust",
			"remember-adjustment-pin",
			"look-around",
			"remember-before-drop",
			"drop-pin",
			"remember-drop",
			"redeliver-stale",
			"echo-drop",
			"move-place",
			"done",
		],
		selection: "mandatory",
		covers: ["delivery-map:preview-and-adjustment"],
		assertions: [oracle("no-errors")],
	},
];
