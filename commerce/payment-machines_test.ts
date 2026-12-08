import assert from "node:assert/strict";
import { suite } from "../tests/battery.ts";
import {
	createPaymentMachines,
	createPaymentMonitorMachines,
} from "./payment-machines.ts";

const testCase = suite({
	id: "payment-oracles",
	host: "reducer",
	origin: "authored",
});

const request = { orderId: "order-1", idempotencyKey: "checkout-key" };
const open = {
	sessionId: "checkout-order-1",
	paymentId: "",
	providerPaid: false,
	clientPaid: false,
	healed: false,
};
const paid = {
	sessionId: "checkout-order-1",
	paymentId: "payment-order-1",
	providerPaid: true,
	clientPaid: false,
	healed: false,
};

testCase(
	"safety refuses missing receipts and payment claimed before provider commit",
	async () => {
		for (
			const observation of [{ ...paid, paymentId: "" }, {
				...paid,
				sessionId: "",
			}, { ...open, clientPaid: true }]
		) {
			const machines = await createPaymentMonitorMachines();
			try {
				const outcome = await machines.safety.step({
					kind: "event",
					event: "observe",
					payload: observation,
				});
				assert.equal(outcome.observation.phase, "violated");
			} finally {
				for (const machine of Object.values(machines)) await machine.close();
			}
		}
	},
);

testCase(
	"the provider repeats one checkout and one charge for the fixed order",
	async () => {
		const machines = await createPaymentMachines();
		try {
			assert.equal(
				(await machines.provider.step({
					kind: "event",
					event: "read",
					payload: request,
				})).kind,
				"rejected",
			);
			for (let repeat = 0; repeat < 2; repeat++) {
				const outcome = await machines.provider.step({
					kind: "event",
					event: "create",
					payload: request,
				});
				assert.equal(outcome.kind, "accepted");
				assert.equal(outcome.observation.phase, "open");
				assert.equal(
					(outcome.observation.state as { sessionId: string }).sessionId,
					"checkout-order-1",
				);
			}
			for (let repeat = 0; repeat < 2; repeat++) {
				const outcome = await machines.provider.step({
					kind: "event",
					event: "pay",
					payload: request,
				});
				assert.equal(outcome.kind, "accepted");
				assert.equal(outcome.observation.phase, "paid");
				assert.equal(
					(outcome.observation.state as { paymentId: string }).paymentId,
					"payment-order-1",
				);
			}
		} finally {
			await Promise.all(
				Object.values(machines).map((machine) => machine.close()),
			);
		}
	},
);

testCase(
	"the safety oracle retains changed checkout or charge evidence",
	async () => {
		const { safety } = await createPaymentMonitorMachines();
		try {
			await safety.step({ kind: "event", event: "observe", payload: open });
			await safety.step({ kind: "event", event: "observe", payload: paid });
			const changedCharge = await safety.step({
				kind: "event",
				event: "observe",
				payload: { ...paid, paymentId: "payment-order-2" },
			});
			assert.equal(changedCharge.observation.phase, "violated");
			const retained = await safety.step({
				kind: "event",
				event: "observe",
				payload: paid,
			});
			assert.equal(retained.kind, "accepted");
			assert.equal(retained.observation.phase, "violated");
			assert.equal(
				(await safety.step({ kind: "event", event: "finish", payload: {} }))
					.observation.phase,
				"violated",
			);
		} finally {
			await safety.close();
		}
	},
);

testCase(
	"commit and reconciliation oracles reject traces their provider never sees",
	async () => {
		const good = await createPaymentMonitorMachines();
		const bad = await createPaymentMonitorMachines();
		try {
			await good.ambiguousCommit.step({
				kind: "event",
				event: "observe",
				payload: paid,
			});
			assert.equal(
				(await good.ambiguousCommit.step({
					kind: "event",
					event: "finish",
					payload: {},
				})).observation.phase,
				"complete",
			);
			assert.equal(
				(await bad.ambiguousCommit.step({
					kind: "event",
					event: "finish",
					payload: {},
				})).observation.phase,
				"violated",
			);

			await good.reconciliation.step({
				kind: "event",
				event: "observe",
				payload: paid,
			});
			await good.reconciliation.step({
				kind: "event",
				event: "observe",
				payload: { ...paid, clientPaid: true, healed: true },
			});
			assert.equal(
				(await good.reconciliation.step({
					kind: "event",
					event: "finish",
					payload: {},
				})).observation.phase,
				"reconciled",
			);
			await bad.reconciliation.step({
				kind: "event",
				event: "observe",
				payload: { ...paid, healed: true },
			});
			assert.equal(
				(await bad.reconciliation.step({
					kind: "event",
					event: "finish",
					payload: {},
				})).observation.phase,
				"violated",
			);
		} finally {
			await Promise.all([
				good.safety.close(),
				good.ambiguousCommit.close(),
				good.reconciliation.close(),
				bad.safety.close(),
				bad.ambiguousCommit.close(),
				bad.reconciliation.close(),
			]);
		}
	},
);
