import { suite } from "./battery.ts";
const testCase = suite({ id: "delivery_handlers", host: "reducer", origin: "authored" });

// The assertions below state a leaf's world and its event side by side; the
// leaf itself takes them as XState's one argument.
// deno-lint-ignore no-explicit-any
const positional = (leaf: any) => (state: any, event?: any, ...rest: any[]) => leaf({ context: state, event }, ...rest);
// delivery_pin and delivery_accept remain here until delivery_draft.step moves
// onto chart arrows (delivery_found, delivery_offers, delivery_submitted, and
// delivery_address_q live in program.cue handler contracts).
const assertEquals = (actual: unknown, expected: unknown, what = "") => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
};

type Row = Record<string, string>;
type Update = { op: string; entity?: string; id: string; row?: Row };
type Handler = (state: { rows: Record<string, Row[]> }, event: Record<string, unknown>) => { updates: Update[] };
const load = async (name: string): Promise<Handler> =>
  positional((0, eval)(await Deno.readTextFile(new URL(`../shell/handlers/${name}.js`, import.meta.url))));
const pin = await load("delivery_pin");
const accept = await load("delivery_accept");

const draft = (over: Row = {}): Row => ({
  id: "draft", step: "search", text: "rua augusta 150", search_q: "rua augusta 150", address_q: "", pin_latitude: "", pin_longitude: "", pin_source: "", pin_q: "", near: "",
  recipient: "Marina", line1: "", line2: "Apto 72", city: "", region: "", postal_code: "", country: "",
  instructions: "Portaria", ...over,
});
const place = (over: Row = {}): Row => ({
  label: "Rua Augusta, 1508 - Consolação, São Paulo - SP, 01305-000", line1: "Rua Augusta, 1508", city: "São Paulo",
  region: "SP", postal_code: "01305-000", country: "BR", latitude: "-23.556100", longitude: "-46.659200", district: "Consolação", ...over,
});
const FIELDS = ["label", "line1", "city", "region", "postal_code", "country", "latitude", "longitude", "district"];
const answer = (kind: string, q: string, places: Row[]) => ({
  id: "a", kind, q, lang: "pt",
  ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`p${i}`, places[i] ? FIELDS.map((f) => places[i][f]).join("\t") : ""])),
});

// Regression: "Use my location" as the first act patched a draft no keystroke
// had written yet, and the store refused it.
testCase("the reader's position starts the draft when it is their first act", () => {
  const { updates } = pin({ rows: { delivery_draft: [] } }, { type: "pin", detail: { latitude: "-23.1", longitude: "-46.2", source: "gps" } });
  assertEquals([updates[0].op, updates[0].row!.pin_q, updates[0].row!.text], ["put", "-23.1,-46.2", ""]);
});

testCase("a pin from the map or the reader's position moves the pin alone", () => {
  const { updates } = pin({ rows: { delivery_draft: [draft()] } }, { type: "pin", detail: { latitude: "-23.1", longitude: "-46.2", source: "gps" } });
  assertEquals(updates[0].row, { pin_latitude: "-23.1", pin_longitude: "-46.2", pin_source: "gps", pin_q: "-23.1,-46.2", step: "details", near: "-23.1,-46.2", text: "" });
});

testCase("a search suggestion places the pin, fills the postal fields, and completes the search box minimally", () => {
  const { updates } = accept({ rows: { delivery_draft: [draft()], place_suggestion: [{ id: "s0", ...place() }] } }, { type: "click", id: "s0" });
  const row = updates[0].row!;
  assertEquals(row.line1, "Rua Augusta, 1508");
  assertEquals(row.text, "Rua Augusta, 1508");
  assertEquals(row.pin_source, "search");
  for (const own of ["recipient", "line2", "instructions"]) assertEquals(own in row, false, own);
  assertEquals(updates[1], { op: "put", entity: "delivery_choice", id: "a0", row: { source: "search", label: place().label } });
  // Regression: the list was deleted, so the search button on the same words,
  // whose question is unchanged and asks nobody, showed nothing.
  assertEquals(updates.slice(2), []);
});

testCase("accepting a suggestion disambiguates the search box against sibling suggestions and covers a typed house number", () => {
  const s0 = { id: "s0", ...place({ line1: "Rua Augusta", district: "Consolação", city: "São Paulo" }) };
  const s1 = { id: "s1", ...place({ line1: "Rua Augusta", district: "Cerqueira César", city: "São Paulo" }) };
  const disambiguated = accept(
    { rows: { delivery_draft: [draft({ text: "rua augusta" })], place_suggestion: [s0, s1] } },
    { type: "click", id: "s0" },
  ).updates[0].row!;
  assertEquals(disambiguated.text, "Rua Augusta, Consolação");

  const withTypedNum = accept(
    { rows: { delivery_draft: [draft({ text: "rua augusta 1508" })], place_suggestion: [s0, s1] } },
    { type: "click", id: "s0" },
  ).updates[0].row!;
  assertEquals(withTypedNum.line1, "Rua Augusta, 1508");
  assertEquals(withTypedNum.text, "Rua Augusta, 1508");
});

