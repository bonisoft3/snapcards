import type {
	MachineAssertion,
	MachineCase,
	TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import {
	attribute,
	hidden,
	oracle,
	sequentialMachine,
	visible,
} from "./host-machine-authoring.ts";

const status = (value: string) =>
	attribute("#print-checkout-status", "data-state", value);
const deck = "09440a66-ff6f-494a-39c9-60e67740a0a3";
const { machine, cases, step, checkpoint } = sequentialMachine({
	id: "commerce",
	input: { viewport: { width: 1280, height: 900 }, locale: "pt-BR" },
});
const click = (
	id: string,
	selector: string,
	settled?: MachineAssertion,
	assertions: MachineAssertion[] = [],
) =>
	step(
		id,
		{ kind: "click", selector, ...(settled ? { settled } : {}) },
		settled ? [settled, ...assertions] : assertions,
	);
const fill = (field: string, value: string, prefix = "") =>
	step(`${prefix}${field}`, {
		kind: "fill",
		selector: `#delivery-${field}`,
		value,
	});

step("initialize-providers", { kind: "commerce.init" });
step("open-print", { kind: "goto", path: "/print" }, [
	attribute(".print-container", "data-vendor", "print_at_home"),
]);
click(
	"choose-deck",
	`.deck-picker-card[data-id="${deck}"]`,
	attribute(".print-container", "data-set-id", deck),
);
click(
	"print-shop",
	"#btn-print-vendor",
	attribute(".print-container", "data-vendor", "print_shop"),
);
step("shop-options", { kind: "wait", settled: visible("#btn-shop-download") }, [
	hidden("#btn-order-print"),
	hidden("#btn-print-trigger"),
	attribute(".print-container", "data-orientation", "portrait"),
]);
step("shop-card-count", {
	kind: "remember",
	source: "count",
	selector: ".sheet-paper-primary .print-card",
	memory: "shop.cards",
});
step("shop-observe-print", { kind: "observe-print" });
step("shop-download", {
	kind: "click",
	selector: "#btn-shop-download",
	settled: oracle("print-calls", { value: 1 }),
}, [
	oracle("print-pdf", {
		countMemory: "shop.cards",
		pagesPerCard: 2,
		widthMm: 111,
		heightMm: 154,
	}),
	oracle("hidden", { selector: "#print-checkout-panel" }),
]);
step("shop-close-print", {
	kind: "after-print",
	settled: visible('#print-shop-status[data-state="ready"]'),
});
checkpoint("commerce-free-print-shop", ["accept-print-shop"]);
click(
	"prodigi",
	"#btn-print-vendor",
	attribute(".print-container", "data-vendor", "prodigi"),
);
click("checkout", "#btn-order-print", visible("#print-checkout-panel"));
step("brazil", {
	kind: "select",
	selector: "#delivery-country",
	value: "BR",
	settled: attribute(".checkout-delivery", "data-country", "BR"),
}, [visible("#delivery-cpf")]);
fill("recipient", "Alex Rivera");
fill("line1", "Rua Augusta, 1508");
fill("city", "São Paulo");
fill("region", "SP");
fill("postal", "01305-100");
fill("cpf", "11111111111");
click(
	"invalid-cpf",
	"#btn-checkout-pay",
	status("address_needed"),
	[oracle("text", { selector: "#print-checkout-status", contains: "CPF" })],
);
checkpoint("commerce-br-invalid-cpf", [
	"accept-print-checkout",
	"accept-print-delivery",
]);
step("united-states", {
	kind: "select",
	selector: "#delivery-country",
	value: "US",
	settled: attribute(".checkout-delivery", "data-country", "US"),
}, [hidden("#delivery-cpf")]);
fill("line1", "1600 Pennsylvania Ave NW", "us-");
fill("line2", "Suite 100", "us-");
fill("city", "Washington", "us-");
fill("region", "DC", "us-");
step("us-postal", {
	kind: "fill",
	selector: "#delivery-postal",
	value: "20500",
	clock: { kinds: ["checkout-quote", "checkout-settle"], maxAdvances: 4 },
	settled: status("quoted"),
}, [status("quoted")]);
step("capture-quote", { kind: "commerce.capture-quote" });
checkpoint("commerce-us-quote", ["accept-print-delivery"]);
step(
	"payment-session",
	{
		kind: "commerce.start-payment",
		clock: { kinds: ["checkout-settle"], maxAdvances: 4 },
	},
	[],
	3,
);
step("hold-webhooks", { kind: "commerce.hold-webhooks" });
step("pay", { kind: "commerce.pay", settled: status("pending") }, [
	status("pending"),
	oracle("commerce.pending"),
], 2);
checkpoint("commerce-webhook-authority", ["accept-print-checkout"]);
step("release-webhooks", { kind: "commerce.release-webhooks" });
step("fulfillment", {
	kind: "commerce.await-fulfillment",
	clock: { kinds: ["checkout-tracking"], maxAdvances: 16 },
}, [
	oracle("commerce.fulfilled"),
], 3);
step("provider-files", { kind: "commerce.await-provider" }, [
	oracle("commerce.provider"),
], 2);
step("operator-receipt", { kind: "commerce.await-receipt" }, [
	oracle("commerce.receipt"),
], 2);
checkpoint("commerce-paid-us-fulfillment", [
	"accept-print-checkout",
	"accept-print-delivery",
	"accept-print-vendor",
]);
step("ship", { kind: "commerce.ship" });
step("shipment", {
	kind: "commerce.await-shipment",
	clock: { kinds: ["checkout-tracking"], maxAdvances: 4 },
}, [
	oracle("commerce.shipped"),
]);
step("guest", { kind: "actor", name: "tracking-guest" });
step("public-tracking", {
	kind: "goto",
	path: "/print?order=${commerce.order}",
	settled: visible('#print-order-tracking[data-stage="shipped"]'),
}, [
	visible('#print-order-tracking[data-stage="shipped"]'),
	oracle("commerce.public-redaction"),
]);
checkpoint("commerce-public-tracking", ["accept-print-delivery"]);

export const commerceMachines: TestMachine[] = [machine];
export const commerceCases: MachineCase[] = cases;
