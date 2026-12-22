({ context, event }, { machine }) => {
  if (event.type !== "click") return { updates: [] };
  // A click carries only its row's id and its element's id. A landing topic names its deck in
  // its element id; a row that is a session or a form names its deck in set_id; a deck row is
  // the deck.
  const item = context.items?.[0];
  const topic = String(event.from ?? "").startsWith("memory-") ? String(event.from).slice("memory-".length) : undefined;
  const id = topic ?? item?.set_id ?? event.id;
  if (!id) return { updates: [] };
  machine.execute({ initialize: true, payload: {}, context: { tier: "mecha" }, viewers: [] });
  return { updates: [{ op: "patch", entity: "print_config", id: "config", row: { set_id: id, game: "memory", vendor: "print_at_home" } }] };
}