testCase("pin repeats reverse memo hit and stops gps search on typed input", () => {
  const street = answer("reverse", "-23.1,-46.2", [place({ line1: "Rua Vergueiro, 3000", city: "São Paulo" })]);
  const again = pin({ rows: { delivery_draft: [draft({ text: "" })], place_answer: [street] } }, { type: "pin", detail: { latitude: "-23.1", longitude: "-46.2", source: "gps" } });
  assertEquals([again.updates[0].row!.text, again.updates[0].row!.search_q], ["Rua Vergueiro, 3000, São Paulo", "Rua Vergueiro, 3000, São Paulo\t-23.1,-46.2"]);
  const typed = pin({ rows: { delivery_draft: [draft({ text: "av paulista 10" })], place_answer: [street] } }, { type: "pin", detail: { latitude: "-23.1", longitude: "-46.2", source: "gps" } });
  assertEquals([typed.updates[0].row!.text, typed.updates[0].row!.near], ["Rua Vergueiro, 3000, São Paulo", "-23.1,-46.2"]);
});

// Regression: the toggle read the pin's source, so picking a suggestion
// turned the reader's position off and pressing it again turned it back on.
testCase("the reader's position stays on, wherever the pin goes, until they turn it off", () => {
  const on = pin({ rows: { delivery_draft: [draft()] } }, { type: "pin", detail: { latitude: "-23.1", longitude: "-46.2", source: "gps" } });
  assertEquals(on.updates[0].row!.near, "-23.1,-46.2");
  const picked = accept({ rows: { delivery_draft: [draft({ near: "-23.1,-46.2" })], place_suggestion: [{ id: "s0", ...place() }] } }, { type: "click", id: "s0" });
  assertEquals("near" in picked.updates[0].row!, false);
  const dropped = pin({ rows: { delivery_draft: [draft({ near: "-23.1,-46.2" })] } }, { type: "pin", detail: { latitude: "-23.3", longitude: "-46.4", source: "map" } });
  assertEquals("near" in dropped.updates[0].row!, false);
});

testCase("turning the position off forgets it, takes away a pin that was it, and leaves every word", () => {
  const off = { type: "pin", detail: { latitude: "", longitude: "", source: "" } };
  const atHome = pin({ rows: { delivery_draft: [draft({ near: "-23.1,-46.2", pin_source: "gps", pin_q: "-23.1,-46.2" })] } }, off);
  assertEquals(atHome.updates, [{ op: "patch", entity: "delivery_draft", id: "draft", row: { near: "", pin_latitude: "", pin_longitude: "", pin_source: "", pin_q: "" } }]);
  const uneditedGps = pin({
    rows: {
      delivery_draft: [draft({
        near: "-23.1,-46.2",
        pin_source: "gps",
        pin_q: "-23.1,-46.2",
        text: "Rua Vergueiro, 3000, São Paulo",
        search_q: "Rua Vergueiro, 3000, São Paulo\t-23.1,-46.2",
      })],
    },
  }, off);
  assertEquals(uneditedGps.updates, [{
    op: "patch",
    entity: "delivery_draft",
    id: "draft",
    row: { near: "", pin_latitude: "", pin_longitude: "", pin_source: "", pin_q: "", text: "", search_q: "", step: "details" },
  }]);
  const elsewhere = pin({ rows: { delivery_draft: [draft({ near: "-23.1,-46.2", pin_source: "search", pin_q: "-23.5,-46.6" })] } }, off);
  assertEquals(elsewhere.updates, [{ op: "patch", entity: "delivery_draft", id: "draft", row: { near: "" } }]);
});

testCase("the pin's offer fills the fields and leaves the pin; the fields' offer moves the pin and leaves the fields", () => {
  const rows = { delivery_draft: [draft()], place_suggestion: [{ id: "pin", ...place() }, { id: "address", ...place() }] };
  const fromPin = accept({ rows }, { type: "click", id: "pin" }).updates;
  assertEquals("pin_latitude" in fromPin[0].row!, false);
  assertEquals(fromPin[1].row!.source, "pin");
  const toAddress = accept({ rows }, { type: "click", id: "address" }).updates[0].row!;
  assertEquals("line1" in toAddress, false);
  assertEquals(toAddress.pin_q, "-23.556100,-46.659200");
});

