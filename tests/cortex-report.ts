import assert from "node:assert/strict";
import type { CortexReport } from "./cortex-battery.ts";

export function reconcileCortexPlan(
	execution: Pick<
		CortexReport["execution"],
		"deliveries" | "opens" | "checkpoints" | "assertions"
	>,
	operations: Pick<
		CortexReport["execution"],
		"deliveries" | "opens" | "checkpoints" | "assertions"
	>,
) {
	assert.equal(execution.checkpoints, operations.checkpoints);
	assert.equal(execution.assertions, operations.assertions);
	assert.equal(
		execution.opens,
		operations.opens,
		"execution engine opens diverged from the plan",
	);
	assert.equal(
		execution.deliveries,
		operations.deliveries,
		"execution deliveries diverged from the plan",
	);
}
