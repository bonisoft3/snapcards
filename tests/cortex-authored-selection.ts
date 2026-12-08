import type { CortexCase } from "./cortex-cases.ts";
import {
	caseReplacement,
	composeAuthoredCases,
} from "./cortex-authored-composition.ts";
import {
	businessSqlCases,
	lifecycleSqlCases,
	providerSqlCases,
} from "./cortex-authored-sql-reference.ts";

export { caseReplacement };

export const selectedAuthoredCases = composeAuthoredCases(
	businessSqlCases,
	lifecycleSqlCases,
	providerSqlCases,
);

export function validateAuthoredSelection() {
	const selected = new Map(
		selectedAuthoredCases.map((case_) => [case_.id, case_]),
	);
	if (selected.size !== selectedAuthoredCases.length) {
		throw Error("selected authored cases have duplicate ids");
	}
	for (const source of businessSqlCases) {
		const target = selected.get(
			caseReplacement[source.id as keyof typeof caseReplacement] ?? source.id,
		);
		for (const oracle of source.assertions) {
			if (!target?.assertions.some((candidate) => candidate.id === oracle.id)) {
				throw Error(`uncovered domain oracle ${source.id}:${oracle.id}`);
			}
		}
	}
	return selectedAuthoredCases as CortexCase[];
}
