import assert from "node:assert/strict";
import type { CortexCase, CortexOracle, SqlCaseStep } from "./cortex-cases.ts";
import { cortexFixture } from "./cortex-battery.ts";
import { runCortexBattery } from "./cortex-reference.ts";
import {
	selectedAuthoredCases,
	validateAuthoredSelection,
} from "./cortex-authored-selection.ts";
import { authoredCatalog } from "./authored-catalog.ts";
import { legacyBusinessObligations } from "./cortex-business-cases.ts";
import { lifecycleLegacyAssertionCases } from "./cortex-lifecycle-cases.ts";
import { legacyProviderObligations } from "./cortex-provider-cases.ts";
import { declarativeAuthoredCases } from "./cortex-authored-oracles.ts";

const findCase = (cases: readonly CortexCase[], id: string) => {
	const case_ = cases.find((candidate) => candidate.id === id);
	if (!case_) throw new Error(`missing case ${id}`);
	return case_;
};
const findOracle = (case_: CortexCase, id: string) => {
	const oracle = case_.assertions.find((candidate) => candidate.id === id);
	if (!oracle) throw new Error(`missing oracle ${case_.id}:${id}`);
	return oracle;
};
const mutated = (
	case_: CortexCase,
	oracle: CortexOracle,
	mutation: SqlCaseStep,
	kind: "sql" | "cel",
) => ({
	...structuredClone(case_),
	id: `${case_.id}-falsify-${mutation.id}-${kind}`,
	steps: [...structuredClone(case_.steps), structuredClone(mutation)],
	assertions: [structuredClone(oracle)],
});

const probes = [
	...[
		[
			"raw-translation-start-queues-cheap-generation",
			"raw-translation-start-queues-its-exact-input",
		],
		[
			"long-heavy-generation-uses-a-bounded-job-key",
			"long-heavy-input-keeps-its-ledger-key-behind-a-digest-job-key",
		],
	].flatMap(([caseId, oracleId]) => [{
		caseId,
		oracleId,
		mutation: {
			id: "duplicate-queued-effect",
			sql:
				"INSERT INTO graphile_worker._private_jobs (task_id, payload, key) SELECT task_id, payload, NULL FROM graphile_worker._private_jobs LIMIT 1",
		},
	}, {
		caseId,
		oracleId,
		mutation: {
			id: "queue-the-wrong-input",
			sql:
				`INSERT INTO airlock.external_effect_ledger (key, effect, "row", input)
        SELECT key || '-wrong', effect, "row", jsonb_set(input, '{topic}', '"wrong"')
        FROM airlock.external_effect_ledger;
        UPDATE graphile_worker._private_jobs
        SET payload=jsonb_set(payload::jsonb, '{key}', to_jsonb((payload->>'key') || '-wrong'))`,
		},
	}]),
	{
		caseId: "provider-second-redraw-changes-blob-and-refusal-retains-it",
		oracleId: "refused-redraw-keeps-the-last-served-blob",
		mutation: {
			id: "duplicate-refused-redraw-capture",
			sql:
				"INSERT INTO machine_test.provider_refused_redraw VALUES ('failed', 'wrong-back')",
		},
	},
	{
		caseId: "provider-refusal-is-local-and-capacity-retries-one-card",
		oracleId: "words-replaced-without-descriptions",
		mutation: {
			id: "duplicate-rewritten-fronts",
			sql: "UPDATE flashcard SET front='Caju' WHERE set_id='business-deck'",
		},
	},
	{
		caseId: "provider-keeps-two-devices-on-their-own-calls",
		oracleId: "slot-writes-stay-on-own-device",
		mutation: {
			id: "cross-device-slot-write",
			sql:
				"INSERT INTO machine_test.business_slot_writes (id, set_id, status) VALUES ('0123456789abcdef:draft-heavy', 'business-other', 'illustrating')",
		},
	},
	{
		caseId: "business-deleted-card-recounts-without-extra-write",
		oracleId: "stable-count-does-not-write",
		mutation: {
			id: "change-captured-level-revision",
			sql: "UPDATE machine_test.business_count_txid SET txid=txid + 10000",
		},
	},
	{
		caseId: "provider-refusal-is-local-and-capacity-retries-one-card",
		oracleId:
			"provider-prompt-tiers-and-words-match-the-per-card-retry-history",
		mutation: {
			id: "erase-manga-provider-prompts",
			sql:
				"UPDATE machine_test.provider_calls SET prompt=replace(prompt, 'Manga', 'Caju') WHERE step_id='provider-refuses-goiaba-and-retries-cheap-manga' AND prompt LIKE '%Manga%'",
		},
	},
	{
		caseId: "translation-first-attempt-commits-one-revision",
		oracleId: "duplicate-and-competing-translation-writes-update-no-rows",
		mutation: {
			id: "record-stale-translation-write",
			sql:
				"INSERT INTO cortex_lifecycle_stale_writes (attempt, id) VALUES ('counterexample', '1111111111111111:draft-cheap')",
		},
	},
] as const;

