import type { CortexCase, SqlCaseStep } from "./cortex-cases.ts";

type CaseId = CortexCase["id"];
type Oracle = CortexCase["assertions"][number];

export const caseReplacement = {
	"business-rewrite-clears-translations":
		"provider-refusal-is-local-and-capacity-retries-one-card",
	"business-refused-card-settles-partial":
		"provider-refusal-is-local-and-capacity-retries-one-card",
	"business-levels-complete-on-real-receipts":
		"provider-completes-six-images-with-tier-models-and-blobs",
	"business-refused-text-and-unknown-art-fail-deck":
		"provider-runs-heavy-capacity-through-five-attempts",
	"business-devices-do-not-cross-slots-or-art":
		"provider-keeps-two-devices-on-their-own-calls",
} as const;

const caseById = (cases: readonly CortexCase[], id: CaseId) => {
	const candidate = cases.find((case_) => case_.id === id);
	if (!candidate) throw Error(`missing authored case ${id}`);
	return candidate;
};
const sqlStep = (case_: CortexCase, id: string) => {
	const step = case_.steps.find((candidate) => candidate.id === id);
	if (!step || !("sql" in step)) {
		throw Error(`${case_.id}: missing SQL step ${id}`);
	}
	return structuredClone(step) as SqlCaseStep;
};
const signature = (oracle: Oracle) =>
	JSON.stringify([
		oracle.id,
		oracle.cel,
		oracle.sql,
		oracle.params ?? null,
		oracle.expected,
	]);
const append = (base: CortexCase, additions: readonly Oracle[]) => {
	const seen = new Map(
		base.assertions.map((oracle) => [oracle.id, signature(oracle)]),
	);
	const assertions = [...base.assertions];
	for (const oracle of additions) {
		const prior = seen.get(oracle.id);
		if (prior === undefined) {
			assertions.push(structuredClone(oracle));
			seen.set(oracle.id, signature(oracle));
		} else if (prior !== signature(oracle)) {
			throw Error(`${base.id}: conflicting invariant ${oracle.id}`);
		}
	}
	return assertions;
};

export function composeAuthoredCases(
	businessCases: readonly CortexCase[],
	lifecycleCases: readonly CortexCase[],
	providerCases: readonly CortexCase[],
): CortexCase[] {
	const business = (id: CaseId) => caseById(businessCases, id);
	const provider = (id: CaseId) => caseById(providerCases, id);
	const rewrite = business("business-rewrite-clears-translations");
	const complete = business("business-levels-complete-on-real-receipts");
	const merged = [
		{
			...structuredClone(provider(
				"provider-refusal-is-local-and-capacity-retries-one-card",
			)),
			steps: [
				sqlStep(rewrite, "seed-translations"),
				...structuredClone(
					provider(
						"provider-refusal-is-local-and-capacity-retries-one-card",
					).steps,
				),
			],
			assertions: append(
				provider("provider-refusal-is-local-and-capacity-retries-one-card"),
				[
					...business("business-rewrite-clears-translations").assertions,
					...business("business-refused-card-settles-partial").assertions,
				],
			),
		},
		{
			...structuredClone(provider(
				"provider-completes-six-images-with-tier-models-and-blobs",
			)),
			steps: [
				...structuredClone(
					provider(
						"provider-completes-six-images-with-tier-models-and-blobs",
					).steps,
				),
				sqlStep(complete, "repeat-level2-fanout"),
			],
			assertions: append(
				provider("provider-completes-six-images-with-tier-models-and-blobs"),
				business("business-levels-complete-on-real-receipts").assertions,
			),
		},
		{
			...structuredClone(provider(
				"provider-runs-heavy-capacity-through-five-attempts",
			)),
			assertions: append(
				provider("provider-runs-heavy-capacity-through-five-attempts"),
				business("business-refused-text-and-unknown-art-fail-deck").assertions,
			),
		},
		{
			...structuredClone(provider(
				"provider-keeps-two-devices-on-their-own-calls",
			)),
			assertions: append(
				provider("provider-keeps-two-devices-on-their-own-calls"),
				business("business-devices-do-not-cross-slots-or-art").assertions,
			),
		},
	];
	const composed = new Map(merged.map((case_) => [case_.id, case_]));
	const replaced = new Set(Object.keys(caseReplacement));
	return [
		...businessCases.filter((case_) => !replaced.has(case_.id)).map((case_) =>
			structuredClone(case_)
		),
		...lifecycleCases.map((case_) => structuredClone(case_)),
		...providerCases.map((case_) =>
			composed.get(case_.id) ?? structuredClone(case_)
		),
	];
}
