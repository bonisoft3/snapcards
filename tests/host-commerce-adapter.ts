import type { ClockWait } from "./host-clock.ts";
import assert from "node:assert/strict";
import type { FrameLocator, Page } from "playwright";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";

type Mail = { ID: string; Subject: string };
type VendorOrder = {
	id: string;
	placements: number;
	status: {
		issues: { description: string }[];
		details: Record<string, string>;
	};
	recipient: { name: string; address: Record<string, string> };
	items: {
		sku: string;
		copies: number;
		assets: { printArea: string; url: string }[];
	}[];
	fetched: { type: string; width: number; height: number }[];
};
export type CommerceSession = {
	frame: FrameLocator;
	stripeAsked: string[];
	control(path: string): Promise<unknown>;
	prodigiControl(path: string): Promise<unknown>;
	pay(): Promise<{ order: string; token: string; session: string }>;
	order(id: string, token: string): Promise<{
		paymentStatus: string;
		fulfillmentStatus: string;
		vendorStatus: string | null;
		amount: number;
	}>;
	prodigiOrders(order: string): Promise<VendorOrder[]>;
	mails(order: string): Promise<Mail[]>;
	mailText(id: string): Promise<string>;
};
export type CommerceCheckout = (
	page: Page,
	base: string,
	api: string,
) => Promise<CommerceSession>;