const titles = async (
	module: "card-art" | "generation-lifecycle",
	suiteId: string,
) => {
	const entry = (await authoredCatalog([module])).find((candidate) =>
		candidate.suite.options.id === suiteId
	);
	if (!entry) throw new Error(`missing legacy suite ${suiteId}`);
	return entry.suite.cases.map((case_) => case_.name).sort();
};
const oracleLocation = (location: string) => {
	const separator = location.indexOf(":");
	if (separator < 1) throw new Error(`invalid oracle location ${location}`);
	return {
		caseId: location.slice(0, separator),
		oracleId: location.slice(separator + 1),
	};
};
const authoredOracleParityCases: CortexCase[] = selectedAuthoredCases.map(
	(candidate, index) => ({
		...structuredClone(candidate),
		assertions: [
			...candidate.assertions.map((oracle) => ({
				...oracle,
				id: `sql:${oracle.id}`,
			})),
			...declarativeAuthoredCases[index].assertions,
		],
	}),
);

Deno.test({
	name:
		"snapcards authored SQL and CEL oracles agree and reject the same mutations",
	sanitizeOps: false,
	sanitizeResources: false,
	async fn() {
		validateAuthoredSelection();
		assert.deepEqual(
			await titles("card-art", "snapcards/card-art"),
			[...new Set(legacyBusinessObligations.map((entry) => entry.legacyTest))]
				.sort(),
		);
		assert.deepEqual(
			await titles("generation-lifecycle", "snapcards/generation-lifecycle"),
			Object.keys(lifecycleLegacyAssertionCases["generation-lifecycle"]).sort(),
		);
		for (
			const obligation of legacyBusinessObligations.filter((entry) =>
				entry.residual !== undefined
			)
		) {
			const provider = legacyProviderObligations[
				obligation.legacyTest as keyof typeof legacyProviderObligations
			];
			assert.ok(
				provider,
				`missing provider residual for ${obligation.legacyTest}`,
			);
			for (const location of provider) {
				const { caseId, oracleId } = oracleLocation(location);
				assert.ok(
					findCase(declarativeAuthoredCases, caseId).assertions.some((oracle) =>
						oracle.id === oracleId && oracle.cel !== undefined
					),
					`missing selected CEL residual ${location}`,
				);
			}
		}
		const fixture = await cortexFixture();
		try {
			const baseline = await runCortexBattery(
				fixture,
				authoredOracleParityCases,
			);
			assert.equal(baseline.cases.length, authoredOracleParityCases.length);
			for (const probe of probes) {
				const sqlCase = findCase(selectedAuthoredCases, probe.caseId);
				const celCase = findCase(declarativeAuthoredCases, probe.caseId);
				const sqlOracle = findOracle(sqlCase, probe.oracleId);
				const celOracle = findOracle(celCase, probe.oracleId);
				await assert.rejects(
					() =>
						runCortexBattery(fixture, [
							mutated(sqlCase, sqlOracle, probe.mutation, "sql"),
						]),
					new RegExp(probe.oracleId),
				);
				await assert.rejects(
					() =>
						runCortexBattery(fixture, [
							mutated(celCase, celOracle, probe.mutation, "cel"),
						]),
					new RegExp(probe.oracleId),
				);
			}
		} finally {
			await fixture.session.close();
		}
	},
});