testCase("applied offers are kept to the eight the order carries, oldest dropped", () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, source: "search", label: `old ${i}` }));
  const { updates } = accept({ rows: { delivery_draft: [draft()], delivery_choice: many.reverse(), place_suggestion: [{ id: "s0", ...place() }] } }, { type: "click", id: "s0" });
  const kept = updates.filter((u) => u.entity === "delivery_choice");
  assertEquals(kept.map((u) => u.id), ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7"]);
  assertEquals(kept[0].row!.label, "old 1");
  assertEquals(kept[7].row!.label, place().label);
});

testCase("an event that is not the handler's writes nothing", () => {
  assertEquals(pin({ rows: {} }, { type: "click", id: "x" }).updates, []);
  assertEquals(accept({ rows: {} }, { type: "mutation" }).updates, []);
});

testCase("an offer writes only what it names: a place with no postcode leaves the reader's", () => {
  const row = accept(
    { rows: { delivery_draft: [draft({ postal_code: "01305-000" })], place_suggestion: [{ id: "s0", ...place({ postal_code: "" }) }] } },
    { type: "click", id: "s0" },
  ).updates[0].row!;
  assertEquals("postal_code" in row, false);
  assertEquals(row.line1, "Rua Augusta, 1508");
});

// Regression: a place with no bairro left the last street's, so a new street
// went out beside an old neighbourhood; changing from one street to another also
// clears the old apartment line.
testCase("a new street replaces the bairro, named or not, and clears a prior street's apartment", () => {
  const row = accept(
    { rows: { delivery_draft: [draft({ line1: "Rua Haddock Lobo, 595", line2: "Apto 72", district: "Consolação" })], place_suggestion: [{ id: "s0", ...place({ district: "" }) }] } },
    { type: "click", id: "s0" },
  ).updates[0].row!;
  assertEquals(row.district, "");
  assertEquals(row.line2, "");
});

testCase("staleness columns on the draft track street changes and pin refreshes across offers and pins", () => {
  const fullDraft = draft({
    line1: "Rua Augusta, 1508",
    line2: "Apto 42",
    pin_stale: "true",
    line2_stale: "",
    line2_ghost: "",
    search_stale: "true",
  });
  const accepted = accept(
    { rows: { delivery_draft: [fullDraft], place_suggestion: [{ id: "s0", ...place({ line1: "Av. Atlântica, 1702", city: "Rio de Janeiro", region: "RJ" }) }] } },
    { type: "click", id: "s0" },
  ).updates[0].row!;
  assertEquals(accepted.line2, "");
  assertEquals(accepted.line2_stale, "true");
  assertEquals(accepted.line2_ghost, "Apto 42");
  assertEquals(accepted.pin_stale, "false");
  assertEquals(accepted.search_stale, "");
  assertEquals(accepted.step, "details");

  const pinned = pin(
    { rows: { delivery_draft: [fullDraft] } },
    { type: "pin", detail: { latitude: "-22.9711", longitude: "-43.1822", source: "map" } },
  ).updates[0].row!;
  assertEquals(pinned.pin_stale, "false");
});

testCase("applying the pin's offer withdraws the question about the fields it replaced", async () => {
  const offer = { id: "pin", ...place({ line1: "Rua Haddock Lobo, 595" }) };
  const out = await accept(
    { rows: { place_suggestion: [offer], delivery_draft: [draft({ address_q: "rua augusta 1508", line1: "Rua Augusta, 1508" })], delivery_choice: [] } },
    { type: "click", id: "pin" },
  );
  const patch = out.updates.find((u) => u.op === "patch")!;
  if (patch.row!.line1 !== "Rua Haddock Lobo, 595") throw new Error("The offer did not fill the fields");
  if (patch.row!.address_q !== "") throw new Error("The old address question stayed, and its offer would come back");
});

testCase("applying the address offer moves only the pin, and keeps the question", async () => {
  const out = await accept(
    { rows: { place_suggestion: [{ id: "address", ...place() }], delivery_draft: [draft({ address_q: "rua augusta 1508" })], delivery_choice: [] } },
    { type: "click", id: "address" },
  );
  const patch = out.updates.find((u) => u.op === "patch")!;
  if ("address_q" in patch.row! || "line1" in patch.row!) throw new Error("The address offer touched the fields' statement");
  if (patch.row!.pin_latitude !== "-23.556100") throw new Error("The pin did not move");
});
