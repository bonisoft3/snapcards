import type {
	CortexCase,
	EffectCaseStep,
	SqlCaseStep,
} from "./cortex-cases.ts";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type LegacyBusinessObligation = {
	legacyTest: string;
	oracle: string;
	cases: readonly string[];
	residual?: string;
};

const png =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const moon = "/img/insecure/plain/s3://test/moon.png";
const moonReseeded = "/img/insecure/plain/s3://test/moon-reseeded.png";
const device = "0123456789abcdef";
const otherDevice = "fedcba9876543210";
const words = ["Caju", "Goiaba", "Manga"];
const cardsJson = JSON.stringify(words.map((word) => ({ word, emoji: "🍎" })));

const sql = (id: string, statement: string): SqlCaseStep => ({
	id,
	sql: statement,
});
const rejects = (id: string, statement: string, message: string) => ({
	...sql(id, statement),
	rejects: { message },
});
const settle = (
	id: string,
	effect: string,
	row: Record<string, Json>,
	kind: EffectCaseStep["kind"],
	data: Json,
): EffectCaseStep => ({ id, effect, selector: { row }, kind, data });

const slots = (key = device) =>
	sql(
		"seed-slots",
		`INSERT INTO generation_draft (id, topic, category, locale, region, card_count, status, set_id, details)
	 VALUES ('${key}:draft-cheap', '', '', '', '', 0, 'idle', '', ''),
	 ('${key}:draft-heavy', '', '', '', '', 0, 'idle', '', '')`,
	);
const deck = (id = "business-deck", key = device, count = 3) =>
	sql(
		"seed-deck",
		`INSERT INTO card_set (id, name, details, category, locale, region, count, cover_emoji, device, audience_key)
	 VALUES ('${id}', 'frutas', 'só do cerrado', '#01 · Frutas', 'pt-BR', 'Brasil', ${count}, '🎨', '${key}', 'diff_kids')`,
	);
