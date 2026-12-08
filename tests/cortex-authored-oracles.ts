import { composeAuthoredCases } from "./cortex-authored-composition.ts";
import { businessCases } from "./cortex-business-cases.ts";
import { lifecycleCases } from "./cortex-lifecycle-cases.ts";
import { providerCases } from "./cortex-provider-cases.ts";

export const declarativeAuthoredCases = composeAuthoredCases(
	businessCases,
	lifecycleCases,
	providerCases,
);
