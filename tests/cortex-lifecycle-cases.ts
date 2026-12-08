import type { CortexCase, SqlCaseStep } from "./cortex-cases.ts";

const device = "0123456789abcdef";
const translationTopic =
	'translation-deck :: [TRANSLATE:pt] :: {"name":"Pets","cards":[{"id":"cat","word":"Cat"}]}';
const longTopic = "Instrumentos Musicais :: " +
	"A detailed musical instrument on a white background. ".repeat(30);

const sql = (
	id: string,
	statement: string,
	params?: unknown[],
): SqlCaseStep => ({
	id,
	sql: statement,
	...(params === undefined ? {} : { params }),
});

const draft = (id: string, tier: "cheap" | "heavy" = "cheap") =>
	sql(
		`seed-${id}-${tier}`,
		`INSERT INTO generation_draft
      (id, topic, category, locale, region, card_count, status, set_id, details)
     VALUES ('${id}:draft-${tier}', '', '', 'en', '', 0, 'idle', '', '')`,
	);

const translationSeed = draft("1111111111111111");
const beginTranslation = sql(
	"begin-translation",
	`UPDATE generation_draft
      SET status = 'drafting', topic = $1, locale = 'pt', region = 'xlat-pt :: tx-1', card_count = 1
    WHERE id = '1111111111111111:draft-cheap'`,
	[translationTopic],
);

const translationRestart = sql(
	"restart-translation",
	`UPDATE generation_draft
      SET status = 'drafting', topic = $1, locale = 'pt', region = 'xlat-pt :: tx-2', card_count = 1
    WHERE id = '1111111111111111:draft-cheap'`,
	[translationTopic],
);

const captureTranslationRevision = sql(
	"capture-translation-revision",
	`CREATE TABLE cortex_lifecycle_revision_checkpoint (id text PRIMARY KEY, txid bigint NOT NULL);
   CREATE TABLE cortex_lifecycle_stale_writes (attempt text PRIMARY KEY, id text NOT NULL);
   INSERT INTO cortex_lifecycle_revision_checkpoint (id, txid)
   SELECT id, txid
     FROM generation_draft
    WHERE id = '1111111111111111:draft-cheap'`,
);

const commitTranslationAtCapturedRevision = sql(
	"commit-translation-at-captured-revision",
	`UPDATE generation_draft
      SET status = 'drafting', topic = $1, locale = 'pt', region = 'xlat-pt :: tx-1', card_count = 1
    WHERE id = '1111111111111111:draft-cheap'
      AND txid = (
        SELECT txid FROM cortex_lifecycle_revision_checkpoint
         WHERE id = '1111111111111111:draft-cheap'
      )`,
	[translationTopic],
);

const recordStaleTranslationWrite = (
	id: string,
	attempt: string,
	locale: string,
	region: string,
) =>
	sql(
		id,
		`WITH changed AS (
     UPDATE generation_draft
        SET status = 'drafting', topic = $1, locale = $2, region = $3, card_count = 1
      WHERE id = '1111111111111111:draft-cheap'
        AND txid = (
          SELECT txid FROM cortex_lifecycle_revision_checkpoint
           WHERE id = '1111111111111111:draft-cheap'
        )
      RETURNING id
   )
   INSERT INTO cortex_lifecycle_stale_writes (attempt, id)
   SELECT '${attempt}', id FROM changed`,
		[translationTopic, locale, region],
	);

const recordStaleTranslationSettlement = sql(
	"record-stale-translation-settlement",
	`WITH changed AS (
     UPDATE generation_draft
        SET status = 'idle', category = ''
      WHERE id = '1111111111111111:draft-cheap'
        AND txid = (
          SELECT txid FROM cortex_lifecycle_revision_checkpoint
           WHERE id = '1111111111111111:draft-cheap'
        )
      RETURNING id
   )
   INSERT INTO cortex_lifecycle_stale_writes (attempt, id)
   SELECT 'settlement', id FROM changed`,
);

