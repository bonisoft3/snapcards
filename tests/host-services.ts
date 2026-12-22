import { until } from "@bonisoft3/omnishell/test/browser-wait.ts";
import type { Page } from "playwright";
import { PDFDocument } from "npm:@pdfme/pdf-lib@6.2.8";
import { prontoReady } from "./acceptance-readiness.ts";
const APP = Deno.args[0] ?? ".";

async function baseUrl(appDir: string): Promise<string> {
	const fromEnv = Deno.env.get("APP_URL");
	if (fromEnv) return fromEnv;
	const baytJson = JSON.parse(await Deno.readTextFile(`${appDir}/.pronto/bayt/project.json`));
	const out = await new Deno.Command("docker", {
		args: ["compose", "port", `${baytJson.name}-caddy`, "8443"],
		cwd: appDir,
		stdout: "piped",
		stderr: "piped",
	}).output();
	const address = new TextDecoder().decode(out.stdout).trim().split("\n")[0];
	const port = address?.split(":").pop();
	if (!out.success || !port) {
		throw Error(
			`Cannot discover app port: ${new TextDecoder().decode(out.stderr)}`,
		);
	}
	return `https://localhost:${port}`;
}

async function waitForPronto(page: Page): Promise<void> {
	try {
		await until(page, () => page.evaluate(prontoReady), { label: "Pronto readiness" });
	} catch (error) {
		const state = await page.evaluate(() => ({
			url: location.href,
			busy: typeof (globalThis as any).__prontoBusy === "function"
				? (globalThis as any).__prontoBusy()
				: null,
			served: document.querySelectorAll("[data-served]").length,
			pending: Array.from(
				document.querySelectorAll("[data-pending='true']"),
				(el) => ({
					tag: el.tagName,
					id: el.id,
					class: el.className,
					live: el.closest("[data-live]")?.getAttribute("data-live"),
					screen: el.closest("[data-screen]")?.getAttribute("data-screen"),
					hiddenScreen: Boolean(el.closest(".shell-screen[hidden]")),
				}),
			).slice(0, 20),
			banner:
				document.querySelector("#app > pre")?.textContent?.slice(0, 1000) ??
					null,
			cards: document.querySelectorAll(".card-set-item").length,
		}));
		throw new Error(`Pronto did not settle: ${JSON.stringify(state)}`, {
			cause: error,
		});
	}
}

// Inside integrate's acceptance container there is no host: the driver reaches
// the stack's services by name, and its browser reaches the two addresses the app
// tells a reader, the origin and the Checkout page, by mapping them onto their
// services, so the same links and the same Origin header work in both places.
const IN_CLUSTER = Deno.env.get("SNAPCARDS_ACCEPTANCE_IN_CLUSTER") === "yes" &&
	(Deno.env.get("APP_URL") ?? "").includes("://caddy:");
const CHECKOUT_PAGE = "localhost:30826";
function clusterOrigin(): string {
	const origin = Deno.env.get("ORIGIN");
	if (!origin) throw new Error("ORIGIN is required in the cluster");
	return origin;
}
const browserArgs = () => {
	if (!IN_CLUSTER) return [];
	const host = new URL(clusterOrigin()).host;
	return [
		`--host-resolver-rules=MAP ${host} caddy:8443,MAP payments.${host} caddy:8443,MAP ${CHECKOUT_PAGE} checkout-simulator:8080,MAP localhost:28443 identity:28443`,
	];
};
// The origin a reader of the print screen is on: its Origin header must match.
const readerOrigin = (appUrl: string) => IN_CLUSTER ? clusterOrigin() : appUrl;

const HOST_SERVICE_PORT: Record<string, string> = {
	"snapcards-mailpit": "MAILPIT_INBOX_PORT",
	"snapcards-checkout-simulator": "CHECKOUT_SIMULATOR_HTTP_PORT",
	"snapcards-prodigi-simulator": "PRODIGI_SIMULATOR_HTTP_PORT",
	"snapcards-cloudprinter-simulator": "CLOUDPRINTER_SIMULATOR_HTTP_PORT",
	"snapcards-ads-simulator": "ADS_SIMULATOR_HTTP_PORT",
};

// Where the driver reaches one of the stack's services: by name inside the
// cluster, on the port compose published from the host.
async function published(service: string, port: number): Promise<string> {
	if (IN_CLUSTER) return `http://${service.replace(/^snapcards-/, "")}:${port}`;
	const hostEnv = HOST_SERVICE_PORT[service];
	if (hostEnv && Deno.env.get(hostEnv)) {
		return `http://127.0.0.1:${Deno.env.get(hostEnv)}`;
	}
	const out = await new Deno.Command("docker", {
		args: ["compose", "port", service, String(port)],
		cwd: APP,
		stdout: "piped",
		stderr: "piped",
	}).output();
	const address = new TextDecoder().decode(out.stdout).trim().split("\n")[0];
	if (!out.success || !address) {
		throw new Error(
			`${service} publishes no port ${port}: ${
				new TextDecoder().decode(out.stderr)
			}`,
		);
	}
	return `http://${address.replace(/^0\.0\.0\.0:/, "127.0.0.1:")}`;
}

