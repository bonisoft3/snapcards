/// <reference lib="dom" />
import assert from "node:assert/strict";
import type {
	Browser,
	BrowserContext,
	Frame,
	Page,
} from "playwright";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
	MachineAssertion,
	MachineTransition,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

const unit = import.meta.dirname!;
const types: Record<string, string> = {
	html: "text/html",
	js: "text/javascript",
	css: "text/css",
};
const home = { latitude: "-23.557000", longitude: "-46.661000" };
const coordinate = /^-?\d{1,3}\.\d{6}$/;

const parent = `<!doctype html><html><body style="margin:0;width:420px">
<div id="slot"></div>
<script>
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts allow-popups allow-popups-to-escape-sandbox");
frame.setAttribute("allow", "geolocation");
frame.setAttribute("src", "/unit/index.html");
frame.style.border = "0";
frame.style.width = "100%";
document.getElementById("slot").append(frame);
window.received = [];
let ready = false;
let latest = {};
addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow || event.source == null || event.origin !== "null") return;
  const message = event.data;
  if (message.type === "pronto:ready") { ready = true; window.received.push({ kind: "ready" }); deliver(); return; }
  if (message.type !== "pronto:event") return;
  if (message.name === "height") {
    window.received.push({ kind: "height", height: message.height });
    if (message.height > 0) frame.style.height = Math.round(message.height) + "px";
    return;
  }
  window.received.push({ kind: "event", name: message.name, detail: message.detail });
});
const deliver = () => { if (ready) frame.contentWindow.postMessage({ type: "pronto:props", props: latest }, "*"); };
window.update = (props) => { latest = props; deliver(); };
</script></body></html>`;

type Received =
	| { kind: "ready" }
	| { kind: "height"; height: number }
	| { kind: "event"; name: string; detail: Record<string, unknown> };
type Point = { latitude: string; longitude: string };

function record(value: unknown, label: string): Record<string, JsonValue> {
	assert.ok(
		value && typeof value === "object" && !Array.isArray(value),
		`${label} must be an object`,
	);
	return value as Record<string, JsonValue>;
}
function text(value: unknown, label: string): string {
	assert.equal(typeof value, "string", `${label} must be a string`);
	return value as string;
}
function boolean(value: unknown, label: string): boolean {
	assert.equal(typeof value, "boolean", `${label} must be a boolean`);
	return value as boolean;
}
function point(value: unknown, label: string): Point {
	const candidate = record(value, label);
	return {
		latitude: text(candidate.latitude, `${label}.latitude`),
		longitude: text(candidate.longitude, `${label}.longitude`),
	};
}
function props(value: unknown): Record<string, string> {
	const candidate = record(value, "props");
	return Object.fromEntries(
		Object.entries(candidate).map((
			[key, child],
		) => [key, text(child, `props.${key}`)]),
	);
}
function samePoint(left: Point, right: Point, tolerance = 0.00001) {
	return Math.abs(Number(left.latitude) - Number(right.latitude)) < tolerance &&
		Math.abs(Number(left.longitude) - Number(right.longitude)) < tolerance;
}

function serve() {
	return Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen() {} },
		async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/") {
				return new Response(parent, {
					headers: { "content-type": "text/html" },
				});
			}
			const match = /^\/unit\/((?:vendor\/)?[\w.-]+)$/.exec(path);
			if (!match) return new Response("not found", { status: 404 });
			try {
				const file = await Deno.readFile(`${unit}/${match[1]}`);
				return new Response(file, {
					headers: {
						"content-type": types[match[1].split(".").pop()!] ??
							"application/octet-stream",
					},
				});
			} catch (error) {
				if (error instanceof Deno.errors.NotFound) {
					return new Response(
						"not found",
						{ status: 404 },
					);
				}
				throw error;
			}
		},
	);
}