// Poll only positive durable outcomes. This deadline guards a stalled service;
// it neither selects histories nor proves the absence of a later side effect.
async function settled(probe: () => Promise<boolean>, label: string) {
	const deadline = performance.now() + 60_000;
	while (!await probe()) {
		if (performance.now() >= deadline) {
			throw Error(`Commerce did not settle: ${label}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}
export function createCommerceAdapter(options: {
	page(): Page;
	base: string;
	api: string;
	checkout: CommerceCheckout;
	memory: Map<string, string | null>;
}) {
	let live: CommerceSession | undefined;
	let payment: Awaited<ReturnType<CommerceSession["pay"]>> | undefined;
	let held = false;
	let cards = 0;
	let title = "";
	let quote = 0;
	const session = () => {
		assert.ok(live, "Commerce adapter has not been initialized");
		return live;
	};
	const order = () => {
		assert.ok(payment, "Commerce payment has not been created");
		return payment;
	};
	return {
		async transition(op: Record<string, JsonValue>): Promise<boolean> {
			const page = options.page();
			switch (op.kind) {
				case "commerce.init":
					live = await options.checkout(page, options.base, options.api);
					break;
				case "commerce.capture-quote":
					cards = await page.locator(".sheet-paper-primary .print-card")
						.count();
					title = (await page.locator(".active-deck-name").innerText()).trim();
					quote = Number(
						(await page.locator('[data-quote="total"]').innerText()).replace(
							/\D/g,
							"",
						),
					);
					assert.ok(cards > 0 && title && quote > 0, "Missing deck or quote");
					break;
				case "commerce.start-payment":
					payment = await session().pay();
					options.memory.set("commerce.order", payment.order);
					break;
				case "commerce.hold-webhooks":
					await session().control("/_simulator/webhooks/hold");
					held = true;
					break;
				case "commerce.pay":
					await session().frame.locator('input[name="email"]').fill(
						"machine-buyer@example.test",
					);
					await session().frame.locator('button[value="pay"]').click();
					break;
				case "commerce.release-webhooks":
					await session().control("/_simulator/webhooks/release");
					held = false;
					break;
				case "commerce.await-fulfillment":
					await settled(async () => {
						const current = await session().order(order().order, order().token);
						return current.paymentStatus === "paid" &&
							current.fulfillmentStatus === "sent";
					}, "paid and placed");
					break;
				case "commerce.await-provider":
					await settled(async () => {
						const [current] = await session().prodigiOrders(order().order);
						return !!current &&
							["Complete", "Error"].includes(
								current.status.details.downloadAssets,
							);
					}, "provider asset validation");
					break;
				case "commerce.await-receipt":
					await settled(
						async () => (await session().mails(order().order)).length > 0,
						"operator receipt",
					);
					break;
				case "commerce.ship": {
					const [placed] = await session().prodigiOrders(order().order);
					assert.ok(placed, "No vendor order to ship");
					await session().prodigiControl(
						`/_simulator/orders/${placed.id}/shipped`,
					);
					break;
				}
				case "commerce.await-shipment":
					await settled(
						async () =>
							(await session().order(order().order, order().token))
								.vendorStatus === "shipped",
						"verified shipment",
					);
					break;
				default:
					return false;
			}
			return true;
		},
		async assert(
			oracle: string,
			_params: Record<string, JsonValue>,
		): Promise<boolean> {
			switch (oracle) {
				case "commerce.pending":
					assert.equal(
						(await session().order(order().order, order().token)).paymentStatus,
						"pending",
					);
					assert.equal((await session().mails(order().order)).length, 0);
					break;
				case "commerce.fulfilled": {
					const current = await session().order(order().order, order().token);
					assert.equal(current.paymentStatus, "paid");
					assert.equal(current.fulfillmentStatus, "sent");
					assert.equal(
						current.amount,
						quote,
						"Payment must freeze the displayed quote",
					);
					break;
				}
				case "commerce.provider": {
					const orders = await session().prodigiOrders(order().order);
					assert.equal(orders.length, 1);
					const placed = orders[0];
					assert.equal(placed.placements, 1);
					assert.deepEqual(placed.status.issues, []);
					assert.equal(placed.items.length, cards);
					assert.ok(
						placed.items.every((item) =>
							item.sku === "GLOBAL-POST-GLOS-6X4" && item.copies === 1 &&
							item.assets.length === 1 && item.assets[0].printArea === "default"
						),
					);
					assert.equal(placed.fetched.length, cards);
					assert.ok(
						placed.fetched.every((file) =>
							file.type === "jpeg" && file.width === 3708 &&
							file.height === 1263
						),
					);
					assert.equal(placed.recipient.name, "Alex Rivera");
					break;
				}
				case "commerce.receipt": {
					const mails = await session().mails(order().order);
					assert.equal(mails.length, 1);
					assert.equal(
						mails[0].Subject,
						`[TEST] Snapcards order ${order().order}`,
					);
					assert.ok(
						(await session().mailText(mails[0].ID)).includes(`Deck: ${title}`),
					);
					assert.deepEqual(session().stripeAsked, []);
					break;
				}
				case "commerce.shipped":
					assert.equal(
						(await session().order(order().order, order().token)).vendorStatus,
						"shipped",
					);
					break;
				case "commerce.public-redaction": {
					const panel = await options.page().locator("#print-checkout-panel")
						.innerText();
					assert.ok(
						!panel.includes("1600 Pennsylvania") &&
							!panel.includes("Alex Rivera") &&
							!panel.includes("machine-buyer@example.test"),
						"Public tracking must not expose buyer data",
					);
					break;
				}
				default:
					return false;
			}
			return true;
		},
		async close() {
			if (held) {
				await session().control("/_simulator/webhooks/release");
				held = false;
			}
		},
	};
}

// Browser time cannot complete a native provider; observe its input first.
export async function checkoutPollReady(
	page: Page,
	wait: ClockWait,
): Promise<boolean> {
	if (!["checkout-settle", "checkout-tracking"].includes(wait.label.kind)) {
		return true;
	}
	return await page.evaluate(async ({ label }) => {
		const saved = localStorage.getItem("pronto-token");
		if (!saved) throw Error("Manual checkout observation has no session");
		if (typeof label.order !== "string") {
			throw Error("Manual checkout observation has no order id");
		}
		const response = await fetch(
			`/crud/print_order?id=eq.${
				encodeURIComponent(label.order)
			}&select=status,vendor_state`,
			{
				headers: { authorization: `Bearer ${JSON.parse(saved).token}` },
				signal: AbortSignal.timeout(30_000),
			},
		);
		if (!response.ok) {
			throw Error(`Manual checkout observation: ${response.status}`);
		}
		const [row] = await response.json();
		if (!row) throw Error("Manual checkout observation found no order");
		return row.status !== label.status ||
			(label.kind === "checkout-tracking" &&
				(row.vendor_state ?? null) !== label.vendorState);
	}, wait);
}