const slotCases: CortexCase[] = (["cheap", "heavy"] as const).map((first) => ({
	id: `generation-provisions-slots-from-${first}`,
	seed: [
		sql(
			`insert-first-${first}-slot`,
			`INSERT INTO generation_draft
        (id, topic, category, locale, region, card_count, status, set_id, details)
       VALUES ('${device}:draft-${first}', 'kept', '', 'pt-BR', '', 0, 'idle', '', '')`,
		),
	],
	steps: [],
	requires: [],
	assertions: [{
		id: "both-slots-are-provisioned-once",
		cel: first === "cheap"
			? `
		rows.generation_draft.filter(d, d.id.startsWith("0123456789abcdef:draft-")).size() == 2 &&
		rows.generation_draft.exists(d, d.id == "0123456789abcdef:draft-cheap" && d.topic == "kept" && d.locale == "pt-BR" && d.status == "idle") &&
		rows.generation_draft.exists(d, d.id == "0123456789abcdef:draft-heavy" && d.topic == "" && d.locale == "pt-BR" && d.status == "idle")`
			: `
		rows.generation_draft.filter(d, d.id.startsWith("0123456789abcdef:draft-")).size() == 2 &&
		rows.generation_draft.exists(d, d.id == "0123456789abcdef:draft-cheap" && d.topic == "" && d.locale == "pt-BR" && d.status == "idle") &&
		rows.generation_draft.exists(d, d.id == "0123456789abcdef:draft-heavy" && d.topic == "kept" && d.locale == "pt-BR" && d.status == "idle")`,
	}],
}));

