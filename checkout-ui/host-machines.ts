import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import type {
  MachineAssertion,
  MachineCase,
  MachineTransition,
  TestMachine,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";

const target = "checkout-ui";
const desktop = {
  target,
  viewport: { width: 1280, height: 900 },
  locale: "pt-BR",
};
const phone = {
  target,
  viewport: { width: 390, height: 844 },
  locale: "pt-BR",
};
const oracle = (oracle: string, params: JsonValue = {}): MachineAssertion => ({
  oracle,
  params,
  fuel: 1,
});
const visible = (selector: string) => oracle("visible", { selector });
const attribute = (selector: string, name: string, value: string) =>
  oracle("attribute", { selector, name, value });
const status = (value: string) =>
  attribute("#print-checkout-status", "data-state", value);
const step = (
  id: string,
  from: string,
  to: string,
  operation: JsonValue,
): MachineTransition => ({ id, from, to, operation, fuel: 1 });

const render: TestMachine = {
  id: "checkout-render",
  input: desktop,
  initial: "empty",
  states: {
    empty: {},
    mounted: { assertions: [visible("#btn-order-print")] },
    frozen: { assertions: [oracle("frozen-jpeg", { cards: 17 })] },
    dialog: { assertions: [visible("#print-checkout-panel")] },
    shopMounted: { assertions: [visible("#btn-shop-download")] },
    shopPrinted: { assertions: [oracle("shop-pdf", { cards: 3 })] },
  },
  transitions: [
    step("mount-static", "empty", "mounted", { kind: "checkout.mount-static" }),
    step("freeze-artwork", "mounted", "frozen", { kind: "checkout.freeze-artwork" }),
    step("open-dialog", "frozen", "dialog", { kind: "click", selector: "#btn-order-print" }),
    step("mount-print-shop", "dialog", "shopMounted", { kind: "checkout.mount-print-shop" }),
    step("print-shop-pdf", "shopMounted", "shopPrinted", { kind: "checkout.print-shop-pdf" }),
  ],
};

const checkout: TestMachine = {
  id: "checkout-lifecycle",
  input: desktop,
  initial: "empty",
  states: {
    empty: {},
    mounted: { assertions: [visible("#btn-order-print")] },
    dialog: { assertions: [visible("#print-checkout-panel")] },
    brazil: { assertions: [visible("#delivery-cpf")] },
    recipient: {},
    street: {},
    city: {},
    region: {},
    postal: {},
    invalidCpf: { assertions: [status("address_needed"), oracle("text", { selector: "#print-checkout-status", contains: "CPF" })] },
    quoted: { assertions: [status("quoted"), oracle("quote", {})] },
    phoneFrance: { assertions: [attribute(".delivery-phone-country-btn", "data-phone-country", "FR"), oracle("value", { selector: "#delivery-phone", value: "06 12 34 56 78" }), oracle("phone", { value: "+33 6 12 34 56 78" })] },
    phoneAutofill: { assertions: [attribute(".delivery-phone-country-btn", "data-phone-country", "PT"), oracle("value", { selector: "#delivery-phone", value: "912 345 678" }), oracle("phone", { value: "+351 912 345 678" })] },
    changedDeck: { assertions: [oracle("quote-title", { value: "Space" }), oracle("quote-cards", { value: 2 })] },
    changedStock: { assertions: [oracle("quote-stock", { value: "mohawk" })] },
    opening: { assertions: [visible("#print-checkout-payment iframe")] },
    cancelled: { assertions: [visible("#btn-checkout-new"), oracle("checkout-collection", { value: "Space" })] },
    resumed: { assertions: [visible("#print-checkout-payment iframe"), oracle("session-checks", { value: 1 })] },
    expired: { assertions: [status("expired")] },
    replacement: { assertions: [status("quoted"), oracle("quote-title", { value: "Replacement deck" }), oracle("new-order", {})] },
  },
  transitions: [
    step("mount-live", "empty", "mounted", { kind: "checkout.mount-live", title: "Original deck" }),
    step("open-checkout", "mounted", "dialog", { kind: "click", selector: "#btn-order-print" }),
    step("country-br", "dialog", "brazil", { kind: "select", selector: "#delivery-country", value: "BR" }),
    step("recipient", "brazil", "recipient", { kind: "fill", selector: "#delivery-recipient", value: "Marina" }),
    step("street", "recipient", "street", { kind: "fill", selector: "#delivery-line1", value: "Rua Augusta, 1508" }),
    step("city", "street", "city", { kind: "fill", selector: "#delivery-city", value: "São Paulo" }),
    step("region", "city", "region", { kind: "fill", selector: "#delivery-region", value: "SP" }),
    step("postal", "region", "postal", { kind: "fill", selector: "#delivery-postal", value: "01305-100" }),
    step("invalid-cpf", "postal", "invalidCpf", { kind: "click", selector: "#btn-checkout-pay" }),
    step("valid-cpf-and-quote", "invalidCpf", "quoted", { kind: "checkout.fill-cpf", value: "12345678909" }),
    step("phone-france", "quoted", "phoneFrance", { kind: "checkout.phone-country", value: "FR", phone: "0612345678" }),
    step("phone-autofill", "phoneFrance", "phoneAutofill", { kind: "checkout.phone-autofill", value: "+351 912 345 678" }),
    step("changed-deck", "phoneAutofill", "changedDeck", { kind: "checkout.change-deck" }),
    step("changed-stock", "changedDeck", "changedStock", { kind: "checkout.change-stock" }),
    step("open-payment", "changedStock", "opening", { kind: "checkout.open-payment" }),
    step("cancelled-session", "opening", "cancelled", { kind: "checkout.cancelled-session" }),
    step("resume-session", "cancelled", "resumed", { kind: "checkout.resume-session" }),
    step("expired-session", "resumed", "expired", { kind: "checkout.expired-session" }),
    step("replacement-order", "expired", "replacement", { kind: "checkout.replacement-order" }),
  ],
};

const tracking: TestMachine = {
  id: "checkout-tracking",
  input: phone,
  initial: "empty",
  states: {
    empty: {},
    production: { assertions: [attribute("#print-order-tracking", "data-stage", "production"), oracle("tracking-private", {})] },
    shipped: { assertions: [attribute("#print-order-tracking", "data-stage", "shipped"), oracle("text", { selector: "#print-tracking-code", value: "BR987654321BR" })] },
    delivered: { assertions: [attribute("#print-order-tracking", "data-stage", "delivered")] },
  },
  transitions: [
    step("mount-tracking", "empty", "production", { kind: "checkout.mount-tracking" }),
    step("ship", "production", "shipped", { kind: "checkout.tracking-state", value: "shipped" }),
    step("deliver", "shipped", "delivered", { kind: "checkout.tracking-state", value: "completed" }),
  ],
};

export const checkoutMachines: TestMachine[] = [render, checkout, tracking];

const cases = [
  ["checkout-freezes-representative-artwork", render.id, ["mount-static", "freeze-artwork"], ["checkout:jpeg-artwork"]],
  ["checkout-print-shop-pdf", render.id, ["mount-static", "freeze-artwork", "open-dialog", "mount-print-shop", "print-shop-pdf"], ["checkout:dialog", "checkout:print-shop-pdf"]],
  ["checkout-live-mount", checkout.id, ["mount-live"], ["checkout:live-mount"]],
  ["checkout-open-dialog", checkout.id, ["mount-live", "open-checkout"], ["checkout:open"]],
  ["checkout-brazil-form", checkout.id, ["mount-live", "open-checkout", "country-br"], ["checkout:brazil-form"]],
  ["checkout-recipient", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient"], ["checkout:recipient"]],
  ["checkout-street", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street"], ["checkout:street"]],
  ["checkout-city", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city"], ["checkout:city"]],
  ["checkout-region", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region"], ["checkout:region"]],
  ["checkout-postal", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal"], ["checkout:postal"]],
  ["checkout-invalid-cpf", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf"], ["checkout:cpf-validation"]],
  ["checkout-live-quote", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote"], ["checkout:quote"]],
  ["checkout-quote-binds-order", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote"], ["checkout:quoted-order"]],
  ["checkout-phone-country-format", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france"], ["checkout:phone-country"]],
  ["checkout-phone-autofill-format", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill"], ["checkout:phone-autofill"]],
  ["checkout-changed-deck-requotes", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck"], ["checkout:changed-deck"]],
  ["checkout-changed-stock-requotes", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock"], ["checkout:changed-stock"]],
  ["checkout-opens-payment", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock", "open-payment"], ["checkout:payment-open"]],
  ["checkout-cancelled-session", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock", "open-payment", "cancelled-session"], ["checkout:cancelled-resume"]],
  ["checkout-resumes-session", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock", "open-payment", "cancelled-session", "resume-session"], ["checkout:resume"]],
  ["checkout-expired-session", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock", "open-payment", "cancelled-session", "resume-session", "expired-session"], ["checkout:expired"]],
  ["checkout-replacement-order", checkout.id, ["mount-live", "open-checkout", "country-br", "recipient", "street", "city", "region", "postal", "invalid-cpf", "valid-cpf-and-quote", "phone-france", "phone-autofill", "changed-deck", "changed-stock", "open-payment", "cancelled-session", "resume-session", "expired-session", "replacement-order"], ["checkout:replacement"]],
  ["checkout-tracking-production-private", tracking.id, ["mount-tracking"], ["checkout:tracking-private"]],
  ["checkout-tracking-shipment", tracking.id, ["mount-tracking", "ship"], ["checkout:tracking-shipment"]],
  ["checkout-tracking-delivery", tracking.id, ["mount-tracking", "ship", "deliver"], ["checkout:tracking-delivery"]],
] as const;

export const checkoutCases: MachineCase[] = cases.map(([id, machine, path, covers]) => ({
  id,
  machine,
  path,
  covers,
  selection: "mandatory",
  assertions: [
    oracle("no-errors"),
    ...(id === "checkout-quote-binds-order" ? [oracle("bound-order")] : []),
  ],
}));
