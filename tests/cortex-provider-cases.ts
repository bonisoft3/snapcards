import type { CortexCase, SqlCaseStep } from "./cortex-cases.ts";
import { businessCases } from "./cortex-business-cases.ts";
import type { ProviderStep } from "./cortex-provider.ts";

const png =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const moon =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const moonReseeded =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==";
const words = ["Caju", "Goiaba", "Manga"];
const cardsJson = JSON.stringify(words.map((word) => ({ word, emoji: "🍎" })));

const sql = (id: string, statement: string): SqlCaseStep => ({
	id,
	sql: statement,
});

function seedOf(id: string) {
	const source = businessCases.find((candidate) => candidate.id === id);
	if (!source) throw new Error(`missing shared business case ${id}`);
	return structuredClone(source.seed);
}

const baseSeed = () => seedOf("business-levels-complete-on-real-receipts");
const twoDeviceSeed = () =>
	seedOf("business-devices-do-not-cross-slots-or-art");

const texts = {
	"smollm3-draft": { done: { topic: "frutas", cards_json: cardsJson } },
	"heavy-draft": { done: { topic: "frutas", cards_json: cardsJson } },
};

const completeProvider: ProviderStep = {
	id: "provider-completes-business-deck",
	provider: {
		texts,
		images: [],
		defaultImage: png,
		maxPasses: 4,
		maxDispatches: 8,
	},
};

const faultProvider: ProviderStep = {
	id: "provider-refuses-goiaba-and-retries-cheap-manga",
	provider: {
		texts,
		images: [
			{
				match: "cheap Goiaba",
				answers: [{ error: "8007: Input prompt contains NSFW content." }],
			},
			{
				match: "heavy Goiaba",
				answers: [{ error: "8007: Input prompt contains NSFW content." }],
			},
			{
				match: "cheap Manga",
				answers: [{
					error: "3040: Capacity temporarily exceeded, please try again.",
				}, png],
			},
		],
		defaultImage: png,
		maxPasses: 5,
		maxDispatches: 9,
	},
};

const unknownProvider: ProviderStep = {
	id: "provider-exhausts-heavy-capacity-retries",
	provider: {
		texts: {
			"smollm3-draft": {
				failed: { status: 400, topic: "frutas", detail: "refused" },
			},
			"heavy-draft": { done: { topic: "frutas", cards_json: cardsJson } },
		},
		images: words.map((word) => ({
			match: `heavy ${word}`,
			answers: Array.from(
				{ length: 5 },
				() => ({
					error: "3040: Capacity temporarily exceeded, please try again.",
				}),
			),
		})),
		defaultImage: png,
		maxPasses: 8,
		maxDispatches: 17,
	},
};

const twoDeviceProvider: ProviderStep = {
	id: "provider-completes-two-device-decks",
	provider: {
		texts,
		images: [],
		defaultImage: png,
		maxPasses: 5,
		maxDispatches: 16,
	},
};

const firstRedrawProvider: ProviderStep = {
	id: "provider-draws-first-redraw",
	provider: {
		texts: {},
		images: [{ match: "Um caju ao luar", answers: [moon] }],
		defaultImage: png,
		maxPasses: 1,
		maxDispatches: 1,
	},
};

const secondRedrawProvider: ProviderStep = {
	id: "provider-draws-second-redraw",
	provider: {
		texts: {},
		images: [{ match: "Um caju ao luar", answers: [moonReseeded] }],
		defaultImage: png,
		maxPasses: 1,
		maxDispatches: 1,
	},
};

const refusedRedrawProvider: ProviderStep = {
	id: "provider-refuses-redraw",
	provider: {
		texts: {},
		images: [{
			match: "NSFW caju",
			answers: [{ error: "8007: Input prompt contains NSFW content." }],
		}],
		defaultImage: png,
		maxPasses: 1,
		maxDispatches: 1,
	},
};

const count = (id: string) => sql(id, "SELECT snapcards_count_art()");