export const lifecycleCases: CortexCase[] = [
	...slotCases,
	{
		id: "card-set-provisions-durable-drafting-progress",
		seed: [],
		steps: [sql(
			"insert-card-set",
			`INSERT INTO card_set
        (id, name, category, locale, region, count, cover_emoji, device, audience_key)
       VALUES ('cortex-provisioned-deck', 'Frutas', '#01 · Frutas', 'pt-BR', 'Brasil', 3, '🍎', '${device}', 'diff_kids')`,
		)],
		requires: [],
		assertions: [{
			id: "inserted-card-set-has-durable-progress",
			cel:
				'rows.deck_progress.filter(p, p.id == "cortex-provisioned-deck" && p.run == "run-0" && p.status == "drafting").size() == 1',
		}],
	},
	{
		id: "raw-translation-start-queues-cheap-generation",
		seed: [translationSeed],
		steps: [beginTranslation],
		requires: [],
		assertions: [
			{
				id: "raw-translation-start-keeps-its-generation-state",
				cel:
					'rows.generation_draft.filter(d, d.id == "1111111111111111:draft-cheap" && d.status == "drafting" && d.set_id == "").size() == 1',
			},
			{
				id: "raw-translation-start-queues-its-exact-input",
				cel:
					'\n\t\trows.queue.filter(q, rows.effects.exists(e, e.row.id == "1111111111111111:draft-cheap" && q.effect_key == e.key)).size() == 1 && rows.effects.exists(e, e.row.id == "1111111111111111:draft-cheap" && e.effect == "smollm3-draft" && e.input.topic == "translation-deck :: [TRANSLATE:pt] :: {\\"name\\":\\"Pets\\",\\"cards\\":[{\\"id\\":\\"cat\\",\\"word\\":\\"Cat\\"}]}" && e.input.locale == "pt" && rows.queue.exists(q, q.effect_key == e.key))',
			},
		],
	},
	{
		id: "long-heavy-generation-uses-a-bounded-job-key",
		seed: [draft("2222222222222222", "heavy")],
		steps: [sql(
			"begin-long-heavy-generation",
			`UPDATE generation_draft
          SET status = 'illustrating', topic = $1, locale = 'pt-BR', region = 'run-1', card_count = 5
        WHERE id = '2222222222222222:draft-heavy'`,
			[longTopic],
		)],
		requires: [],
		assertions: [{
			id: "long-heavy-input-keeps-its-ledger-key-behind-a-digest-job-key",
			cel:
				'\n\t\trows.queue.filter(q, rows.effects.exists(e, e.row.id == "2222222222222222:draft-heavy" && q.effect_key == e.key)).size() == 1 && rows.effects.exists(e, e.row.id == "2222222222222222:draft-heavy" && e.input.topic == "Instrumentos Musicais :: A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. " && rows.queue.exists(q, q.effect_key == e.key && q.key.size() == 64))',
		}],
	},
	{
		id: "translation-first-attempt-commits-one-revision",
		seed: [translationSeed],
		steps: [
			captureTranslationRevision,
			commitTranslationAtCapturedRevision,
			recordStaleTranslationWrite(
				"reject-duplicate-translation-write",
				"duplicate",
				"pt",
				"xlat-pt :: tx-1",
			),
			recordStaleTranslationWrite(
				"reject-competing-translation-write",
				"competing",
				"es",
				"xlat-es :: tx-1",
			),
		],
		requires: [],
		assertions: [
			{
				id: "first-translation-commit-advances-its-revision-once",
				cel:
					'rows.generation_draft.exists(d, d.id == "1111111111111111:draft-cheap" && d.status == "drafting" && d.region == "xlat-pt :: tx-1") && rows.draft_revisions.exists(d, d.id == "1111111111111111:draft-cheap" && rows.cortex_lifecycle_revision_checkpoint.exists(c, c.id == d.id && d.revision != c.txid))',
			},
			{
				id: "duplicate-and-competing-translation-writes-update-no-rows",
				cel: "rows.cortex_lifecycle_stale_writes.size() == 0",
			},
			{
				id: "first-translation-attempt-has-one-pending-receipt",
				cel:
					'rows.effects.filter(e, e.row.id == "1111111111111111:draft-cheap").size() == 1 && rows.effects.exists(e, e.row.id == "1111111111111111:draft-cheap" && e.outcome == null) && rows.generation_draft.exists(d, d.id == "1111111111111111:draft-cheap" && d.status == "drafting" && d.region == "xlat-pt :: tx-1")',
			},
		],
	},
	{
		id: "translation-failure-captures-the-settlement-revision",
		seed: [translationSeed],
		steps: [
			beginTranslation,
			{
				id: "fail-first-translation",
				effect: "smollm3-draft",
				selector: { row: { id: "1111111111111111:draft-cheap" } },
				kind: "failed",
				data: "refused",
			},
			captureTranslationRevision,
		],
		requires: [{
			machine: "GenerationMachine",
			state: "drafting",
			key: "invoke:error",
			to: "failed",
		}],
		assertions: [{
			id: "failed-translation-revision-is-checkpointed",
			cel:
				'rows.generation_draft.exists(d, d.id == "1111111111111111:draft-cheap" && d.status == "failed") && rows.draft_revisions.exists(d, d.id == "1111111111111111:draft-cheap" && rows.cortex_lifecycle_revision_checkpoint.exists(c, c.id == d.id && d.revision == c.txid))',
		}],
	},
	{
		id: "translation-restart-uses-a-new-region",
		seed: [translationSeed],
		steps: [
			beginTranslation,
			{
				id: "fail-first-translation",
				effect: "smollm3-draft",
				selector: { row: { id: "1111111111111111:draft-cheap" } },
				kind: "failed",
				data: "refused",
			},
			captureTranslationRevision,
			sql(
				"reset-failed-translation",
				`UPDATE generation_draft
            SET status = 'idle', topic = '', region = '', category = ''
          WHERE id = '1111111111111111:draft-cheap'`,
			),
			translationRestart,
			recordStaleTranslationSettlement,
		],
		requires: [
			{
				machine: "GenerationMachine",
				state: "drafting",
				key: "invoke:error",
				to: "failed",
			},
		],
		assertions: [
			{
				id: "translation-restart-keeps-the-topic-and-uses-a-new-region",
				cel:
					'rows.generation_draft.exists(d, d.id == "1111111111111111:draft-cheap" && d.status == "drafting" && d.topic == "translation-deck :: [TRANSLATE:pt] :: {\\"name\\":\\"Pets\\",\\"cards\\":[{\\"id\\":\\"cat\\",\\"word\\":\\"Cat\\"}]}" && d.region == "xlat-pt :: tx-2")',
			},
			{
				id: "stale-translation-settlement-updates-no-rows",
				cel:
					'rows.cortex_lifecycle_stale_writes.filter(w, w.attempt == "settlement").size() == 0',
			},
			{
				id: "translation-restart-has-two-committed-receipts",
				cel:
					'\n\t\trows.effects.filter(e, e.row.id == "1111111111111111:draft-cheap").size() == 2 &&\n\t\trows.effects.filter(e, e.row.id == "1111111111111111:draft-cheap" && e.input.region == "xlat-pt :: tx-1").size() == 1 &&\n\t\trows.effects.filter(e, e.row.id == "1111111111111111:draft-cheap" && e.input.region == "xlat-pt :: tx-2").size() == 1 &&\n\t\trows.effects.filter(e, e.row.id == "1111111111111111:draft-cheap" && e.outcome == null).size() == 1',
			},
		],
	},
];

