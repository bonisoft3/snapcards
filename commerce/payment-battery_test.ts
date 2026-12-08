import { strict as assert } from "node:assert";
import { suite } from "../tests/battery.ts";
import { createPaymentAdapter } from "./payment-adapter.ts";
import {
	expandHistories,
	shareHistories,
} from "@bonisoft3/mecha/packages/machine-test/history.ts";
import type { JsonValue } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import {
	paymentPlanningCost,
	paymentScenarios,
	replayPaymentHistory,
	runPaymentScenario,
	shrinkPaymentScenario,
} from "./payment-battery.ts";

const generated = suite({
	id: "payment-faults",
	host: "in-process+http",
	origin: "generated",
});
for (const scenario of paymentScenarios) {
	generated({
		name: scenario.id,
		planningCost: 2 * paymentPlanningCost(scenario),
		obligations: [
			`payment:${scenario.id}`,
			"payment:unique-identities",
			"payment:reconciliation",
		],
		async fn(context) {
			context.evidence("schedule", scenario as unknown as JsonValue);
			const local = await runPaymentScenario(scenario, "in-process");
			context.evidence("in-process-history", local as unknown as JsonValue);
			assert.deepEqual(local.violations, []);
			const http = await runPaymentScenario(scenario, "http");
			context.evidence("http-history", http as unknown as JsonValue);
			assert.deepEqual(
				http,
				local,
				"HTTP and direct handlers have identical canonical histories",
			);
			assert.deepEqual(
				shareHistories(expandHistories(local.machines)),
				local.machines,
			);
		},
	});
}

const framework = suite({
	id: "payment-fault-framework",
	host: "in-process",
	origin: "authored",
});
framework(
	"a lost checkout reply cannot leak the provider's inspection ID to its caller",
	async () => {
		for (const mode of ["in-process", "http"] as const) {
			const adapter = await createPaymentAdapter(mode);
			try {
				const lost = await adapter.issue("create", { response: "drop" });
				assert.equal(lost.delivered, false);
				assert.ok(lost.observation.sessionId);
				await assert.rejects(() => adapter.issue("pay"), /not been created/);
				await assert.rejects(() => adapter.issue("read"), /not been created/);
				const recovered = await adapter.issue("create");
				assert.equal(
					recovered.observation.sessionId,
					lost.observation.sessionId,
				);
				assert.equal(
					(await adapter.issue("pay")).observation.providerPaid,
					true,
				);
			} finally {
				await adapter.close();
			}
		}
	},
);
framework(
	"replay preserves a fault history and a broken completion shrinks to the recovery skeleton",
	async (context) => {
		const scenario = paymentScenarios.find((candidate) =>
			candidate.id === "payment-reply-lost"
		)!;
		const first = await runPaymentScenario(scenario, "in-process");
		assert.deepEqual(await runPaymentScenario(scenario, "in-process"), first);
		await replayPaymentHistory(first.machines);
		await replayPaymentHistory(
			(await runPaymentScenario(scenario, "http")).machines,
		);
		const source = await Deno.readTextFile(
			new URL("../effects/print-check.js", import.meta.url),
		);
		const completion =
			"return { done: { payment_intent: payment.id, email: session.customer_details?.email ?? null } };";
		assert.equal(
			source.split(completion).length,
			2,
			"mutation must change exactly the paid branch",
		);
		const mutant = await import(
			"data:text/javascript," +
				encodeURIComponent(
					source.replace(
						completion,
						'return { failed: { state: "processing" } };',
					),
				)
		);
		const options = { check: mutant.issue };
		const broken = await runPaymentScenario(
			scenario,
			"in-process",
			options,
		);
		assert.deepEqual(broken.violations, ["reconciliation"]);
		const shrunk = await shrinkPaymentScenario(
			scenario,
			async (candidate) =>
				(await runPaymentScenario(
					candidate,
					"in-process",
					options,
				)).violations.includes("reconciliation"),
		);
		assert.equal(shrunk.steps.length, 4);
		assert.ok(shrunk.steps.length < scenario.steps.length);
		assert.deepEqual(
			(await runPaymentScenario(shrunk, "in-process", options))
				.violations,
			["reconciliation"],
		);
		context.evidence(
			"counterexample",
			{ scenario: shrunk, original: broken } as unknown as JsonValue,
		);
	},
);