type MailSummary = { ID: string; Subject: string };
type ProdigiOrder = {
	id: string;
	status: {
		stage: string;
		issues: { description: string }[];
		details: Record<string, string>;
	};
	shippingMethod: string;
	idempotencyKey: string;
	recipient: { name: string; address: Record<string, string> };
	items: {
		sku: string;
		copies: number;
		assets: { printArea: string; url: string }[];
	}[];
	fetched: { type: string; width: number; height: number }[];
	placements: number;
};
type CloudprinterOrder = {
	reference: string;
	state: number;
	state_code: string;
	addresses: Record<string, string>[];
	items: {
		product: string;
		shipping_level: string;
		files: { type: string; url: string; md5sum: string }[];
		options: { type: string; count: string }[];
		tracking?: string;
	}[];
	fetched: {
		type: string;
		url: string;
		pages: number;
		width: number;
		height: number;
		md5sum: string;
	}[];
	issues: string[];
	placements: number;
};
type SimEvent = {
	id: string;
	type: string;
	held: boolean;
	deliveries: { status: number; error: string | null }[];
};

// The print checkout against the stack's own services: the Checkout simulator
// in Stripe's place and Mailpit in the mail provider's (commerce/README.md#local-mode).
// The browser may not reach Stripe; a request to it fails the case.
async function liveCheckout(
	page: Page,
	base: string,
	api: string,
	orderTraffic?: string[],
) {
	page.on("response", (response) => {
		if (response.url().includes("print_order")) {
			orderTraffic?.push(`${response.request().method()} ${response.status()}`);
		}
	});
	page.on(
		"pageerror",
		(error) => orderTraffic?.push(`page error: ${error.message}`),
	);
	const stripeAsked: string[] = [];
	await page.context().route(
		/^https?:\/\/([^/]*\.)?stripe\.com(:\d+)?\//,
		(route) => {
			stripeAsked.push(route.request().url());
			return route.abort("blockedbyclient");
		},
	);
	// Where the stack's Stripe serves its page, which the browser maps (commerce/provider.ts).
	// On the host the simulator serves its page on its own port, which each run allocates.
	const hostPage = !IN_CLUSTER && Deno.env.get("CHECKOUT_SIMULATOR_HTTP_PORT");
	const simulator = `http://${
		hostPage ? `localhost:${hostPage}` : CHECKOUT_PAGE
	}`;
	const mailpit = await published("snapcards-mailpit", 8025);
	const checkoutControl = await published("snapcards-checkout-simulator", 8080);
	const prodigi = await published("snapcards-prodigi-simulator", 8080);
	const cloudprinter = await published(
		"snapcards-cloudprinter-simulator",
		8080,
	);
	const rowsAt = async (query: string, token: string) => {
		const response = await page.request.get(
			`${api}/crud/print_order?${query}`,
			{ headers: { authorization: `Bearer ${token}` } },
		);
		if (!response.ok()) {
			throw new Error(`Orders ${query}: ${response.status()}`);
		}
		return await response.json() as Record<string, unknown>[];
	};
	const post = (origin: string) => async (path: string) => {
		const response = await fetch(`${origin}${path}`, { method: "POST" });
		if (!response.ok) {
			throw new Error(
				`Simulator ${path}: ${response.status} ${await response.text()}`,
			);
		}
		return response.status === 204 ? null : await response.json();
	};
	const control = post(checkoutControl);
	const frame = page.frameLocator("#print-checkout-payment iframe")
		.frameLocator("#checkout-frame");
	return {
		api,
		frame,
		stripeAsked,
		control,
		prodigiControl: post(prodigi),
		cloudprinterControl: post(cloudprinter),
		async prodigiOrders(order: string): Promise<ProdigiOrder[]> {
			const response = await fetch(
				`${prodigi}/_simulator/orders?merchantReference=${order}`,
			);
			if (!response.ok) {
				throw new Error(`Prodigi simulator: ${response.status}`);
			}
			return await response.json();
		},
		async prodigiEvents(): Promise<
			{ id: string; type: string; status: number }[]
		> {
			return await (await fetch(`${prodigi}/_simulator/events`)).json();
		},
		async cloudprinterOrders(order: string): Promise<CloudprinterOrder[]> {
			const response = await fetch(
				`${cloudprinter}/_simulator/orders?reference=${order}`,
			);
			if (!response.ok) {
				throw new Error(`Cloudprinter simulator: ${response.status}`);
			}
			return await response.json();
		},
		async cloudprinterEvents(): Promise<
			{ id: string; type: string; status: number }[]
		> {
			return await (await fetch(`${cloudprinter}/_simulator/events`)).json();
		},
		// Pays from the open checkout panel; resolves on the embedded simulator frame.
		async pay() {
			const held = await page.evaluate(() =>
				localStorage.getItem("pronto-token")
			);
			if (!held) throw new Error("The reader has no session");
			const token: string = JSON.parse(held).token;
			await page.locator("#btn-checkout-pay").click();
			await frame.locator("main[data-session]").waitFor({
				state: "visible",
				timeout: 60000,
			}).catch(async (error) => {
				throw new Error(
					`Checkout did not open the simulator: ${await page.locator(
						"#print-checkout-status",
					).innerText()}`,
					{ cause: error },
				);
			});
			const session = await frame.locator("main[data-session]").getAttribute(
				"data-session",
			);
			if (!session) throw new Error("The simulator frame names no session");
			const [row] = await rowsAt(`session_id=eq.${session}`, token);
			if (!row) throw new Error("The order was not created");
			return { order: row.id as string, token, session };
		},
		// The order as its receipt reads it: where the machine is, and what it holds.
		async order(
			id: string,
			token: string,
		): Promise<
			{
				status: string;
				paymentStatus: string;
				fulfillmentStatus: string;
				vendorStatus: string | null;
				amount: number;
				delivery: unknown;
			}
		> {
			const [row] = await rowsAt(`id=eq.${id}`, token);
			if (!row) throw new Error(`Order ${id} is not there`);
			const status = row.status as string;
			return {
				status,
				paymentStatus: row.paid_at
					? "paid"
					: row.payment_state === "expired"
					? "expired"
					: "pending",
				fulfillmentStatus:
					["placed", "placed_br", "vendor_checking", "vendor_checking_br"]
							.includes(status)
						? "sent"
						: status === "attention"
						? "failed"
						: "pending",
				vendorStatus: row.vendor_state as string | null,
				amount: row.total as number,
				delivery: row.delivery,
			};
		},
		async events(session: string): Promise<SimEvent[]> {
			return await (await fetch(
				`${checkoutControl}/_simulator/events?session=${session}`,
			)).json();
		},
		async mails(order: string): Promise<MailSummary[]> {
			const response = await fetch(
				`${mailpit}/api/v1/search?query=${
					encodeURIComponent(`subject:${order}`)
				}`,
			);
			if (!response.ok) throw new Error(`Mailpit search: ${response.status}`);
			return (await response.json()).messages;
		},
		async allMails(query: string): Promise<MailSummary[]> {
			const response = await fetch(
				`${mailpit}/api/v1/search?query=${encodeURIComponent(query)}`,
			);
			if (!response.ok) throw new Error(`Mailpit search: ${response.status}`);
			return (await response.json()).messages;
		},
		async mailHeaders(mail: string): Promise<Record<string, string[]>> {
			return await (await fetch(`${mailpit}/api/v1/message/${mail}/headers`))
				.json();
		},
		async mailText(mail: string): Promise<string> {
			return (await (await fetch(`${mailpit}/api/v1/message/${mail}`)).json())
				.Text;
		},
		// The order's print file, stored in the blob plane before the order could be
		// paid: the mail links it through the door and attaches the same bytes. Its
		// page count and page size.
		async mailPdf(
			mail: string,
		): Promise<{ pages: number; size: { width: number; height: number } }> {
			const { Text, Attachments } =
				await (await fetch(`${mailpit}/api/v1/message/${mail}`)).json();
			const link = /^Print file: (\S+)$/m.exec(Text)?.[1];
			if (!link) throw new Error(`The mail links no print file: ${Text}`);
			const file = await fetch(`${api}${new URL(link).pathname}`);
			if (!file.ok) {
				throw new Error(`The print file at ${link}: ${file.status}`);
			}
			const linked = new Uint8Array(await file.arrayBuffer());
			const pdfs = (Attachments as { PartID: string; ContentType: string }[])
				.filter((a) => a.ContentType === "application/pdf");
			if (pdfs.length !== 1) {
				throw new Error(`The mail attaches ${JSON.stringify(Attachments)}`);
			}
			const attached = new Uint8Array(
				await (await fetch(
					`${mailpit}/api/v1/message/${mail}/part/${pdfs[0].PartID}`,
				)).arrayBuffer(),
			);
			if (
				attached.length !== linked.length ||
				attached.some((b, i) => b !== linked[i])
			) throw new Error("The mail attaches other bytes than it links");
			const doc = await PDFDocument.load(linked);
			return { pages: doc.getPageCount(), size: doc.getPage(0).getSize() };
		},
	};
}

export {
	baseUrl,
	browserArgs,
	liveCheckout,
	published,
	readerOrigin,
	waitForPronto,
};