export const lifecycleLegacyAssertionCases = {
	"generation-lifecycle": {
		"either first draft slot provisions exactly one cheap and heavy slot after insertion":
			[
				"generation-provisions-slots-from-cheap:both-slots-are-provisioned-once",
				"generation-provisions-slots-from-heavy:both-slots-are-provisioned-once",
			],
		"CardSet insertion provisions its initial durable progress without a browser write":
			[
				"card-set-provisions-durable-drafting-progress:inserted-card-set-has-durable-progress",
			],
		"raw translation start reaches the generation actor beside guarded facts.text transitions":
			[
				"raw-translation-start-queues-cheap-generation:raw-translation-start-keeps-its-generation-state",
				"raw-translation-start-queues-cheap-generation:raw-translation-start-queues-its-exact-input",
			],
	},
	"effect-queue": {
		"long heavy-text topics enqueue with bounded keys and intact ledger inputs":
			[
				"long-heavy-generation-uses-a-bounded-job-key:long-heavy-input-keeps-its-ledger-key-behind-a-digest-job-key",
			],
		"translation attempts share a committed revision and survive region resets":
			[
				"translation-first-attempt-commits-one-revision:first-translation-commit-advances-its-revision-once",
				"translation-first-attempt-commits-one-revision:duplicate-and-competing-translation-writes-update-no-rows",
				"translation-first-attempt-commits-one-revision:first-translation-attempt-has-one-pending-receipt",
				"translation-failure-captures-the-settlement-revision:failed-translation-revision-is-checkpointed",
				"translation-restart-uses-a-new-region:translation-restart-keeps-the-topic-and-uses-a-new-region",
				"translation-restart-uses-a-new-region:stale-translation-settlement-updates-no-rows",
				"translation-restart-uses-a-new-region:translation-restart-has-two-committed-receipts",
			],
	},
} as const;

export const lifecycleLegacyResiduals = {
	"effect-queue": {
		"long heavy-text topics enqueue with bounded keys and intact ledger inputs":
			[
				"The pre-bounded-key migration rejection requires a pre-migration fixture; this database port covers the deployed bounded behavior.",
			],
		"translation attempts share a committed revision and survive region resets":
			[
				"The play_select handler invocation and its client-side request construction remain handler coverage; this database port covers the persisted revision protocol.",
			],
	},
} as const;
