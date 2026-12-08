import type { CortexCase, CortexOracle } from "./cortex-cases.ts";
import { businessCases } from "./cortex-business-cases.ts";
import { lifecycleCases } from "./cortex-lifecycle-cases.ts";
import { providerCases } from "./cortex-provider-cases.ts";

const expectations: Readonly<
	Record<string, readonly { id: string; assertions: readonly CortexOracle[] }[]>
> = {
	"business": [
		{
			"id": "business-rewrite-clears-translations",
			"assertions": [
				{
					"id": "translations-cleared",
					"sql":
						"SELECT (SELECT count(*)::integer FROM deck_translation WHERE set_id='business-deck') AS decks, (SELECT count(*)::integer FROM card_translation WHERE set_id='business-deck') AS cards",
					"expected": [
						{
							"decks": 0,
							"cards": 0,
						},
					],
				},
				{
					"id": "words-replaced-without-descriptions",
					"sql":
						"SELECT front, description FROM flashcard WHERE set_id='business-deck' ORDER BY id",
					"expected": [
						{
							"front": "Caju",
							"description": "",
						},
						{
							"front": "Goiaba",
							"description": "",
						},
						{
							"front": "Manga",
							"description": "",
						},
					],
				},
			],
		},
		{
			"id": "business-refused-card-settles-partial",
			"assertions": [
				{
					"id": "failed-cards-are-local",
					"sql":
						"SELECT id, status, CASE WHEN status='failed' THEN detail::jsonb->>'code' END AS code FROM card_art WHERE set_id='business-deck' ORDER BY id",
					"expected": [
						{
							"id": "business-deck-1:2",
							"status": "drawn",
							"code": null,
						},
						{
							"id": "business-deck-1:3",
							"status": "drawn",
							"code": null,
						},
						{
							"id": "business-deck-2:2",
							"status": "failed",
							"code": "8007",
						},
						{
							"id": "business-deck-2:3",
							"status": "failed",
							"code": "8007",
						},
						{
							"id": "business-deck-3:2",
							"status": "drawn",
							"code": null,
						},
						{
							"id": "business-deck-3:3",
							"status": "drawn",
							"code": null,
						},
					],
				},
				{
					"id": "levels-and-deck-are-partial",
					"sql":
						"SELECT level, run, drawn, failed, status FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"run": "run-1",
							"drawn": 2,
							"failed": 1,
							"status": "partial",
						},
						{
							"level": 3,
							"run": "run-1",
							"drawn": 2,
							"failed": 1,
							"status": "partial",
						},
					],
				},
				{
					"id": "progress-is-partial",
					"sql":
						"SELECT run, status FROM deck_progress WHERE id='business-deck'",
					"expected": [
						{
							"run": "run-1",
							"status": "partial",
						},
					],
				},
			],
		},
		{
			"id": "business-level3-waits-before-level2-settles",
			"assertions": [
				{
					"id": "fanout-orders-levels",
					"sql":
						"SELECT id, status FROM card_art WHERE set_id='business-deck' ORDER BY id",
					"expected": [
						{
							"id": "business-deck-1:2",
							"status": "pending",
						},
						{
							"id": "business-deck-1:3",
							"status": "waiting",
						},
						{
							"id": "business-deck-2:2",
							"status": "pending",
						},
						{
							"id": "business-deck-2:3",
							"status": "waiting",
						},
						{
							"id": "business-deck-3:2",
							"status": "pending",
						},
						{
							"id": "business-deck-3:3",
							"status": "waiting",
						},
					],
				},
			],
		},
		{
			"id": "business-levels-complete-on-real-receipts",
			"assertions": [
				{
					"id": "all-levels-complete",
					"sql":
						"SELECT level, drawn, status FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"drawn": 3,
							"status": "complete",
						},
						{
							"level": 3,
							"drawn": 3,
							"status": "complete",
						},
					],
				},
				{
					"id": "deck-progress-done",
					"sql":
						"SELECT run, status FROM deck_progress WHERE id='business-deck'",
					"expected": [
						{
							"run": "run-1",
							"status": "done",
						},
					],
				},
				{
					"id": "one-image-effect-per-card-level",
					"sql":
						"SELECT count(*)::integer AS images FROM airlock.external_effect_ledger WHERE effect='illustrate-card'",
					"expected": [
						{
							"images": 6,
						},
					],
				},
				{
					"id": "duplicate-fanout-keeps-drawn-level2",
					"sql":
						"SELECT status FROM card_art WHERE set_id='business-deck' AND level=2 ORDER BY id",
					"expected": [
						{
							"status": "drawn",
						},
						{
							"status": "drawn",
						},
						{
							"status": "drawn",
						},
					],
				},
			],
		},
		{
			"id": "business-refused-text-and-unknown-art-fail-deck",
			"assertions": [
				{
					"id": "unknown-images-materialize",
					"sql":
						"SELECT status FROM card_art WHERE set_id='business-deck' AND level=3 ORDER BY id",
					"expected": [
						{
							"status": "unknown",
						},
						{
							"status": "unknown",
						},
						{
							"status": "unknown",
						},
					],
				},
				{
					"id": "nothing-drawn-fails-levels",
					"sql":
						"SELECT level, unknown, status FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"unknown": 0,
							"status": "failed",
						},
						{
							"level": 3,
							"unknown": 3,
							"status": "failed",
						},
					],
				},
				{
					"id": "nothing-drawn-fails-deck",
					"sql": "SELECT status FROM deck_progress WHERE id='business-deck'",
					"expected": [
						{
							"status": "failed",
						},
					],
				},
			],
		},
		{
			"id": "business-count-closes-facts-before-nested-write",
			"assertions": [
				{
					"id": "count-remains-correct",
					"sql":
						"SELECT level, total FROM deck_level WHERE set_id='business-deck'",
					"expected": [
						{
							"level": 2,
							"total": 3,
						},
					],
				},
				{
					"id": "nested-write-observes-every-art",
					"sql":
						"SELECT bool_and(detail LIKE '%x') AS wrote_every_row FROM card_art WHERE set_id='business-deck'",
					"expected": [
						{
							"wrote_every_row": true,
						},
					],
				},
			],
		},
		{
			"id": "business-deleted-card-recounts-without-extra-write",
			"assertions": [
				{
					"id": "deleted-card-leaves-two-drawn",
					"sql":
						"SELECT level, total, drawn FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"total": 2,
							"drawn": 2,
						},
						{
							"level": 3,
							"total": 2,
							"drawn": 2,
						},
					],
				},
				{
					"id": "deleted-card-art-goes",
					"sql":
						"SELECT id FROM card_art WHERE set_id='business-deck' ORDER BY id",
					"expected": [
						{
							"id": "business-deck-1:2",
						},
						{
							"id": "business-deck-1:3",
						},
						{
							"id": "business-deck-3:2",
						},
						{
							"id": "business-deck-3:3",
						},
					],
				},
				{
					"id": "stable-count-does-not-write",
					"sql":
						"SELECT bool_and(level.txid=before.txid) AS unchanged FROM deck_level level JOIN machine_test.business_count_txid before USING (id)",
					"expected": [
						{
							"unchanged": true,
						},
					],
				},
			],
		},
		{
			"id": "business-advance-waits-for-last-card",
			"assertions": [
				{
					"id": "short-deck-does-not-claim-cheap-slot",
					"sql":
						"SELECT status FROM generation_draft WHERE id='0123456789abcdef:draft-cheap'",
					"expected": [
						{
							"status": "idle",
						},
					],
				},
			],
		},
		{
			"id": "business-advance-claims-on-last-card-once",
			"assertions": [
				{
					"id": "cheap-slot-copies-deck-facts",
					"sql":
						"SELECT status, topic, details, set_id, region, card_count FROM generation_draft WHERE id='0123456789abcdef:draft-cheap'",
					"expected": [
						{
							"status": "drafting",
							"topic": "frutas",
							"details": "só do cerrado",
							"set_id": "business-deck",
							"region": "Brasil :: run-1",
							"card_count": 3,
						},
					],
				},
				{
					"id": "cheap-effect-is-not-duplicated",
					"sql":
						"SELECT count(*)::integer AS effects FROM airlock.external_effect_ledger WHERE effect='smollm3-draft'",
					"expected": [
						{
							"effects": 1,
						},
					],
				},
			],
		},
		{
			"id": "business-heavy-slot-copies-deck-facts",
			"assertions": [
				{
					"id": "heavy-slot-copies-details-and-run",
					"sql":
						"SELECT details, region FROM generation_draft WHERE id='0123456789abcdef:draft-heavy'",
					"expected": [
						{
							"details": "só do cerrado",
							"region": "Brasil :: run-1",
						},
					],
				},
			],
		},
		{
			"id": "business-heavy-slot-keeps-waiting-deck-out",
			"assertions": [
				{
					"id": "occupying-heavy-slot-is-not-displaced",
					"sql":
						"SELECT status, set_id, region FROM generation_draft WHERE id='0123456789abcdef:draft-heavy'",
					"expected": [
						{
							"status": "illustrating",
							"set_id": "business-occupying",
							"region": "Brasil :: run-1",
						},
					],
				},
			],
		},
		{
			"id": "business-heavy-slot-claims-waiting-deck-after-receipt",
			"assertions": [
				{
					"id": "released-heavy-slot-claims-waiting-deck",
					"sql":
						"SELECT status, set_id, region FROM generation_draft WHERE id='0123456789abcdef:draft-heavy'",
					"expected": [
						{
							"status": "illustrating",
							"set_id": "business-deck",
							"region": "Brasil :: run-2",
						},
					],
				},
			],
		},
		{
			"id": "business-devices-do-not-cross-slots-or-art",
			"assertions": [
				{
					"id": "both-devices-have-two-text-effects",
					"sql":
						"SELECT count(*)::integer AS effects FROM airlock.external_effect_ledger WHERE effect IN ('smollm3-draft','heavy-draft')",
					"expected": [
						{
							"effects": 4,
						},
					],
				},
				{
					"id": "both-devices-complete-their-levels",
					"sql":
						"SELECT set_id, level, drawn, status FROM deck_level WHERE set_id IN ('business-deck','business-other') ORDER BY set_id, level",
					"expected": [
						{
							"set_id": "business-deck",
							"level": 2,
							"drawn": 3,
							"status": "complete",
						},
						{
							"set_id": "business-deck",
							"level": 3,
							"drawn": 3,
							"status": "complete",
						},
						{
							"set_id": "business-other",
							"level": 2,
							"drawn": 3,
							"status": "complete",
						},
						{
							"set_id": "business-other",
							"level": 3,
							"drawn": 3,
							"status": "complete",
						},
					],
				},
				{
					"id": "art-ids-stay-in-own-deck",
					"sql":
						"SELECT count(*)::integer AS crossed FROM card_art WHERE (set_id='business-deck' AND id NOT LIKE 'business-deck-%') OR (set_id='business-other' AND id NOT LIKE 'business-other-%')",
					"expected": [
						{
							"crossed": 0,
						},
					],
				},
				{
					"id": "slot-writes-stay-on-own-device",
					"sql":
						"SELECT NOT EXISTS (SELECT 1 FROM machine_test.business_slot_writes WHERE set_id <> '' AND set_id <> CASE split_part(id, ':', 1) WHEN '0123456789abcdef' THEN 'business-deck' WHEN 'fedcba9876543210' THEN 'business-other' END) AS uncrossed, EXISTS (SELECT 1 FROM machine_test.business_slot_writes WHERE set_id <> '') AS witnessed",
					"expected": [
						{
							"uncrossed": true,
							"witnessed": true,
						},
					],
				},
			],
		},
		{
			"id": "business-lost-slots-are-restored",
			"assertions": [
				{
					"id": "missing-slots-rebuild-and-start",
					"sql":
						"SELECT id, status, set_id FROM generation_draft WHERE id IN ('0123456789abcdef:draft-cheap','0123456789abcdef:draft-heavy') ORDER BY id",
					"expected": [
						{
							"id": "0123456789abcdef:draft-cheap",
							"status": "drafting",
							"set_id": "business-deck",
						},
						{
							"id": "0123456789abcdef:draft-heavy",
							"status": "idle",
							"set_id": "",
						},
					],
				},
			],
		},
		{
			"id": "business-redraw-starts-new-level3-run",
			"assertions": [
				{
					"id": "reader-redraw-is-pending",
					"sql":
						"SELECT status, redraws, description, run FROM card_art WHERE id='business-deck-1:3'",
					"expected": [
						{
							"status": "pending",
							"redraws": 1,
							"description": "Um caju ao luar",
							"run": "run-1",
						},
					],
				},
			],
		},
		{
			"id": "business-redraw-replaces-art-and-preserves-on-refusal",
			"assertions": [
				{
					"id": "refused-redraw-fails-its-art-row",
					"sql": "SELECT status FROM card_art WHERE id='business-deck-1:3'",
					"expected": [
						{
							"status": "failed",
						},
					],
				},
				{
					"id": "refused-redraw-is-a-fourth-invocation",
					"sql":
						"SELECT count(*)::integer AS runs FROM airlock.external_effect_ledger WHERE effect='illustrate-card' AND key LIKE '%business-deck-1:3%'",
					"expected": [
						{
							"runs": 4,
						},
					],
				},
			],
		},
		{
			"id": "business-first-redraw-settles-and-replaces-art",
			"assertions": [
				{
					"id": "first-redraw-writes-and-settles",
					"sql":
						"SELECT card_art.status, flashcard.redraw, flashcard.back FROM card_art JOIN flashcard ON flashcard.id=card_art.card_id WHERE card_art.id='business-deck-1:3'",
					"expected": [
						{
							"status": "drawn",
							"redraw": "settled",
							"back": "/img/insecure/plain/s3://test/moon.png",
						},
					],
				},
			],
		},
		{
			"id": "business-second-redraw-has-a-new-run",
			"assertions": [
				{
					"id": "same-description-increments-redraws",
					"sql":
						"SELECT redraws, status FROM card_art WHERE id='business-deck-1:3'",
					"expected": [
						{
							"redraws": 2,
							"status": "drawn",
						},
					],
				},
				{
					"id": "second-redraw-is-third-art-effect",
					"sql":
						"SELECT count(*)::integer AS runs FROM airlock.external_effect_ledger WHERE effect='illustrate-card' AND key LIKE '%business-deck-1:3%'",
					"expected": [
						{
							"runs": 3,
						},
					],
				},
			],
		},
		{
			"id": "business-redraw-reopens-after-failure",
			"assertions": [
				{
					"id": "failed-redraw-reopens",
					"sql":
						"SELECT card_art.status, flashcard.redraw FROM card_art JOIN flashcard ON flashcard.id=card_art.card_id WHERE card_art.id='business-deck-1:3'",
					"expected": [
						{
							"status": "pending",
							"redraw": "drawing",
						},
					],
				},
			],
		},
		{
			"id": "business-unsettled-level3-is-not-redraw-terminal",
			"assertions": [
				{
					"id": "waiting-keeps-settled-reader-marker",
					"sql":
						"SELECT card_art.status, flashcard.redraw FROM card_art JOIN flashcard ON flashcard.id=card_art.card_id WHERE card_art.id='business-deck-1:3'",
					"expected": [
						{
							"status": "waiting",
							"redraw": "settled",
						},
					],
				},
			],
		},
		{
			"id": "business-curated-deck-has-no-art",
			"assertions": [
				{
					"id": "curated-has-no-art",
					"sql":
						"SELECT count(*)::integer AS art FROM card_art WHERE set_id='business-curated'",
					"expected": [
						{
							"art": 0,
						},
					],
				},
			],
		},
		{
			"id": "business-deck-numbers-are-owner-local-and-monotonic",
			"assertions": [
				{
					"id": "numbers-are-local-and-gap-stable",
					"sql":
						"SELECT id, number FROM card_set WHERE id IN ('a1','a3','a4','b1','c1') ORDER BY id",
					"expected": [
						{
							"id": "a1",
							"number": 1,
						},
						{
							"id": "a3",
							"number": 3,
						},
						{
							"id": "a4",
							"number": 4,
						},
						{
							"id": "b1",
							"number": 1,
						},
						{
							"id": "c1",
							"number": 0,
						},
					],
				},
			],
		},
		{
			"id": "business-stored-cards-complete-without-browser-wake",
			"assertions": [
				{
					"id": "stored-cards-complete",
					"sql":
						"SELECT level, total, drawn, pending FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"total": 3,
							"drawn": 3,
							"pending": 0,
						},
						{
							"level": 3,
							"total": 3,
							"drawn": 3,
							"pending": 0,
						},
					],
				},
				{
					"id": "repeat-advance-adds-no-effects",
					"sql":
						"SELECT NOT EXISTS (SELECT 1 FROM airlock.external_effect_ledger ledger FULL JOIN machine_test.business_effect_keys before USING (key) WHERE ledger.key IS NULL OR before.key IS NULL) AS unchanged",
					"expected": [
						{
							"unchanged": true,
						},
					],
				},
			],
		},
	],
	"provider": [
		{
			"id": "provider-completes-six-images-with-tier-models-and-blobs",
			"assertions": [
				{
					"id": "six-image-calls-use-workers-ai-and-gemini-square",
					"sql":
						"SELECT tier, model, options->>'guidance' AS guidance,\n                       options->>'aspectRatio' AS aspect, count(*)::integer AS calls\n                FROM machine_test.provider_calls\n               WHERE step_id='provider-completes-business-deck' AND tier IN ('cheap', 'heavy')\n               GROUP BY tier, model, options->>'guidance', options->>'aspectRatio'\n               ORDER BY tier",
					"expected": [
						{
							"tier": "cheap",
							"model": "@cf/black-forest-labs/flux-1-schnell",
							"guidance": null,
							"aspect": null,
							"calls": 3,
						},
						{
							"tier": "heavy",
							"model": "gemini-3.1-flash-lite-image",
							"guidance": null,
							"aspect": "1:1",
							"calls": 3,
						},
					],
				},
				{
					"id": "served-card-backs-name-persisted-provider-blobs",
					"sql":
						"SELECT count(*)::integer AS cards, count(b.key)::integer AS blobs\n                FROM flashcard f\n                LEFT JOIN machine_test.provider_blobs b\n                  ON f.back = '/img/insecure/plain/s3://machine-test-provider/' || b.key\n               WHERE f.set_id='business-deck'",
					"expected": [
						{
							"cards": 3,
							"blobs": 3,
						},
					],
				},
				{
					"id": "success-provider-makes-six-image-calls",
					"sql":
						"SELECT count(*)::integer AS calls FROM machine_test.provider_calls\n               WHERE step_id='provider-completes-business-deck' AND tier IN ('cheap', 'heavy')",
					"expected": [
						{
							"calls": 6,
						},
					],
				},
				{
					"id": "six-image-effects-complete-the-deck",
					"sql":
						"SELECT level, drawn, status FROM deck_level WHERE set_id='business-deck' ORDER BY level",
					"expected": [
						{
							"level": 2,
							"drawn": 3,
							"status": "complete",
						},
						{
							"level": 3,
							"drawn": 3,
							"status": "complete",
						},
					],
				},
			],
		},
		{
			"id": "provider-refusal-is-local-and-capacity-retries-one-card",
			"assertions": [
				{
					"id": "goiaba-is-the-only-refused-card-at-both-levels",
					"sql":
						"SELECT id, status FROM card_art WHERE set_id='business-deck' ORDER BY id",
					"expected": [
						{
							"id": "business-deck-1:2",
							"status": "drawn",
						},
						{
							"id": "business-deck-1:3",
							"status": "drawn",
						},
						{
							"id": "business-deck-2:2",
							"status": "failed",
						},
						{
							"id": "business-deck-2:3",
							"status": "failed",
						},
						{
							"id": "business-deck-3:2",
							"status": "drawn",
						},
						{
							"id": "business-deck-3:3",
							"status": "drawn",
						},
					],
				},
				{
					"id": "cheap-manga-consumes-capacity-then-success-script-answers",
					"sql":
						"SELECT rule_position, consumed FROM machine_test.provider_counters\n               WHERE step_id='provider-refuses-goiaba-and-retries-cheap-manga'\n               ORDER BY rule_position",
					"expected": [
						{
							"rule_position": 1,
							"consumed": 1,
						},
						{
							"rule_position": 2,
							"consumed": 1,
						},
						{
							"rule_position": 3,
							"consumed": 2,
						},
					],
				},
				{
					"id":
						"provider-prompt-tiers-and-words-match-the-per-card-retry-history",
					"sql":
						"SELECT tier,\n                     CASE\n                       WHEN prompt LIKE '%Caju%' THEN 'Caju'\n                       WHEN prompt LIKE '%Goiaba%' THEN 'Goiaba'\n                       WHEN prompt LIKE '%Manga%' THEN 'Manga'\n                     END AS word,\n                     count(*)::integer AS calls\n                FROM machine_test.provider_calls\n               WHERE step_id='provider-refuses-goiaba-and-retries-cheap-manga'\n                 AND tier IN ('cheap', 'heavy')\n               GROUP BY tier, word\n               ORDER BY tier, word",
					"expected": [
						{
							"tier": "cheap",
							"word": "Caju",
							"calls": 1,
						},
						{
							"tier": "cheap",
							"word": "Goiaba",
							"calls": 1,
						},
						{
							"tier": "cheap",
							"word": "Manga",
							"calls": 2,
						},
						{
							"tier": "heavy",
							"word": "Caju",
							"calls": 1,
						},
						{
							"tier": "heavy",
							"word": "Goiaba",
							"calls": 1,
						},
						{
							"tier": "heavy",
							"word": "Manga",
							"calls": 1,
						},
					],
				},
				{
					"id": "refused-cards-keep-the-provider-8007-detail",
					"sql":
						"SELECT id, detail::jsonb->>'code' AS code\n                FROM card_art\n               WHERE set_id='business-deck' AND status='failed'\n               ORDER BY id",
					"expected": [
						{
							"id": "business-deck-2:2",
							"code": "8007",
						},
						{
							"id": "business-deck-2:3",
							"code": "8007",
						},
					],
				},
				{
					"id":
						"nonrefused-cards-serve-provider-blobs-and-refusals-use-tier-none",
					"sql":
						"SELECT count(*) FILTER (WHERE a.status='drawn' AND b.key IS NOT NULL)::integer AS served,\n                     count(*) FILTER (WHERE a.status='failed' AND position('data-tier%3D%22tier-none%22' IN f.back) > 0)::integer AS tier_none\n                FROM card_art a\n                JOIN flashcard f ON f.id=a.card_id\n                LEFT JOIN machine_test.provider_blobs b\n                  ON f.back='/img/insecure/plain/s3://machine-test-provider/' || b.key\n               WHERE a.set_id='business-deck'",
					"expected": [
						{
							"served": 4,
							"tier_none": 2,
						},
					],
				},
				{
					"id": "faulted-provider-path-settles-the-deck-partial",
					"sql": "SELECT status FROM deck_progress WHERE id='business-deck'",
					"expected": [
						{
							"status": "partial",
						},
					],
				},
			],
		},
		{
			"id": "provider-runs-heavy-capacity-through-five-attempts",
			"assertions": [
				{
					"id": "each-heavy-image-rule-is-consumed-five-times",
					"sql":
						"SELECT rule_position, consumed FROM machine_test.provider_counters\n               WHERE step_id='provider-exhausts-heavy-capacity-retries'\n               ORDER BY rule_position",
					"expected": [
						{
							"rule_position": 1,
							"consumed": 5,
						},
						{
							"rule_position": 2,
							"consumed": 5,
						},
						{
							"rule_position": 3,
							"consumed": 5,
						},
					],
				},
				{
					"id": "five-attempt-capacity-exhaustion-settles-heavy-art-unknown",
					"sql":
						"SELECT status FROM card_art WHERE set_id='business-deck' AND level=3 ORDER BY id",
					"expected": [
						{
							"status": "unknown",
						},
						{
							"status": "unknown",
						},
						{
							"status": "unknown",
						},
					],
				},
				{
					"id": "provider-exhaustion-fails-the-deck",
					"sql": "SELECT status FROM deck_progress WHERE id='business-deck'",
					"expected": [
						{
							"status": "failed",
						},
					],
				},
			],
		},
		{
			"id": "provider-keeps-two-devices-on-their-own-calls",
			"assertions": [
				{
					"id": "two-devices-receive-their-own-cheap-and-heavy-text-effects",
					"sql":
						"SELECT effect, row->>'id' AS id, count(*)::integer AS calls\n                FROM airlock.external_effect_ledger\n               WHERE effect IN ('smollm3-draft', 'heavy-draft')\n               GROUP BY effect, row->>'id'\n               ORDER BY effect, id",
					"expected": [
						{
							"effect": "heavy-draft",
							"id": "0123456789abcdef:draft-heavy",
							"calls": 1,
						},
						{
							"effect": "heavy-draft",
							"id": "fedcba9876543210:draft-heavy",
							"calls": 1,
						},
						{
							"effect": "smollm3-draft",
							"id": "0123456789abcdef:draft-cheap",
							"calls": 1,
						},
						{
							"effect": "smollm3-draft",
							"id": "fedcba9876543210:draft-cheap",
							"calls": 1,
						},
					],
				},
				{
					"id": "two-device-provider-dispatches-twelve-images",
					"sql":
						"SELECT tier, count(*)::integer AS calls\n                FROM machine_test.provider_calls\n               WHERE step_id='provider-completes-two-device-decks' AND tier IN ('cheap', 'heavy')\n               GROUP BY tier ORDER BY tier",
					"expected": [
						{
							"tier": "cheap",
							"calls": 6,
						},
						{
							"tier": "heavy",
							"calls": 6,
						},
					],
				},
				{
					"id": "both-device-decks-settle-complete",
					"sql":
						"SELECT set_id, level, status FROM deck_level WHERE set_id IN ('business-deck','business-other') ORDER BY set_id, level",
					"expected": [
						{
							"set_id": "business-deck",
							"level": 2,
							"status": "complete",
						},
						{
							"set_id": "business-deck",
							"level": 3,
							"status": "complete",
						},
						{
							"set_id": "business-other",
							"level": 2,
							"status": "complete",
						},
						{
							"set_id": "business-other",
							"level": 3,
							"status": "complete",
						},
					],
				},
			],
		},
		{
			"id": "provider-first-redraw-replaces-the-served-blob",
			"assertions": [
				{
					"id": "description-reaches-the-heavy-provider-prompt",
					"sql":
						"SELECT count(*)::integer AS calls FROM machine_test.provider_calls\n               WHERE step_id='provider-draws-first-redraw' AND tier='heavy'\n                 AND prompt LIKE '%: Um caju ao luar. Context:%'",
					"expected": [
						{
							"calls": 1,
						},
					],
				},
				{
					"id": "first-redraw-uses-a-different-persisted-blob",
					"sql":
						"SELECT count(*)::integer AS changed\n                FROM machine_test.provider_redraw_blobs a\n                JOIN machine_test.provider_redraw_blobs b ON a.stage='initial' AND b.stage='first'\n               WHERE a.back <> b.back",
					"expected": [
						{
							"changed": 1,
						},
					],
				},
				{
					"id": "first-redraw-draws-and-settles-the-reader-command",
					"sql":
						"SELECT a.status, f.redraw\n                FROM card_art a JOIN flashcard f ON f.id=a.card_id\n               WHERE a.id='business-deck-1:3'",
					"expected": [
						{
							"status": "drawn",
							"redraw": "settled",
						},
					],
				},
			],
		},
		{
			"id": "provider-second-redraw-changes-blob-and-refusal-retains-it",
			"assertions": [
				{
					"id": "each-successful-redraw-has-a-new-served-blob",
					"sql":
						"SELECT count(DISTINCT back)::integer AS blobs\n                FROM machine_test.provider_redraw_blobs",
					"expected": [
						{
							"blobs": 3,
						},
					],
				},
				{
					"id": "refused-redraw-keeps-the-last-served-blob",
					"sql":
						"SELECT a.status, a.back = b.back AS retained\n                FROM machine_test.provider_refused_redraw a\n                JOIN machine_test.provider_redraw_blobs b ON b.stage='second'",
					"expected": [
						{
							"status": "failed",
							"retained": true,
						},
					],
				},
				{
					"id": "every-captured-redraw-url-names-a-persisted-provider-blob",
					"sql":
						"SELECT count(*)::integer AS captured, count(b.key)::integer AS persisted\n                FROM machine_test.provider_redraw_blobs r\n                LEFT JOIN machine_test.provider_blobs b\n                  ON r.back='/img/insecure/plain/s3://machine-test-provider/' || b.key",
					"expected": [
						{
							"captured": 3,
							"persisted": 3,
						},
					],
				},
				{
					"id": "failed-redraw-opens-a-new-pending-reader-request",
					"sql":
						"SELECT a.status, f.redraw\n                FROM card_art a JOIN flashcard f ON f.id=a.card_id\n               WHERE a.id='business-deck-1:3'",
					"expected": [
						{
							"status": "pending",
							"redraw": "drawing",
						},
					],
				},
			],
		},
	],
	"lifecycle": [
		{
			"id": "generation-provisions-slots-from-cheap",
			"assertions": [
				{
					"id": "both-slots-are-provisioned-once",
					"sql":
						"SELECT id, topic, locale, status FROM generation_draft\n           WHERE id LIKE '0123456789abcdef:draft-%' ORDER BY id",
					"expected": [
						{
							"id": "0123456789abcdef:draft-cheap",
							"topic": "kept",
							"locale": "pt-BR",
							"status": "idle",
						},
						{
							"id": "0123456789abcdef:draft-heavy",
							"topic": "",
							"locale": "pt-BR",
							"status": "idle",
						},
					],
				},
			],
		},
		{
			"id": "generation-provisions-slots-from-heavy",
			"assertions": [
				{
					"id": "both-slots-are-provisioned-once",
					"sql":
						"SELECT id, topic, locale, status FROM generation_draft\n           WHERE id LIKE '0123456789abcdef:draft-%' ORDER BY id",
					"expected": [
						{
							"id": "0123456789abcdef:draft-cheap",
							"topic": "",
							"locale": "pt-BR",
							"status": "idle",
						},
						{
							"id": "0123456789abcdef:draft-heavy",
							"topic": "kept",
							"locale": "pt-BR",
							"status": "idle",
						},
					],
				},
			],
		},
		{
			"id": "card-set-provisions-durable-drafting-progress",
			"assertions": [
				{
					"id": "inserted-card-set-has-durable-progress",
					"sql":
						"SELECT id, run, status FROM deck_progress WHERE id='cortex-provisioned-deck'",
					"expected": [
						{
							"id": "cortex-provisioned-deck",
							"run": "run-0",
							"status": "drafting",
						},
					],
				},
			],
		},
		{
			"id": "raw-translation-start-queues-cheap-generation",
			"assertions": [
				{
					"id": "raw-translation-start-keeps-its-generation-state",
					"sql":
						"SELECT status, set_id FROM generation_draft WHERE id='1111111111111111:draft-cheap'",
					"expected": [
						{
							"status": "drafting",
							"set_id": "",
						},
					],
				},
				{
					"id": "raw-translation-start-queues-its-exact-input",
					"sql":
						"SELECT l.effect, l.input->>'topic' AS topic, l.input->>'locale' AS locale\n                FROM airlock.external_effect_ledger l\n                JOIN graphile_worker._private_jobs j ON j.payload->>'key' = l.key\n               WHERE l.row->>'id' = '1111111111111111:draft-cheap'",
					"expected": [
						{
							"effect": "smollm3-draft",
							"topic":
								'translation-deck :: [TRANSLATE:pt] :: {"name":"Pets","cards":[{"id":"cat","word":"Cat"}]}',
							"locale": "pt",
						},
					],
				},
			],
		},
		{
			"id": "long-heavy-generation-uses-a-bounded-job-key",
			"assertions": [
				{
					"id": "long-heavy-input-keeps-its-ledger-key-behind-a-digest-job-key",
					"sql":
						"SELECT length(j.key)::integer AS job_key_length,\n                   l.input->>'topic' AS topic,\n                   j.payload->>'key' = l.key AS payload_names_ledger\n              FROM graphile_worker._private_jobs j\n              JOIN airlock.external_effect_ledger l ON j.payload->>'key' = l.key\n             WHERE l.row->>'id' = '2222222222222222:draft-heavy'",
					"expected": [
						{
							"job_key_length": 64,
							"topic":
								"Instrumentos Musicais :: A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. A detailed musical instrument on a white background. ",
							"payload_names_ledger": true,
						},
					],
				},
			],
		},
		{
			"id": "translation-first-attempt-commits-one-revision",
			"assertions": [
				{
					"id": "first-translation-commit-advances-its-revision-once",
					"sql":
						"SELECT d.status, d.region, d.txid <> c.txid AS revision_advanced\n                FROM generation_draft d\n                JOIN cortex_lifecycle_revision_checkpoint c USING (id)\n               WHERE d.id = '1111111111111111:draft-cheap'",
					"expected": [
						{
							"status": "drafting",
							"region": "xlat-pt :: tx-1",
							"revision_advanced": true,
						},
					],
				},
				{
					"id": "duplicate-and-competing-translation-writes-update-no-rows",
					"sql":
						"SELECT count(*)::integer AS updates FROM cortex_lifecycle_stale_writes",
					"expected": [
						{
							"updates": 0,
						},
					],
				},
				{
					"id": "first-translation-attempt-has-one-pending-receipt",
					"sql":
						"SELECT status, region, count(*)::integer AS receipts\n              FROM generation_draft d\n              JOIN airlock.external_effect_ledger l ON l.row->>'id' = d.id\n             WHERE d.id = '1111111111111111:draft-cheap'\n             GROUP BY status, region",
					"expected": [
						{
							"status": "drafting",
							"region": "xlat-pt :: tx-1",
							"receipts": 1,
						},
					],
				},
			],
		},
		{
			"id": "translation-failure-captures-the-settlement-revision",
			"assertions": [
				{
					"id": "failed-translation-revision-is-checkpointed",
					"sql":
						"SELECT d.status, d.txid = c.txid AS captured\n              FROM generation_draft d\n              JOIN cortex_lifecycle_revision_checkpoint c USING (id)\n             WHERE d.id = '1111111111111111:draft-cheap'",
					"expected": [
						{
							"status": "failed",
							"captured": true,
						},
					],
				},
			],
		},
		{
			"id": "translation-restart-uses-a-new-region",
			"assertions": [
				{
					"id": "translation-restart-keeps-the-topic-and-uses-a-new-region",
					"sql":
						"SELECT status, topic, region FROM generation_draft WHERE id='1111111111111111:draft-cheap'",
					"expected": [
						{
							"status": "drafting",
							"topic":
								'translation-deck :: [TRANSLATE:pt] :: {"name":"Pets","cards":[{"id":"cat","word":"Cat"}]}',
							"region": "xlat-pt :: tx-2",
						},
					],
				},
				{
					"id": "stale-translation-settlement-updates-no-rows",
					"sql":
						"SELECT count(*)::integer AS updates\n                FROM cortex_lifecycle_stale_writes\n               WHERE attempt = 'settlement'",
					"expected": [
						{
							"updates": 0,
						},
					],
				},
				{
					"id": "translation-restart-has-two-committed-receipts",
					"sql":
						"SELECT count(*)::integer AS receipts,\n                     count(DISTINCT input->>'region')::integer AS regions,\n                     count(*) FILTER (WHERE outcome IS NULL)::integer AS pending\n                FROM airlock.external_effect_ledger\n               WHERE row->>'id' = '1111111111111111:draft-cheap'",
					"expected": [
						{
							"receipts": 2,
							"regions": 2,
							"pending": 1,
						},
					],
				},
			],
		},
	],
};

const withSqlAssertions = (
	cases: readonly CortexCase[],
	name: string,
): CortexCase[] => {
	const byId = new Map(
		expectations[name].map((case_) => [case_.id, case_.assertions]),
	);
	return cases.map((case_) => ({
		...structuredClone(case_),
		assertions: [...structuredClone(byId.get(case_.id) ?? [])],
	}));
};

export const businessSqlCases = withSqlAssertions(businessCases, "business");
export const lifecycleSqlCases = withSqlAssertions(lifecycleCases, "lifecycle");
export const providerSqlCases = withSqlAssertions(providerCases, "provider");