export const providerCases: CortexCase[] = [
	{
		id: "provider-completes-six-images-with-tier-models-and-blobs",
		seed: baseSeed(),
		steps: [completeProvider, count("count-provider-complete")],
		requires: [],
		assertions: [
			{
				id: "six-image-calls-use-workers-ai-and-gemini-square",
				cel:
					'\n\t\trows.provider_calls.filter(c, c.step_id == "provider-completes-business-deck" && c.tier == "cheap").size() == 3 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-completes-business-deck" && c.tier == "cheap").all(c, c.model == "@cf/black-forest-labs/flux-1-schnell" && (!has(c.options.guidance) || c.options.guidance == null) && (!has(c.options.aspectRatio) || c.options.aspectRatio == null)) &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-completes-business-deck" && c.tier == "heavy").size() == 3 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-completes-business-deck" && c.tier == "heavy").all(c, c.model == "gemini-3.1-flash-lite-image" && (!has(c.options.guidance) || c.options.guidance == null) && c.options.aspectRatio == "1:1")',
			},
			{
				id: "served-card-backs-name-persisted-provider-blobs",
				cel:
					'\n\t\trows.flashcard.filter(f, f.set_id == "business-deck").size() == 3 &&\n\t\trows.flashcard.filter(f, f.set_id == "business-deck").all(f, rows.provider_blobs.exists(b, f.back == "/img/insecure/plain/s3://machine-test-provider/" + b.key))',
			},
			{
				id: "success-provider-makes-six-image-calls",
				cel:
					'rows.provider_calls.filter(c, c.step_id == "provider-completes-business-deck" && (c.tier == "cheap" || c.tier == "heavy")).size() == 6',
			},
			{
				id: "six-image-effects-complete-the-deck",
				cel:
					'\n\t\trows.deck_level.filter(l, l.set_id == "business-deck").size() == 2 &&\n\t\trows.deck_level.exists(l, l.set_id == "business-deck" && l.level == 2 && l.drawn == 3 && l.status == "complete") &&\n\t\trows.deck_level.exists(l, l.set_id == "business-deck" && l.level == 3 && l.drawn == 3 && l.status == "complete")',
			},
		],
	},
	{
		id: "provider-refusal-is-local-and-capacity-retries-one-card",
		seed: baseSeed(),
		steps: [faultProvider, count("count-provider-faults")],
		requires: [],
		assertions: [
			{
				id: "goiaba-is-the-only-refused-card-at-both-levels",
				cel:
					'\n\t\trows.card_art.filter(a, a.set_id == "business-deck").size() == 6 &&\n\t\trows.card_art.exists(a, a.id == "business-deck-1:2" && a.status == "drawn") && rows.card_art.exists(a, a.id == "business-deck-1:3" && a.status == "drawn") &&\n\t\trows.card_art.exists(a, a.id == "business-deck-2:2" && a.status == "failed") && rows.card_art.exists(a, a.id == "business-deck-2:3" && a.status == "failed") &&\n\t\trows.card_art.exists(a, a.id == "business-deck-3:2" && a.status == "drawn") && rows.card_art.exists(a, a.id == "business-deck-3:3" && a.status == "drawn")',
			},
			{
				id: "cheap-manga-consumes-capacity-then-success-script-answers",
				cel:
					'\n\t\trows.provider_counters.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga").size() == 3 &&\n\t\trows.provider_counters.exists(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.rule_position == 1 && c.consumed == 1) &&\n\t\trows.provider_counters.exists(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.rule_position == 2 && c.consumed == 1) &&\n\t\trows.provider_counters.exists(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.rule_position == 3 && c.consumed == 2)',
			},
			{
				id: "provider-prompt-tiers-and-words-match-the-per-card-retry-history",
				cel:
					'\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && (c.tier == "cheap" || c.tier == "heavy")).size() == 7 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "cheap" && c.prompt.contains("Caju")).size() == 1 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "cheap" && !c.prompt.contains("Caju") && c.prompt.contains("Goiaba")).size() == 1 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "cheap" && !c.prompt.contains("Caju") && !c.prompt.contains("Goiaba") && c.prompt.contains("Manga")).size() == 2 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "heavy" && c.prompt.contains("Caju")).size() == 1 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "heavy" && !c.prompt.contains("Caju") && c.prompt.contains("Goiaba")).size() == 1 &&\n\t\trows.provider_calls.filter(c, c.step_id == "provider-refuses-goiaba-and-retries-cheap-manga" && c.tier == "heavy" && !c.prompt.contains("Caju") && !c.prompt.contains("Goiaba") && c.prompt.contains("Manga")).size() == 1',
			},
			{
				id: "refused-cards-keep-the-provider-8007-detail",
				cel:
					'\n\t\trows.art_detail_codes.filter(a, a.set_id == "business-deck" && a.status == "failed").size() == 2 &&\n\t\trows.art_detail_codes.exists(a, a.id == "business-deck-2:2" && a.set_id == "business-deck" && a.status == "failed" && a.code == "8007") && rows.art_detail_codes.exists(a, a.id == "business-deck-2:3" && a.set_id == "business-deck" && a.status == "failed" && a.code == "8007")',
			},
			{
				id: "nonrefused-cards-serve-provider-blobs-and-refusals-use-tier-none",
				cel:
					'\n\t\trows.card_art.filter(a, a.set_id == "business-deck" && a.status == "drawn" && rows.flashcard.exists(f, f.id == a.card_id && rows.provider_blobs.exists(b, f.back == "/img/insecure/plain/s3://machine-test-provider/" + b.key))).size() == 4 &&\n\t\trows.card_art.filter(a, a.set_id == "business-deck" && a.status == "failed" && rows.flashcard.exists(f, f.id == a.card_id && f.back.contains("data-tier%3D%22tier-none%22"))).size() == 2',
			},
			{
				id: "faulted-provider-path-settles-the-deck-partial",
				cel:
					'rows.deck_progress.filter(p, p.id == "business-deck" && p.status == "partial").size() == 1',
			},
		],
	},
	{
		id: "provider-runs-heavy-capacity-through-five-attempts",
		seed: baseSeed(),
		steps: [unknownProvider, count("count-provider-unknown")],
		requires: [],
		assertions: [
			{
				id: "each-heavy-image-rule-is-consumed-five-times",
				cel:
					'\n\t\trows.provider_counters.filter(c, c.step_id == "provider-exhausts-heavy-capacity-retries").size() == 3 &&\n\t\trows.provider_counters.filter(c, c.step_id == "provider-exhausts-heavy-capacity-retries").all(c, c.consumed == 5 && (c.rule_position == 1 || c.rule_position == 2 || c.rule_position == 3))',
			},
			{
				id: "five-attempt-capacity-exhaustion-settles-heavy-art-unknown",
				cel:
					'rows.card_art.filter(a, a.set_id == "business-deck" && a.level == 3).size() == 3 && rows.card_art.filter(a, a.set_id == "business-deck" && a.level == 3).all(a, a.status == "unknown")',
			},
			{
				id: "provider-exhaustion-fails-the-deck",
				cel:
					'rows.deck_progress.filter(p, p.id == "business-deck" && p.status == "failed").size() == 1',
			},
		],
	},
	{
		id: "provider-keeps-two-devices-on-their-own-calls",
		seed: twoDeviceSeed(),
		steps: [twoDeviceProvider, count("count-two-device-provider")],
		requires: [],
		assertions: [
			{
				id: "two-devices-receive-their-own-cheap-and-heavy-text-effects",
				cel:
					'\n\t\trows.effects.filter(e, (e.effect == "smollm3-draft" || e.effect == "heavy-draft") && (e.row.id == "0123456789abcdef:draft-cheap" || e.row.id == "0123456789abcdef:draft-heavy" || e.row.id == "fedcba9876543210:draft-cheap" || e.row.id == "fedcba9876543210:draft-heavy")).size() == 4 &&\n\t\trows.effects.exists(e, e.effect == "smollm3-draft" && e.row.id == "0123456789abcdef:draft-cheap") && rows.effects.exists(e, e.effect == "heavy-draft" && e.row.id == "0123456789abcdef:draft-heavy") &&\n\t\trows.effects.exists(e, e.effect == "smollm3-draft" && e.row.id == "fedcba9876543210:draft-cheap") && rows.effects.exists(e, e.effect == "heavy-draft" && e.row.id == "fedcba9876543210:draft-heavy")',
			},
			{
				id: "two-device-provider-dispatches-twelve-images",
				cel:
					'rows.provider_calls.filter(c, c.step_id == "provider-completes-two-device-decks" && c.tier == "cheap").size() == 6 && rows.provider_calls.filter(c, c.step_id == "provider-completes-two-device-decks" && c.tier == "heavy").size() == 6',
			},
			{
				id: "both-device-decks-settle-complete",
				cel:
					'\n\t\trows.deck_level.filter(l, l.set_id == "business-deck" || l.set_id == "business-other").size() == 4 &&\n\t\t["business-deck", "business-other"].all(id, [2, 3].all(level, rows.deck_level.exists(l, l.set_id == id && l.level == level && l.status == "complete")))',
			},
		],
	},
	{
		id: "provider-first-redraw-replaces-the-served-blob",
		seed: baseSeed(),
		steps: [
			completeProvider,
			sql(
				"capture-initial-redraw-blob",
				"CREATE TABLE machine_test.provider_redraw_blobs (stage text PRIMARY KEY, back text NOT NULL); INSERT INTO machine_test.provider_redraw_blobs SELECT 'initial', back FROM flashcard WHERE id='business-deck-1'",
			),
			sql(
				"request-first-provider-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			firstRedrawProvider,
			sql(
				"capture-first-redraw-blob",
				"INSERT INTO machine_test.provider_redraw_blobs SELECT 'first', back FROM flashcard WHERE id='business-deck-1'",
			),
		],
		requires: [],
		assertions: [
			{
				id: "description-reaches-the-heavy-provider-prompt",
				cel:
					'rows.provider_calls.filter(c, c.step_id == "provider-draws-first-redraw" && c.tier == "heavy" && c.prompt.contains(": Um caju ao luar. Context:")).size() == 1',
			},
			{
				id: "first-redraw-uses-a-different-persisted-blob",
				cel:
					'\n\t\trows.provider_redraw_blobs.filter(b, b.stage == "initial" || b.stage == "first").size() == 2 &&\n\t\trows.provider_redraw_blobs.exists(a, a.stage == "initial" && rows.provider_redraw_blobs.exists(b, b.stage == "first" && a.back != b.back))',
			},
			{
				id: "first-redraw-draws-and-settles-the-reader-command",
				cel:
					'rows.card_art.exists(a, a.id == "business-deck-1:3" && a.status == "drawn") && rows.flashcard.exists(f, f.id == "business-deck-1" && f.redraw == "settled")',
			},
		],
	},
	{
		id: "provider-second-redraw-changes-blob-and-refusal-retains-it",
		seed: baseSeed(),
		steps: [
			completeProvider,
			sql(
				"capture-initial-redraw-blob",
				"CREATE TABLE machine_test.provider_redraw_blobs (stage text PRIMARY KEY, back text NOT NULL); INSERT INTO machine_test.provider_redraw_blobs SELECT 'initial', back FROM flashcard WHERE id='business-deck-1'",
			),
			sql(
				"request-first-provider-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			firstRedrawProvider,
			sql(
				"capture-first-redraw-blob",
				"INSERT INTO machine_test.provider_redraw_blobs SELECT 'first', back FROM flashcard WHERE id='business-deck-1'",
			),
			sql(
				"request-second-provider-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
			secondRedrawProvider,
			sql(
				"capture-second-redraw-blob",
				"INSERT INTO machine_test.provider_redraw_blobs SELECT 'second', back FROM flashcard WHERE id='business-deck-1'",
			),
			sql(
				"request-refused-provider-redraw",
				"UPDATE flashcard SET description='NSFW caju', redraw='drawing' WHERE id='business-deck-1'",
			),
			refusedRedrawProvider,
			sql(
				"capture-refused-provider-redraw",
				"CREATE TABLE machine_test.provider_refused_redraw AS SELECT a.status, f.back FROM card_art a JOIN flashcard f ON f.id=a.card_id WHERE a.id='business-deck-1:3'",
			),
			sql(
				"request-next-provider-redraw",
				"UPDATE flashcard SET description='Um caju ao luar', redraw='drawing' WHERE id='business-deck-1'",
			),
		],
		requires: [],
		assertions: [
			{
				id: "each-successful-redraw-has-a-new-served-blob",
				cel:
					'\n\t\trows.provider_redraw_blobs.size() == 3 &&\n\t\trows.provider_redraw_blobs.exists(a, a.stage == "initial" && rows.provider_redraw_blobs.exists(b, b.stage == "first" && a.back != b.back) && rows.provider_redraw_blobs.exists(c, c.stage == "second" && a.back != c.back)) &&\n\t\trows.provider_redraw_blobs.exists(a, a.stage == "first" && rows.provider_redraw_blobs.exists(b, b.stage == "second" && a.back != b.back))',
			},
			{
				id: "refused-redraw-keeps-the-last-served-blob",
				cel:
					'rows.provider_refused_redraw.size() == 1 && rows.provider_refused_redraw.exists(a, a.status == "failed" && rows.provider_redraw_blobs.exists(b, b.stage == "second" && a.back == b.back))',
			},
			{
				id: "every-captured-redraw-url-names-a-persisted-provider-blob",
				cel:
					'rows.provider_redraw_blobs.size() == 3 && rows.provider_redraw_blobs.all(r, rows.provider_blobs.exists(b, r.back == "/img/insecure/plain/s3://machine-test-provider/" + b.key))',
			},
			{
				id: "failed-redraw-opens-a-new-pending-reader-request",
				cel:
					'rows.card_art.exists(a, a.id == "business-deck-1:3" && a.status == "pending") && rows.flashcard.exists(f, f.id == "business-deck-1" && f.redraw == "drawing")',
			},
		],
	},
];

export const legacyProviderObligations = {
	"a refused card fails alone, a capacity retry re-runs only its own card, and the deck settles partial":
		[
			"provider-refusal-is-local-and-capacity-retries-one-card:goiaba-is-the-only-refused-card-at-both-levels",
			"provider-refusal-is-local-and-capacity-retries-one-card:cheap-manga-consumes-capacity-then-success-script-answers",
			"provider-refusal-is-local-and-capacity-retries-one-card:provider-prompt-tiers-and-words-match-the-per-card-retry-history",
			"provider-refusal-is-local-and-capacity-retries-one-card:refused-cards-keep-the-provider-8007-detail",
			"provider-refusal-is-local-and-capacity-retries-one-card:nonrefused-cards-serve-provider-blobs-and-refusals-use-tier-none",
		],
	"a card's level 3 starts when its own level 2 settles, and every card drawn settles the deck done":
		[
			"provider-completes-six-images-with-tier-models-and-blobs:six-image-calls-use-workers-ai-and-gemini-square",
			"provider-completes-six-images-with-tier-models-and-blobs:served-card-backs-name-persisted-provider-blobs",
		],
	"a refused text fails its level's cards, attempts run out as unknown, and a deck nothing drew settles failed":
		[
			"provider-runs-heavy-capacity-through-five-attempts:each-heavy-image-rule-is-consumed-five-times",
			"provider-runs-heavy-capacity-through-five-attempts:five-attempt-capacity-exhaustion-settles-heavy-art-unknown",
		],
	"deck-advance starts the cheap text once every card reached the server and the heavy text as the cheap one settles":
		[
			"provider-completes-six-images-with-tier-models-and-blobs:success-provider-makes-six-image-calls",
			"provider-completes-six-images-with-tier-models-and-blobs:six-image-effects-complete-the-deck",
		],
	"two devices generating the same title at once run on their own slots, never touch each other's rows, and both decks settle":
		[
			"provider-keeps-two-devices-on-their-own-calls:two-devices-receive-their-own-cheap-and-heavy-text-effects",
			"provider-keeps-two-devices-on-their-own-calls:two-device-provider-dispatches-twelve-images",
		],
	"a redraw draws the reader's description as a new run of the card's level 3 and replaces its art; a refusal keeps the art":
		[
			"provider-first-redraw-replaces-the-served-blob:description-reaches-the-heavy-provider-prompt",
			"provider-first-redraw-replaces-the-served-blob:first-redraw-draws-and-settles-the-reader-command",
			"provider-second-redraw-changes-blob-and-refusal-retains-it:each-successful-redraw-has-a-new-served-blob",
			"provider-second-redraw-changes-blob-and-refusal-retains-it:refused-redraw-keeps-the-last-served-blob",
			"provider-second-redraw-changes-blob-and-refusal-retains-it:every-captured-redraw-url-names-a-persisted-provider-blob",
			"provider-second-redraw-changes-blob-and-refusal-retains-it:failed-redraw-opens-a-new-pending-reader-request",
		],
} as const;