const cards = (id = "business-deck", count = 3) =>
	sql(
		"seed-cards",
		`INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color)
	 VALUES ${
			words.slice(0, count).map((_, index) =>
				`('${id}-${index + 1}', '${id}', 'frutas #${
					index + 1
				}', '', 'run-1', 'easy', '🧭', '#FED7AA')`
			).join(",")
		}`,
	);
const cardsForRun = (id: string, run: string) =>
	sql(
		"seed-cards",
		`INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color)
	 VALUES ${
			words.map((_, index) =>
				`('${id}-${index + 1}', '${id}', 'frutas #${
					index + 1
				}', '', '${run}', 'easy', '🧭', '#FED7AA')`
			).join(",")
		}`,
	);
const text = (
	level: "cheap" | "heavy",
	kind: EffectCaseStep["kind"] = "done",
	key = device,
) =>
	settle(
		`settle-${level}-${kind}`,
		level === "cheap" ? "smollm3-draft" : "heavy-draft",
		{ id: `${key}:draft-${level}` },
		kind,
		kind === "done" ? { cards_json: cardsJson } : "refused",
	);
const image = (
	level: 2 | 3,
	position: number,
	kind: EffectCaseStep["kind"] = "done",
	data: Json = { image: png },
	id = "business-deck",
) =>
	settle(
		`settle-${id}-${position}-${level}-${kind}`,
		"illustrate-card",
		{ id: `${id}-${position}:${level}` },
		kind,
		data,
	);
const advance = (id: string) => sql(id, "SELECT snapcards_advance_decks()");
const count = (id: string) => sql(id, "SELECT snapcards_count_art()");

const seed = [slots(), deck(), cards()] as const;
const started = [
	text("cheap"),
	advance("advance-heavy"),
	text("heavy"),
] as const;
const complete = [
	image(2, 1),
	image(2, 2),
	image(2, 3),
	count("count-level2"),
	image(3, 1),
	image(3, 2),
	image(3, 3),
	count("count-level3"),
] as const;
const occupiedHeavySeed = [
	slots(),
	deck("business-occupying"),
	cards("business-occupying"),
] as const;
const waitingHeavy = [
	text("cheap"),
	advance("advance-occupying-heavy"),
	deck(),
	cardsForRun("business-deck", "run-2"),
	count("advance-waiting-cheap"),
	text("cheap"),
	advance("advance-while-heavy-occupied"),
] as const;
const caseOf = (
	id: string,
	steps: CortexCase["steps"],
	assertions: CortexCase["assertions"],
	caseSeed: SqlCaseStep[] = [...seed],
): CortexCase => ({ id, seed: caseSeed, steps, requires: [], assertions });

export const businessCases: CortexCase[] = [
	caseOf(
		"business-rewrite-clears-translations",
		[
			sql(
				"seed-translations",
				"INSERT INTO deck_translation (id, set_id, lang, name, category) VALUES ('business-deck:en', 'business-deck', 'en', 'Fruits', ''); INSERT INTO card_translation (id, card_id, set_id, lang, word) VALUES ('business-deck-1:en', 'business-deck-1', 'business-deck', 'en', 'fruit 1')",
			),
			text("cheap"),
		],
		[
			{
				id: "translations-cleared",
				cel:
					'rows.deck_translation.filter(x, x.set_id == "business-deck").size() == 0 && rows.card_translation.filter(x, x.set_id == "business-deck").size() == 0',
			},
			{
				id: "words-replaced-without-descriptions",
				cel:
					'rows.flashcard.filter(x, x.set_id == "business-deck").size() == 3 && rows.flashcard.exists(x, x.id == "business-deck-1" && x.front == "Caju" && x.description == "") && rows.flashcard.exists(x, x.id == "business-deck-2" && x.front == "Goiaba" && x.description == "") && rows.flashcard.exists(x, x.id == "business-deck-3" && x.front == "Manga" && x.description == "")',
			},
		],
	),
	caseOf(
		"business-refused-card-settles-partial",
		[
			...started,
			image(2, 1),
			image(2, 2, "failed", { code: "8007" }),
			image(2, 3),
			count("count-refused-level2"),
			image(3, 1),
			image(3, 2, "failed", { code: "8007" }),
			image(3, 3),
			count("count-refused-level3"),
		],
		[
			{
				id: "failed-cards-are-local",
				cel:
					'rows.card_art.filter(x, x.set_id == "business-deck").size() == 6 && rows.card_art.filter(x, x.set_id == "business-deck" && ((x.id == "business-deck-1:2" || x.id == "business-deck-1:3" || x.id == "business-deck-3:2" || x.id == "business-deck-3:3") && x.status == "drawn")).size() == 4 && rows.art_detail_codes.filter(x, (x.id == "business-deck-2:2" || x.id == "business-deck-2:3") && x.code == "8007").size() == 2 && rows.card_art.filter(x, (x.id == "business-deck-2:2" || x.id == "business-deck-2:3") && x.status == "failed").size() == 2',
			},
			{
				id: "levels-and-deck-are-partial",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck").size() == 2 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.run == "run-1" && x.drawn == 2 && x.failed == 1 && x.status == "partial") && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.run == "run-1" && x.drawn == 2 && x.failed == 1 && x.status == "partial")',
			},
			{
				id: "progress-is-partial",
				cel:
					'rows.deck_progress.filter(x, x.id == "business-deck" && x.run == "run-1" && x.status == "partial").size() == 1',
			},
		],
	),
	caseOf(
		"business-level3-waits-before-level2-settles",
		[...started],
		[{
			id: "fanout-orders-levels",
			cel:
				'rows.card_art.filter(x, x.set_id == "business-deck").size() == 6 && rows.card_art.exists(x, x.id == "business-deck-1:2" && x.status == "pending") && rows.card_art.exists(x, x.id == "business-deck-1:3" && x.status == "waiting") && rows.card_art.exists(x, x.id == "business-deck-2:2" && x.status == "pending") && rows.card_art.exists(x, x.id == "business-deck-2:3" && x.status == "waiting") && rows.card_art.exists(x, x.id == "business-deck-3:2" && x.status == "pending") && rows.card_art.exists(x, x.id == "business-deck-3:3" && x.status == "waiting")',
		}],
	),
	caseOf(
		"business-levels-complete-on-real-receipts",
		[
			...started,
			...complete,
			sql(
				"repeat-level2-fanout",
				`SELECT snapcards_fan_out_art('business-deck', 'Brasil :: run-1', 2, '${
					JSON.stringify({ kind: "done", data: { cards_json: cardsJson } })
						.replaceAll("'", "''")
				}'::jsonb)`,
			),
		],
		[
			{
				id: "all-levels-complete",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck").size() == 2 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.drawn == 3 && x.status == "complete") && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.drawn == 3 && x.status == "complete")',
			},
			{
				id: "deck-progress-done",
				cel:
					'rows.deck_progress.filter(x, x.id == "business-deck" && x.run == "run-1" && x.status == "done").size() == 1',
			},
			{
				id: "one-image-effect-per-card-level",
				cel:
					'rows.effects.filter(x, x.effect == "illustrate-card").size() == 6',
			},
			{
				id: "duplicate-fanout-keeps-drawn-level2",
				cel:
					'rows.card_art.filter(x, x.set_id == "business-deck" && x.level == 2).size() == 3 && rows.card_art.filter(x, x.set_id == "business-deck" && x.level == 2 && x.status == "drawn").size() == 3',
			},
		],
	),
	caseOf(
		"business-refused-text-and-unknown-art-fail-deck",
		[
			text("cheap", "failed"),
			advance("advance-failed-heavy"),
			text("heavy"),
			image(3, 1, "unknown", "capacity exhausted"),
			image(3, 2, "unknown", "capacity exhausted"),
			image(3, 3, "unknown", "capacity exhausted"),
			count("count-failed"),
		],
		[
			{
				id: "unknown-images-materialize",
				cel:
					'rows.card_art.filter(x, x.set_id == "business-deck" && x.level == 3).size() == 3 && rows.card_art.filter(x, x.set_id == "business-deck" && x.level == 3 && x.status == "unknown").size() == 3',
			},
			{
				id: "nothing-drawn-fails-levels",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck").size() == 2 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.unknown == 0 && x.status == "failed") && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.unknown == 3 && x.status == "failed")',
			},
			{
				id: "nothing-drawn-fails-deck",
				cel:
					'rows.deck_progress.filter(x, x.id == "business-deck" && x.status == "failed").size() == 1',
			},
		],
	),
	caseOf(
		"business-count-closes-facts-before-nested-write",
		[
			sql(
				"fanout-nested",
				`SELECT snapcards_fan_out_art('business-deck', 'Brasil :: run-1', 2, '${
					JSON.stringify({ kind: "done", data: { cards_json: cardsJson } })
						.replaceAll("'", "''")
				}'::jsonb)`,
			),
			sql(
				"install-nested-write",
				"CREATE FUNCTION business_nested_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE card_art SET detail = detail || 'x' WHERE set_id='business-deck' AND detail NOT LIKE '%x'; RETURN NULL; END $$; CREATE TRIGGER business_nested_write AFTER INSERT OR UPDATE ON deck_level FOR EACH STATEMENT EXECUTE FUNCTION business_nested_write()",
			),
			count("count-nested"),
		],
		[
			{
				id: "count-remains-correct",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck" && x.level == 2 && x.total == 3).size() == 1',
			},
			{
				id: "nested-write-observes-every-art",
				cel:
					'rows.card_art.filter(x, x.set_id == "business-deck").size() > 0 && rows.card_art.filter(x, x.set_id == "business-deck" && x.detail.endsWith("x")).size() == rows.card_art.filter(x, x.set_id == "business-deck").size()',
			},
		],
	),
	caseOf(
		"business-deleted-card-recounts-without-extra-write",
		[
			...started,
			...complete,
			sql(
				"delete-middle-card",
				"DELETE FROM flashcard WHERE id='business-deck-2'",
			),
			count("count-after-delete"),
			sql(
				"capture-count-txid",
				"CREATE TABLE machine_test.business_count_txid AS SELECT id, txid FROM deck_level WHERE set_id='business-deck'",
			),
			count("count-stable"),
		],
		[
			{
				id: "deleted-card-leaves-two-drawn",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck").size() == 2 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.total == 2 && x.drawn == 2) && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.total == 2 && x.drawn == 2)',
			},
			{
				id: "deleted-card-art-goes",
				cel:
					'rows.card_art.filter(x, x.set_id == "business-deck").size() == 4 && rows.card_art.filter(x, x.id in ["business-deck-1:2", "business-deck-1:3", "business-deck-3:2", "business-deck-3:3"]).size() == 4',
			},
			{
				id: "stable-count-does-not-write",
				cel:
					"rows.business_count_txid.size() == 2 && rows.business_count_txid.all(before, rows.level_revisions.exists(level, level.id == before.id && level.revision == before.txid))",
			},
		],
	),
	caseOf(
		"business-advance-waits-for-last-card",
		[count("count-short-deck")],
		[{
			id: "short-deck-claims-cheap-slot-without-deadlock",
			cel:
				'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-cheap" && x.status == "drafting" && x.set_id == "business-deck" && x.card_count == 3).size() == 1',
		}],
		[slots(), deck(), cards("business-deck", 2)],
	),
	caseOf(
		"business-advance-claims-on-last-card-once",
		[
			count("count-short-deck"),
			sql(
				"insert-last-card",
				"INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color) VALUES ('business-deck-3', 'business-deck', 'frutas #3', '', 'run-1', 'easy', '🧭', '#FED7AA')",
			),
			count("count-full-deck"),
			count("count-full-deck-again"),
		],
		[
			{
				id: "cheap-slot-copies-deck-facts",
				cel:
					'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-cheap" && x.status == "drafting" && x.topic == "frutas" && x.details == "só do cerrado" && x.set_id == "business-deck" && x.region == "Brasil :: run-1" && x.card_count == 3).size() == 1',
			},
			{
				id: "cheap-effect-is-not-duplicated",
				cel: 'rows.effects.filter(x, x.effect == "smollm3-draft").size() == 1',
			},
		],
		[slots(), deck(), cards("business-deck", 2)],
	),
	caseOf(
		"business-heavy-slot-copies-deck-facts",
		[text("cheap"), advance("advance-heavy-after-cheap")],
		[{
			id: "heavy-slot-copies-details-and-run",
			cel:
				'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-heavy" && x.details == "só do cerrado" && x.region == "Brasil :: run-1").size() == 1',
		}],
	),
	caseOf(
		"business-heavy-slot-keeps-waiting-deck-out",
		[...waitingHeavy],
		[
			{
				id: "occupying-heavy-slot-is-not-displaced",
				cel:
					'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-heavy" && x.status == "illustrating" && x.set_id == "business-occupying" && x.region == "Brasil :: run-1").size() == 1',
			},
		],
		[...occupiedHeavySeed],
	),
	caseOf(
		"business-heavy-slot-claims-waiting-deck-after-receipt",
		[
			...waitingHeavy,
			text("heavy"),
			advance("advance-after-occupying-heavy-settles"),
		],
		[
			{
				id: "released-heavy-slot-claims-waiting-deck",
				cel:
					'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-heavy" && x.status == "illustrating" && x.set_id == "business-deck" && x.region == "Brasil :: run-2").size() == 1',
			},
		],
		[...occupiedHeavySeed],
	),
	caseOf(
		"business-devices-do-not-cross-slots-or-art",
		[
			text("cheap"),
			advance("advance-first-heavy"),
			text("heavy"),
			...complete,
			text("cheap", "done", otherDevice),
			advance("advance-second-heavy"),
			text("heavy", "done", otherDevice),
			image(2, 1, "done", { image: png }, "business-other"),
			image(2, 2, "done", { image: png }, "business-other"),
			image(2, 3, "done", { image: png }, "business-other"),
			count("count-other-level2"),
			image(3, 1, "done", { image: png }, "business-other"),
			image(3, 2, "done", { image: png }, "business-other"),
			image(3, 3, "done", { image: png }, "business-other"),
			count("count-other-level3"),
		],
		[
			{
				id: "both-devices-have-two-text-effects",
				cel:
					'rows.effects.filter(x, x.effect == "smollm3-draft" || x.effect == "heavy-draft").size() == 4',
			},
			{
				id: "both-devices-complete-their-levels",
				cel:
					'rows.deck_level.filter(x, x.set_id in ["business-deck", "business-other"]).size() == 4 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.drawn == 3 && x.status == "complete") && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.drawn == 3 && x.status == "complete") && rows.deck_level.exists(x, x.set_id == "business-other" && x.level == 2 && x.drawn == 3 && x.status == "complete") && rows.deck_level.exists(x, x.set_id == "business-other" && x.level == 3 && x.drawn == 3 && x.status == "complete")',
			},
			{
				id: "art-ids-stay-in-own-deck",
				cel:
					'rows.card_art.filter(x, (x.set_id == "business-deck" && !x.id.startsWith("business-deck-")) || (x.set_id == "business-other" && !x.id.startsWith("business-other-"))).size() == 0',
			},
			{
				id: "slot-writes-stay-on-own-device",
				cel:
					'rows.business_slot_writes.filter(x, x.set_id != "").size() > 0 && rows.business_slot_writes.filter(x, x.set_id != "" && !((x.id.startsWith("0123456789abcdef:") && x.set_id == "business-deck") || (x.id.startsWith("fedcba9876543210:") && x.set_id == "business-other"))).size() == 0',
			},
		],
		[
			sql(
				"install-slot-write-audit",
				"CREATE TABLE machine_test.business_slot_writes (id text, set_id text, status text); CREATE FUNCTION machine_test.business_log_slot_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO machine_test.business_slot_writes VALUES (NEW.id, NEW.set_id, NEW.status); RETURN NEW; END $$; CREATE TRIGGER business_log_slot_write AFTER INSERT OR UPDATE ON generation_draft FOR EACH ROW EXECUTE FUNCTION machine_test.business_log_slot_write()",
			),
			slots(),
			slots(otherDevice),
			deck(),
			deck("business-other", otherDevice),
			cards(),
			cards("business-other"),
		],
	),
	caseOf(
		"business-lost-slots-are-restored",
		[count("count-rebuild-slots")],
		[{
			id: "missing-slots-rebuild-and-start",
			cel:
				'rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-cheap" && x.status == "drafting" && x.set_id == "business-deck").size() == 1 && rows.generation_draft.filter(x, x.id == "0123456789abcdef:draft-heavy" && x.status == "idle" && x.set_id == "").size() == 1',
		}],
		[deck(), cards()],
	),
	caseOf(
		"business-redraw-starts-new-level3-run",
		[
			sql(
				"create-redraw-art",
				"INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES ('business-deck-1:3', 'business-deck-1', 'business-deck', 'run-1', 3, 1, 'waiting', '')",
			),
			image(3, 1),
			sql(
				"request-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
		],
		[{
			id: "reader-redraw-is-pending",
			cel:
				'rows.card_art.filter(x, x.id == "business-deck-1:3" && x.status == "pending" && x.redraws == 1 && x.description == "Um caju ao luar" && x.run == "run-1").size() == 1',
		}],
	),
	caseOf(
		"business-redraw-replaces-art-and-preserves-on-refusal",
		[
			sql(
				"create-redraw-art",
				"INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES ('business-deck-1:3', 'business-deck-1', 'business-deck', 'run-1', 3, 1, 'waiting', '')",
			),
			image(3, 1),
			sql(
				"request-first-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "done", { image: moon }),
			sql(
				"request-second-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "done", { image: moonReseeded }),
			sql(
				"request-refused-redraw",
				"UPDATE flashcard SET description='NSFW caju', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "failed", { code: "8007" }),
		],
		[
			{
				id: "refused-redraw-fails-its-art-row",
				cel:
					'rows.card_art.filter(x, x.id == "business-deck-1:3" && x.status == "failed").size() == 1',
			},
			{
				id: "refused-redraw-is-a-fourth-invocation",
				cel:
					'rows.effects.filter(x, x.effect == "illustrate-card" && x.key.contains("business-deck-1:3")).size() == 4',
			},
		],
	),
	caseOf(
		"business-first-redraw-settles-and-replaces-art",
		[
			sql(
				"create-redraw-art",
				"INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES ('business-deck-1:3', 'business-deck-1', 'business-deck', 'run-1', 3, 1, 'waiting', '')",
			),
			image(3, 1),
			sql(
				"request-first-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "done", { image: moon }),
		],
		[{
			id: "first-redraw-writes-and-settles",
			cel:
				'rows.card_art.filter(a, a.id == "business-deck-1:3" && a.status == "drawn").size() == 1 && rows.flashcard.filter(f, f.id == "business-deck-1" && f.redraw == "settled" && f.back == "/img/insecure/plain/s3://test/moon.png").size() == 1',
		}],
	),
	caseOf(
		"business-second-redraw-has-a-new-run",
		[
			sql(
				"create-redraw-art",
				"INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES ('business-deck-1:3', 'business-deck-1', 'business-deck', 'run-1', 3, 1, 'waiting', '')",
			),
			image(3, 1),
			sql(
				"request-first-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "done", { image: moon }),
			sql(
				"request-second-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "done", { image: moonReseeded }),
		],
		[
			{
				id: "same-description-increments-redraws",
				cel:
					'rows.card_art.filter(x, x.id == "business-deck-1:3" && x.redraws == 2 && x.status == "drawn").size() == 1',
			},
			{
				id: "second-redraw-is-third-art-effect",
				cel:
					'rows.effects.filter(x, x.effect == "illustrate-card" && x.key.contains("business-deck-1:3")).size() == 3',
			},
		],
	),
	caseOf(
		"business-redraw-reopens-after-failure",
		[
			sql(
				"create-redraw-art",
				"INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES ('business-deck-1:3', 'business-deck-1', 'business-deck', 'run-1', 3, 1, 'waiting', '')",
			),
			image(3, 1),
			sql(
				"request-refused-redraw",
				"UPDATE flashcard SET description='NSFW caju', redraw='drawing' WHERE id='business-deck-1'",
			),
			image(3, 1, "failed", { code: "8007" }),
			sql(
				"request-retry-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
		],
		[{
			id: "failed-redraw-reopens",
			cel:
				'rows.card_art.filter(a, a.id == "business-deck-1:3" && a.status == "pending").size() == 1 && rows.flashcard.filter(f, f.id == "business-deck-1" && f.redraw == "drawing").size() == 1',
		}],
	),
	caseOf(
		"business-unsettled-level3-is-not-redraw-terminal",
		[
			text("cheap"),
			rejects(
				"reject-before-heavy-fanout",
				"UPDATE flashcard SET description='Um caju', redraw='drawing' WHERE id='business-deck-1'",
				"guard failed",
			),
			advance("advance-heavy-for-redraw-guard"),
			text("heavy"),
			rejects(
				"reject-waiting-redraw",
				"UPDATE flashcard SET description='Um caju', redraw='drawing' WHERE id='business-deck-1'",
				"guard failed",
			),
		],
		[{
			id: "waiting-keeps-settled-reader-marker",
			cel:
				'rows.card_art.filter(a, a.id == "business-deck-1:3" && a.status == "waiting").size() == 1 && rows.flashcard.filter(f, f.id == "business-deck-1" && f.redraw == "settled").size() == 1',
		}],
	),
	caseOf(
		"business-curated-deck-has-no-art",
		[rejects(
			"reject-curated-fanout",
			'SELECT snapcards_fan_out_art(\'business-curated\', \'Brasil :: run-1\', 3, \'{"kind":"done","data":{"cards_json":"[]"}}\'::jsonb)',
			"art fan-out needs a generated deck",
		)],
		[{
			id: "curated-has-no-art",
			cel:
				'rows.card_art.filter(x, x.set_id == "business-curated").size() == 0',
		}],
		[sql(
			"seed-curated",
			"INSERT INTO card_set (id, name, category, locale, region, count, cover_emoji) VALUES ('business-curated', 'Curated', 'Cat', 'pt-BR', 'Brasil', 1, '📚')",
		)],
	),
	caseOf(
		"business-deck-numbers-are-owner-local-and-monotonic",
		[
			sql(
				"seed-users",
				"INSERT INTO app_user (id, handle) VALUES ('7c9e6679-7425-40de-944b-e07fc1f90ae7', 'ann'), ('16fd2706-8baf-433b-82eb-8c7fada847da', 'bob')",
			),
			sql(
				"seed-owned-decks",
				"INSERT INTO card_set (id, name, category, locale, region, count, cover_emoji, owner) VALUES ('a1', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', '7c9e6679-7425-40de-944b-e07fc1f90ae7'), ('a2', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', '7c9e6679-7425-40de-944b-e07fc1f90ae7'), ('b1', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', '16fd2706-8baf-433b-82eb-8c7fada847da'), ('a3', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', '7c9e6679-7425-40de-944b-e07fc1f90ae7'), ('c1', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', NULL)",
			),
			sql("delete-number-gap", "DELETE FROM card_set WHERE id='a2'"),
			sql(
				"insert-after-gap",
				"INSERT INTO card_set (id, name, category, locale, region, count, cover_emoji, owner) VALUES ('a4', 'Deck', 'Cat', 'pt-BR', 'Brasil', 1, '🎨', '7c9e6679-7425-40de-944b-e07fc1f90ae7')",
			),
		],
		[{
			id: "numbers-are-local-and-gap-stable",
			cel:
				'rows.card_set.filter(x, x.id in ["a1", "a3", "a4", "b1", "c1"]).size() == 5 && rows.card_set.filter(x, (x.id == "a1" && x.number == 1) || (x.id == "a3" && x.number == 3) || (x.id == "a4" && x.number == 4) || (x.id == "b1" && x.number == 1) || (x.id == "c1" && x.number == 0)).size() == 5',
		}],
		[],
	),
	caseOf(
		"business-stored-cards-complete-without-browser-wake",
		[
			...started,
			...complete,
			sql(
				"capture-effect-keys",
				"CREATE TABLE machine_test.business_effect_keys AS SELECT key FROM airlock.external_effect_ledger",
			),
			advance("advance-once"),
			advance("advance-twice"),
		],
		[
			{
				id: "stored-cards-complete",
				cel:
					'rows.deck_level.filter(x, x.set_id == "business-deck").size() == 2 && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 2 && x.total == 3 && x.drawn == 3 && x.pending == 0) && rows.deck_level.exists(x, x.set_id == "business-deck" && x.level == 3 && x.total == 3 && x.drawn == 3 && x.pending == 0)',
			},
			{
				id: "repeat-advance-adds-no-effects",
				cel:
					"rows.effects.size() == rows.business_effect_keys.size() && rows.effects.all(effect, rows.business_effect_keys.exists(before, before.key == effect.key)) && rows.business_effect_keys.all(before, rows.effects.exists(effect, effect.key == before.key))",
			},
		],
	),
	caseOf(
		"business-atomic-deck-insert-materializes-cards",
		[
			advance("advance-atomic"),
			text("cheap"),
			advance("advance-heavy"),
			text("heavy"),
			settle("settle-m-1-2", "illustrate-card", { id: "card-atomic-deck-1:2" }, "done", { image: png }),
			settle("settle-m-2-2", "illustrate-card", { id: "card-atomic-deck-2:2" }, "done", { image: png }),
			settle("settle-m-3-2", "illustrate-card", { id: "card-atomic-deck-3:2" }, "done", { image: png }),
			count("count-m-2"),
			settle("settle-m-1-3", "illustrate-card", { id: "card-atomic-deck-1:3" }, "done", { image: png }),
			settle("settle-m-2-3", "illustrate-card", { id: "card-atomic-deck-2:3" }, "done", { image: png }),
			settle("settle-m-3-3", "illustrate-card", { id: "card-atomic-deck-3:3" }, "done", { image: png }),
			count("count-m-3"),
		],
		[
			{
				id: "atomic-deck-materialized-and-done",
				cel:
					'rows.flashcard.filter(x, x.set_id == "atomic-deck").size() == 3 && rows.deck_progress.exists(x, x.id == "atomic-deck" && x.status == "done")',
			},
		],
		[slots(), deck("atomic-deck", device, 3)],
	),
	caseOf(
		"business-stuck-partial-deck-heals",
		[
			advance("advance-partial"),
			settle(
				"settle-partial-cheap",
				"smollm3-draft",
				{ id: `${device}:draft-cheap` },
				"done",
				{ cards_json: JSON.stringify(["Uno", "Dos", "Tres", "Cuatro", "Cinco"].map((word) => ({ word, emoji: "🧪" }))) },
			),
		],
		[
			{
				id: "partial-deck-healed-to-expected-count",
				cel:
					'rows.flashcard.filter(x, x.set_id == "stuck-deck").size() == 5 && rows.flashcard.exists(x, x.id == "card-stuck-deck-1" && x.front == "Uno") && rows.card_art.filter(x, x.set_id == "stuck-deck" && x.level == 2).size() == 5',
			},
		],
		[
			slots(),
			deck("stuck-deck", device, 5),
			sql(
				"seed-single-placeholder",
				"INSERT INTO flashcard (id, set_id, front, back, hint, difficulty, emoji, color) VALUES ('card-stuck-deck-1', 'stuck-deck', 'Formulación · Origen', '', 'run-1', 'easy', '🧭', '#FED7AA')",
			),
		],
	),
	caseOf(
		"business-empty-deck-failure-sets-progress-failed",
		[
			advance("advance-empty-fail"),
			text("cheap", "failed"),
		],
		[
			{
				id: "empty-deck-failed-progress",
				cel:
					'rows.flashcard.filter(x, x.set_id == "empty-fail-deck").size() == 0 && rows.deck_progress.exists(x, x.id == "empty-fail-deck" && x.status == "failed")',
			},
		],
		[slots(), deck("empty-fail-deck", device, 3)],
	),
	caseOf(
		"business-drafting-timer-expires-to-failed",
		[
			sql(
				"fire-drafting-timeout",
				`INSERT INTO public.machine_timer_tick (id, schedule, tick_at, late, machine, "row", state, delay)
				 SELECT gen_random_uuid(), s.name, s.due_at, false, 'DeckProgressMachine',
				   jsonb_build_object('id', 'timeout-deck'), 'drafting', '600000'
				 FROM public.schedule s
				 WHERE s.emits_entity = 'machine_timer_tick'
				   AND s.emits_values @> jsonb_build_object('machine', 'DeckProgressMachine', 'row', jsonb_build_object('id', 'timeout-deck'), 'state', 'drafting', 'delay', '600000')
				 LIMIT 1`,
			),
		],
		[
			{
				id: "stalled-drafting-times-out-to-failed",
				cel: 'rows.deck_progress.exists(x, x.id == "timeout-deck" && x.status == "failed")',
			},
		],
		[deck("timeout-deck", device, 3)],
	),
	caseOf(
		"business-delete-card-decrements-deck-count",
		[
			sql("delete-one-card", "DELETE FROM public.flashcard WHERE id = 'business-deck-1'"),
		],
		[
			{
				id: "card-count-synced-server-side",
				cel: 'rows.card_set.exists(x, x.id == "business-deck" && x.count == 2)',
			},
		],
	),
	caseOf(
		"business-failed-empty-deck-is-not-reclaimed",
		[
			advance("advance-first-empty"),
			text("cheap", "failed"),
			advance("advance-second-empty"),
			text("cheap", "failed"),
			advance("advance-after-both-failed"),
		],
		[
			{
				id: "failed-empty-decks-stay-failed-without-looping",
				cel:
					'rows.effects.filter(x, x.effect == "smollm3-draft").size() == 2 && rows.deck_progress.exists(x, x.id == "empty-fail-1" && x.status == "failed") && rows.deck_progress.exists(x, x.id == "empty-fail-2" && x.status == "failed")',
			},
		],
		[slots(), deck("empty-fail-1", device, 3), deck("empty-fail-2", device, 3)],
	),
	caseOf(
		"business-level-timeout-settles-without-reopening",
		[
			settle("draw-first-art", "illustrate-card", { id: "level-timeout-deck-1:2" }, "done", { image: png }),
			count("seed-deck-level"),
			sql(
				"fire-level-timeout",
				`INSERT INTO public.machine_timer_tick (id, schedule, tick_at, late, machine, "row", state, delay)
				 SELECT gen_random_uuid(), s.name, s.due_at, false, 'DeckLevelMachine',
				   jsonb_build_object('id', 'level-timeout-deck:2'), 'running', '1800000'
				 FROM public.schedule s
				 WHERE s.emits_entity = 'machine_timer_tick'
				   AND s.emits_values @> jsonb_build_object('machine', 'DeckLevelMachine', 'row', jsonb_build_object('id', 'level-timeout-deck:2'), 'state', 'running', 'delay', '1800000')
				 LIMIT 1`,
			),
			count("recount-after-level-timeout"),
			settle("late-second-art", "illustrate-card", { id: "level-timeout-deck-2:2" }, "done", { image: png }),
			count("recount-after-late-art"),
		],
		[
			{
				id: "timed-out-level-stays-partial-after-late-art-and-recount",
				cel:
					'rows.deck_level.exists(x, x.id == "level-timeout-deck:2" && x.status == "partial" && x.pending == 0 && x.drawn == 2 && x.failed == 1) && rows.card_art.filter(x, x.set_id == "level-timeout-deck" && x.level == 2 && x.status == "pending").size() == 1',
			},
		],
		[
			slots(),
			deck("level-timeout-deck", device, 3),
			cards("level-timeout-deck", 3),
			sql(
				"seed-stalled-level-art",
				`INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES
				 ('level-timeout-deck-1:2', 'level-timeout-deck-1', 'level-timeout-deck', 'run-1', 2, 1, 'waiting', ''),
				 ('level-timeout-deck-2:2', 'level-timeout-deck-2', 'level-timeout-deck', 'run-1', 2, 2, 'waiting', ''),
				 ('level-timeout-deck-3:2', 'level-timeout-deck-3', 'level-timeout-deck', 'run-1', 2, 3, 'waiting', '')`,
			),
		],
	),
	caseOf(
		"business-late-success-after-drafting-timeout-reconciles",
		[
			advance("advance-late-deck"),
			sql(
				"fire-drafting-timeout-before-receipt",
				`INSERT INTO public.machine_timer_tick (id, schedule, tick_at, late, machine, "row", state, delay)
				 SELECT gen_random_uuid(), s.name, s.due_at, false, 'DeckProgressMachine',
				   jsonb_build_object('id', 'late-deck'), 'drafting', '600000'
				 FROM public.schedule s
				 WHERE s.emits_entity = 'machine_timer_tick'
				   AND s.emits_values @> jsonb_build_object('machine', 'DeckProgressMachine', 'row', jsonb_build_object('id', 'late-deck'), 'state', 'drafting', 'delay', '600000')
				 LIMIT 1`,
			),
			text("cheap"),
			advance("advance-late-heavy"),
			text("heavy"),
			settle("late-1-2", "illustrate-card", { id: "card-late-deck-1:2" }, "done", { image: png }),
			settle("late-2-2", "illustrate-card", { id: "card-late-deck-2:2" }, "done", { image: png }),
			settle("late-3-2", "illustrate-card", { id: "card-late-deck-3:2" }, "done", { image: png }),
			count("count-late-2"),
			settle("late-1-3", "illustrate-card", { id: "card-late-deck-1:3" }, "done", { image: png }),
			settle("late-2-3", "illustrate-card", { id: "card-late-deck-2:3" }, "done", { image: png }),
			settle("late-3-3", "illustrate-card", { id: "card-late-deck-3:3" }, "done", { image: png }),
			count("count-late-3"),
		],
		[
			{
				id: "late-success-reconciles-to-done",
				cel: 'rows.deck_progress.exists(x, x.id == "late-deck" && x.status == "done")',
			},
		],
		[slots(), deck("late-deck", device, 3)],
	),
	caseOf(
		"business-drawn2-failed-timeout-stays-failed",
		[
			sql(
				"seed-failed-level2",
				`INSERT INTO card_art (id, card_id, set_id, run, level, position, status, detail) VALUES
				 ('drawn2-fail-deck-1:2', 'drawn2-fail-deck-1', 'drawn2-fail-deck', 'run-1', 2, 1, 'waiting', 'refused'),
				 ('drawn2-fail-deck-2:2', 'drawn2-fail-deck-2', 'drawn2-fail-deck', 'run-1', 2, 2, 'waiting', 'refused'),
				 ('drawn2-fail-deck-3:2', 'drawn2-fail-deck-3', 'drawn2-fail-deck', 'run-1', 2, 3, 'waiting', 'refused')`,
			),
			count("count-drawn2-failed"),
			sql(
				"fire-drawn2-failed-timeout",
				`INSERT INTO public.machine_timer_tick (id, schedule, tick_at, late, machine, "row", state, delay)
				 SELECT gen_random_uuid(), s.name, s.due_at, false, 'DeckProgressMachine',
				   jsonb_build_object('id', 'drawn2-fail-deck'), 'drawn2_failed', '1800000'
				 FROM public.schedule s
				 WHERE s.emits_entity = 'machine_timer_tick'
				   AND s.emits_values @> jsonb_build_object('machine', 'DeckProgressMachine', 'row', jsonb_build_object('id', 'drawn2-fail-deck'), 'state', 'drawn2_failed', 'delay', '1800000')
				 LIMIT 1`,
			),
			advance("advance-after-drawn2-failed-timeout"),
		],
		[
			{
				id: "drawn2-failed-timeout-does-not-reopen",
				cel: 'rows.deck_progress.exists(x, x.id == "drawn2-fail-deck" && x.status == "failed")',
			},
		],
		[slots(), deck("drawn2-fail-deck", device, 3), cards("drawn2-fail-deck", 3)],
	),
];

export const legacyBusinessObligations: readonly LegacyBusinessObligation[] = [
	{
		legacyTest:
			"a refused card fails alone, a capacity retry re-runs only its own card, and the deck settles partial",
		oracle:
			"translations, rewritten words, reader descriptions, local failure, error code, partial levels and progress",
		cases: [
			"business-rewrite-clears-translations",
			"business-refused-card-settles-partial",
		],
	},
	{
		legacyTest:
			"a refused card fails alone, a capacity retry re-runs only its own card, and the deck settles partial",
		oracle:
			"provider prompt tiers, retry history, blob URL persistence and tier-none fallback",
		cases: [],
		residual:
			"Provider/dispatcher/blob integration: receipts represent terminal domain outcomes only.",
	},
	{
		legacyTest:
			"a card's level 3 starts when its own level 2 settles, and every card drawn settles the deck done",
		oracle:
			"level-2 pending/level-3 waiting, completion, progress and image-key cardinality",
		cases: [
			"business-level3-waits-before-level2-settles",
			"business-levels-complete-on-real-receipts",
		],
	},
	{
		legacyTest:
			"a card's level 3 starts when its own level 2 settles, and every card drawn settles the deck done",
		oracle: "Workers AI/Gemini model and aspect-ratio choice",
		cases: [],
		residual: "Provider transport contract.",
	},
	{
		legacyTest:
			"a refused text fails its level's cards, attempts run out as unknown, and a deck nothing drew settles failed",
		oracle: "terminal unknown art, failed levels and failed deck",
		cases: ["business-refused-text-and-unknown-art-fail-deck"],
	},
	{
		legacyTest:
			"a refused text fails its level's cards, attempts run out as unknown, and a deck nothing drew settles failed",
		oracle: "five retry attempts",
		cases: [],
		residual: "Dispatcher retry policy.",
	},
	{
		legacyTest:
			"counting art closes its facts read before deck-level actions change art",
		oracle: "nested write sees all art after count facts close",
		cases: ["business-count-closes-facts-before-nested-write"],
	},
	{
		legacyTest:
			"a deleted card leaves the counts and its settled art goes; the next call writes nothing",
		oracle: "cascade delete, recount and unchanged txid on stable count",
		cases: ["business-deleted-card-recounts-without-extra-write"],
	},
	{
		legacyTest:
			"deck-advance starts the cheap text once every card reached the server and the heavy text as the cheap one settles",
		oracle: "last-card gate, one cheap effect and heavy slot facts",
		cases: [
			"business-advance-waits-for-last-card",
			"business-advance-claims-on-last-card-once",
			"business-heavy-slot-copies-deck-facts",
		],
	},
	{
		legacyTest:
			"deck-advance starts the cheap text once every card reached the server and the heavy text as the cheap one settles",
		oracle: "image handler call count",
		cases: [],
		residual: "Provider dispatch integration.",
	},
	{
		legacyTest: "a deck waiting for the heavy slot starts once it frees",
		oracle:
			"a real occupying heavy receipt retains its slot, then release claims the waiting deck",
		cases: [
			"business-heavy-slot-keeps-waiting-deck-out",
			"business-heavy-slot-claims-waiting-deck-after-receipt",
		],
	},
	{
		legacyTest:
			"two devices generating the same title at once run on their own slots, never touch each other's rows, and both decks settle",
		oracle: "device-local text effects, art and completed levels",
		cases: ["business-devices-do-not-cross-slots-or-art"],
	},
	{
		legacyTest:
			"two devices generating the same title at once run on their own slots, never touch each other's rows, and both decks settle",
		oracle: "trigger-write audit stays on the owning device",
		cases: ["business-devices-do-not-cross-slots-or-art"],
	},
	{
		legacyTest:
			"two devices generating the same title at once run on their own slots, never touch each other's rows, and both decks settle",
		oracle: "handler call count",
		cases: [],
		residual: "Provider dispatch integration.",
	},
	{
		legacyTest:
			"a deck whose device's slots the database lost puts them back and starts",
		oracle: "slot recovery and cheap claim",
		cases: ["business-lost-slots-are-restored"],
	},
	{
		legacyTest:
			"a redraw draws the reader's description as a new run of the card's level 3 and replaces its art; a refusal keeps the art",
		oracle:
			"redraw state, first replacement, second-run count, failed-row outcome and retry",
		cases: [
			"business-redraw-starts-new-level3-run",
			"business-first-redraw-settles-and-replaces-art",
			"business-second-redraw-has-a-new-run",
			"business-redraw-replaces-art-and-preserves-on-refusal",
			"business-redraw-reopens-after-failure",
		],
	},
	{
		legacyTest:
			"a redraw draws the reader's description as a new run of the card's level 3 and replaces its art; a refusal keeps the art",
		oracle: "provider refusal preserves the prior served blob",
		cases: [],
		residual:
			"Provider/blob integration: a synthetic failed receipt takes the generic fallback-art branch, unlike the edge handler's provider failure.",
	},
	{
		legacyTest:
			"a redraw draws the reader's description as a new run of the card's level 3 and replaces its art; a refusal keeps the art",
		oracle:
			"provider prompt includes description and blob bytes produce distinct served URLs",
		cases: [],
		residual: "Provider/blob integration.",
	},
	{
		legacyTest: "a redraw is refused while the card's level 3 has not settled",
		oracle:
			"waiting level three retains settled redraw marker and guard rejects redraw UPDATE",
		cases: ["business-unsettled-level3-is-not-redraw-terminal"],
	},
	{
		legacyTest: "a curated deck takes no fan-out",
		oracle: "curated deck has no generated-art state and fan-out rejects it",
		cases: ["business-curated-deck-has-no-art"],
	},
	{
		legacyTest:
			"a deck's number counts its owner's decks alone, and a deck with no owner has none",
		oracle: "owner-local monotonic deck numbers",
		cases: ["business-deck-numbers-are-owner-local-and-monotonic"],
	},
	{
		legacyTest:
			"Cortex starts and completes generation from stored cards without a browser wake",
		oracle: "stored-card completion and idempotent repeated advance",
		cases: ["business-stored-cards-complete-without-browser-wake"],
	},
];