export function createMapAdapter(options: { browser: () => Promise<Browser> }) {
	let server: Deno.HttpServer<Deno.NetAddr> | undefined;
	let context: BrowserContext | undefined;
	let page: Page | undefined;
	let frame: Frame | undefined;
	let errors: string[] = [];
	let eventCount = 0;
	let camera = "";
	let pin: Point | undefined;
	let lastPin: Point | undefined;

	const livePage = () => {
		assert.ok(page, "Map adapter is not open");
		return page;
	};
	const liveFrame = () => {
		assert.ok(frame, "Map frame is not open");
		return frame;
	};
	const received = async (): Promise<Received[]> =>
		await livePage().evaluate(() =>
			(globalThis as unknown as { received: Received[] }).received
		);
	const events = async () =>
		(await received()).filter((
			item,
		): item is Extract<Received, { kind: "event" }> => item.kind === "event");
	const update = async (next: Record<string, string>) => {
		await livePage().evaluate(
			(value) =>
				(globalThis as unknown as { update(props: unknown): void }).update(
					value,
				),
			next,
		);
	};
	const mapReady = async () => {
		await liveFrame().waitForFunction(
			"typeof map !== 'undefined' && map.loaded() && map.areTilesLoaded()",
		);
	};
	const markerPoint = async (): Promise<Point> => {
		await mapReady();
		return await liveFrame().evaluate(
			"(() => { const at = marker.getLngLat(); return { latitude: at.lat.toFixed(6), longitude: at.lng.toFixed(6) }; })()",
		);
	};
	const cameraState = async () => {
		await mapReady();
		return await liveFrame().evaluate(
			"JSON.stringify([map.getCenter(), map.getZoom()])",
		) as string;
	};
	const messageBarrier = async () => {
		await livePage().evaluate(() =>
			new Promise<void>((done) =>
				requestAnimationFrame(() => requestAnimationFrame(() => done()))
			)
		);
	};
	const expectNoNewEvent = async () => {
		await messageBarrier();
		assert.equal(
			(await events()).length,
			eventCount,
			"props or map interaction posted an unexpected event",
		);
	};
	const waitForPin = async (source: string) => {
		await livePage().waitForFunction((expected) => {
			const values =
				(globalThis as unknown as { received: Received[] }).received;
			return values.some((item) =>
				item.kind === "event" && item.name === "pin" &&
				item.detail.source === expected
			);
		}, source);
		const found = (await events()).filter((item) =>
			item.name === "pin" && item.detail.source === source
		).at(-1);
		assert.ok(found, `No ${source || "empty"} pin event`);
		return found;
	};
	const assertPinProtocol = async (params: Record<string, JsonValue>) => {
		const source = text(params.source, "pin source");
		const event = await waitForPin(source);
		const detail = event.detail;
		assert.deepEqual(Object.keys(detail).sort(), [
			"latitude",
			"longitude",
			"source",
		]);
		for (const value of Object.values(detail)) {
			assert.equal(typeof value, "string");
		}
		assert.equal(detail.source, source);
		const latitude = detail.latitude as string;
		const longitude = detail.longitude as string;
		if (source) {
			assert.match(latitude, coordinate);
			assert.match(longitude, coordinate);
		}
		if (typeof params.latitude === "string") {
			assert.equal(latitude, params.latitude);
		}
		if (typeof params.longitude === "string") {
			assert.equal(longitude, params.longitude);
		}
		if (params.differentFrom !== undefined) {
			const original = point(params.differentFrom, "differentFrom");
			assert.ok(
				!samePoint({ latitude, longitude }, original),
				"dragging did not move the pin",
			);
		}
		if (source === "map") lastPin = { latitude, longitude };
	};

	return {
		async open(machine: TestMachine) {
			assert.equal(server, undefined, "Previous map history was not closed");
			const input = record(machine.input, "machine input");
			assert.equal(
				input.target,
				"delivery-map",
				"Map adapter received another target",
			);
			const permission = text(input.permission, "machine input.permission");
			assert.ok(
				permission === "granted" || permission === "denied",
				"Unknown geolocation permission",
			);
			server = serve();
			const origin = `http://127.0.0.1:${server.addr.port}`;
			context = await (await options.browser()).newContext({
				viewport: { width: 420, height: 600 },
			});
			context.setDefaultTimeout(30_000);
			if (permission === "granted") {
				await context.grantPermissions(["geolocation"], { origin });
			}
			await context.setGeolocation({
				latitude: Number(home.latitude),
				longitude: Number(home.longitude),
			});
			page = await context.newPage();
			errors = [];
			page.on("console", (message) => {
				if (message.type() === "error") errors.push(message.text());
			});
			page.on("pageerror", (error) => errors.push(error.message));
			await page.goto(origin);
			await page.waitForFunction(() =>
				(globalThis as unknown as { received: Received[] }).received.some((
					item,
				) => item.kind === "ready")
			);
			const iframe = page.locator("iframe");
			await iframe.waitFor();
			const element = await iframe.elementHandle();
			assert.ok(element, "Map frame never attached");
			frame = (await element.contentFrame()) ?? undefined;
			assert.ok(frame, "Map frame never attached");
			eventCount = 0;
			camera = "";
			pin = undefined;
			lastPin = undefined;
		},
		async transition(operation: JsonValue, _transition: MachineTransition) {
			const op = record(operation, "map operation");
			switch (text(op.kind, "map operation.kind")) {
				case "props":
					await update(props(op.props));
					break;
				case "props.echo-last-pin": {
					assert.ok(lastPin, "No map pin to echo");
					await update({ ...props(op.base), ...lastPin });
					break;
				}
				case "events.remember":
					eventCount = (await events()).length;
					break;
				case "locate.click":
					await liveFrame().locator("#locate").click();
					break;
				case "map.remember-camera":
					camera = await cameraState();
					break;
				case "map.remember-pin":
					pin = await markerPoint();
					break;
				case "map.preview-gesture": {
					const box = await livePage().locator("iframe").boundingBox();
					assert.ok(box, "Map frame has no box");
					await livePage().mouse.move(box.x + box.width / 2, box.y + 40);
					await livePage().mouse.wheel(0, 400);
					await livePage().mouse.down();
					await livePage().mouse.move(box.x + box.width / 2 + 80, box.y + 80, {
						steps: 10,
					});
					await livePage().mouse.up();
					await messageBarrier();
					break;
				}
				case "map.adjust":
					await liveFrame().getByRole("button", { name: "Adjust pin" }).click();
					await mapReady();
					break;
				case "map.look-around": {
					const box = await livePage().locator("iframe").boundingBox();
					assert.ok(box, "Map frame has no box");
					const x = box.x + box.width / 4;
					const y = box.y + 60;
					await livePage().mouse.move(x, y);
					await livePage().mouse.wheel(0, 400);
					await livePage().mouse.down();
					await livePage().mouse.move(x + 80, y + 40, { steps: 10 });
					await livePage().mouse.up();
					await mapReady();
					break;
				}
				case "map.drag-pin": {
					const box = await liveFrame().locator(".pin").boundingBox();
					assert.ok(box, "Map pin has no box");
					const x = box.x + box.width / 2;
					const y = box.y + box.height - 6;
					await livePage().mouse.move(x, y);
					await livePage().mouse.down();
					await livePage().mouse.move(x - 60, y - 30, { steps: 10 });
					await livePage().mouse.up();
					break;
				}
				case "map.done":
					await liveFrame().getByRole("button", { name: "Done" }).click();
					await mapReady();
					break;
				default:
					throw Error(`Unknown map operation ${op.kind}`);
			}
		},
		async assert(assertion: MachineAssertion) {
			const params = record(
				assertion.params ?? {},
				`oracle ${assertion.oracle}`,
			);
			switch (assertion.oracle) {
				case "ready":
					assert.ok((await received()).some((item) => item.kind === "ready"));
					break;
				case "height": {
					const minimum = Number(params.minimum);
					const maximum = params.maximum === undefined
						? Infinity
						: Number(params.maximum);
					await livePage().waitForFunction(
						({ minimum, maximum }) =>
							(globalThis as unknown as { received: Received[] }).received.some(
								(item) =>
									item.kind === "height" && item.height >= minimum &&
									item.height <= maximum,
							),
						{ minimum, maximum },
					);
					break;
				}
				case "locate": {
					const pressed = boolean(params.pressed, "locate.pressed");
					const label = text(params.label, "locate.label");
					await liveFrame().waitForFunction(({ pressed, label }) => {
						const button = document.querySelector("#locate");
						return button?.getAttribute("aria-pressed") === String(pressed) &&
							button.getAttribute("aria-label") === label;
					}, { pressed, label });
					break;
				}
				case "map-hidden":
					await liveFrame().locator("#map").waitFor({ state: "hidden" });
					break;
				case "map": {
					const expected = point(params, "map");
					const editing = boolean(params.editing, "map.editing");
					await mapReady();
					await liveFrame().waitForFunction(
						({ editing }) =>
							document.querySelector("#map")?.hasAttribute("data-editing") ===
								editing,
						{ editing },
					);
					assert.ok(
						samePoint(await markerPoint(), expected),
						"Map marker did not follow props",
					);
					if (!editing) {
						const centered = await liveFrame().evaluate(
							"(() => { const center = map.getCenter(), at = marker.getLngLat(); return Math.abs(center.lat - at.lat) < 0.00001 && Math.abs(center.lng - at.lng) < 0.00001; })()",
						);
						assert.ok(centered, "Preview did not frame the pin");
					}
					break;
				}
				case "no-new-event":
					await expectNoNewEvent();
					break;
				case "pin-protocol":
					await assertPinProtocol(params);
					break;
				case "pin-last-event":
					assert.ok(lastPin, "No map pin event was retained");
					assert.ok(
						samePoint(await markerPoint(), lastPin),
						"Map marker did not retain the posted pin",
					);
					break;
				case "camera-unchanged":
					assert.equal(
						await cameraState(),
						camera,
						"Preview gesture moved the camera",
					);
					break;
				case "camera-changed":
					assert.notEqual(
						await cameraState(),
						camera,
						"Adjustment gesture did not move the camera",
					);
					break;
				case "pin-unchanged":
					assert.ok(pin, "No pin was remembered");
					assert.ok(
						samePoint(await markerPoint(), pin),
						"Looking around moved the pin",
					);
					break;
				case "no-errors":
					assert.deepEqual(errors, []);
					break;
				default:
					throw Error(`Unknown map oracle ${assertion.oracle}`);
			}
		},
		async close() {
			const resources = [context?.close(), server?.shutdown()].filter((
				value,
			): value is Promise<void> => value !== undefined);
			const results = await Promise.allSettled(resources);
			context = undefined;
			server = undefined;
			page = undefined;
			frame = undefined;
			const failures = results.filter((result) => result.status === "rejected")
				.map((result) => (result as PromiseRejectedResult).reason);
			if (failures.length) {
				throw new AggregateError(failures, "Map adapter cleanup failed");
			}
		},
	};
}
