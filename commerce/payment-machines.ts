import type { MechaReducerMachine } from "@bonisoft3/pronto/mecha-reducer.ts";
import { mechaCompiler } from "../tests/mecha-compiler.ts";
import {
	createEffectMachine,
	type EffectMachineSession,
} from "@bonisoft3/mecha/packages/machine-test/effect-machine.ts";

const orderId = "order-1";
const idempotencyKey = "checkout-key";

const text = (maxLength: number, values?: string[]) => ({
	type: "string" as const,
	maxLength,
	...(values === undefined ? {} : { values }),
});
const boolean = { type: "boolean" as const };
const empty = { type: "object" as const, fields: {} };
const paymentRequest = {
	type: "object" as const,
	fields: {
		orderId: text(7, [orderId]),
		idempotencyKey: text(12, [idempotencyKey]),
	},
};
const observation = {
	type: "object" as const,
	fields: {
		sessionId: text(64),
		paymentId: text(64),
		providerPaid: boolean,
		clientPaid: boolean,
		healed: boolean,
	},
};

const providerState = {
	type: "object" as const,
	fields: {
		phase: text(6, ["absent", "open", "paid"]),
		orderId: text(7, [orderId]),
		idempotencyKey: text(12, [idempotencyKey]),
		sessionId: text(64),
		paymentId: text(64),
	},
};

export const paymentProviderSpec: MechaReducerMachine = {
	name: "payment_provider",
	version: 1,
	fuel: 1000,
	initial: "absent",
	initialize: { reduce: "initial", input: empty },
	state: providerState,
	view: providerState,
	contracts: {
		create: { reads: [], writes: ["sessionId"] },
		pay: { reads: [], writes: ["paymentId"] },
	},
	events: {
		create: { tier: "omnishell", payload: paymentRequest },
		pay: { tier: "omnishell", payload: paymentRequest },
		read: { tier: "omnishell", payload: paymentRequest },
	},
	states: {
		absent: {
			final: false,
			on: { create: { target: "open", reduce: "create" } },
		},
		open: {
			final: false,
			on: {
				create: { reduce: "create" },
				pay: { target: "paid", reduce: "pay" },
				read: {},
			},
		},
		paid: {
			final: false,
			on: { create: { reduce: "create" }, pay: { reduce: "pay" }, read: {} },
		},
	},
};

const paymentProviderRules = `
return {
  initial: () => ({ phase: "absent", orderId: "order-1", idempotencyKey: "checkout-key", sessionId: "", paymentId: "" }),
  invariant: state =>
    (state.phase === "absent" && state.sessionId === "" && state.paymentId === "") ||
    (state.phase === "open" && state.sessionId === "checkout-order-1" && state.paymentId === "") ||
    (state.phase === "paid" && state.sessionId === "checkout-order-1" && state.paymentId === "payment-order-1"),
  create: ({context: state}) => ({...state, sessionId: "checkout-order-1"}),
  pay: ({context: state}) => ({...state, paymentId: "payment-order-1"}),
  project: state => ({...state}),
};`;

const safetyState = {
	type: "object" as const,
	fields: {
		phase: text(8, ["watching", "violated"]),
		sessionId: text(64),
		paymentId: text(64),
		violated: boolean,
	},
};

export const paymentSafetySpec: MechaReducerMachine = {
	name: "payment_safety",
	version: 1,
	fuel: 1000,
	initial: "watching",
	initialize: { reduce: "initial", input: empty },
	state: safetyState,
	view: safetyState,
	contracts: {
		observe: {
			reads: ["sessionId", "paymentId", "providerPaid", "clientPaid"],
			writes: ["sessionId", "paymentId", "violated"],
		},
		violated: { reads: [] },
	},
	events: {
		observe: { tier: "mecha", payload: observation },
		finish: { tier: "mecha", payload: empty },
	},
	states: {
		watching: {
			final: false,
			on: { observe: { reduce: "observe" }, finish: {} },
			always: [{ target: "violated", guard: ["violated"] }],
		},
		violated: {
			final: false,
			on: { observe: { reduce: "observe" }, finish: {} },
		},
	},
};

const paymentSafetyRules = `
return {
  initial: () => ({phase: "watching", sessionId: "", paymentId: "", violated: false}),
  invariant: state => state.violated === (state.phase === "violated") || state.phase === "watching",
  observe: ({context: state, event}) => {
    const changedSession = state.sessionId !== "" && state.sessionId !== event.sessionId;
    const changedPayment = event.providerPaid && state.paymentId !== "" && state.paymentId !== event.paymentId;
    const missingReceipt = event.providerPaid && (event.sessionId === "" || event.paymentId === "");
    const prematureCompletion = event.clientPaid && !event.providerPaid;
    return {
      ...state,
      sessionId: state.sessionId === "" ? event.sessionId : state.sessionId,
      paymentId: event.providerPaid && state.paymentId === "" ? event.paymentId : state.paymentId,
      violated: state.violated || changedSession || changedPayment || missingReceipt || prematureCompletion,
    };
  },
  violated: ({context: state}) => state.violated,
  project: state => ({...state}),
};`;

const ambiguousState = {
	type: "object" as const,
	fields: {
		phase: text(9, [
			"watching",
			"reached",
			"finishing",
			"complete",
			"violated",
		]),
		reached: boolean,
		finished: boolean,
		violated: boolean,
	},
};

export const ambiguousCommitSpec: MechaReducerMachine = {
	name: "payment_ambiguous_commit",
	version: 1,
	fuel: 1000,
	initial: "watching",
	initialize: { reduce: "initial", input: empty },
	state: ambiguousState,
	view: ambiguousState,
	contracts: {
		observe: { reads: ["providerPaid", "clientPaid"], writes: ["reached"] },
		finish: { reads: [], writes: ["finished", "violated"] },
		reached: { reads: [] },
		finished: { reads: [] },
		violated: { reads: [] },
	},
	events: {
		observe: { tier: "mecha", payload: observation },
		finish: { tier: "mecha", payload: empty },
	},
	states: {
		watching: {
			final: false,
			on: {
				observe: { reduce: "observe" },
				finish: { target: "finishing", reduce: "finish" },
			},
			always: [{ target: "reached", guard: ["reached"] }],
		},
		reached: {
			final: false,
			on: {
				observe: { reduce: "observe" },
				finish: { target: "finishing", reduce: "finish" },
			},
		},
		finishing: {
			final: false,
			on: {},
			always: [{ target: "violated", guard: ["violated"] }, {
				target: "complete",
				guard: ["finished"],
			}],
		},
		complete: { final: true, on: {} },
		violated: { final: false, on: { observe: { reduce: "observe" } } },
	},
};

const ambiguousCommitRules = `
return {
  initial: () => ({phase: "watching", reached: false, finished: false, violated: false}),
  invariant: state => typeof state.reached === "boolean" && typeof state.finished === "boolean" && typeof state.violated === "boolean",
  observe: ({context: state, event}) => ({...state, reached: state.reached || (event.providerPaid && !event.clientPaid)}),
  finish: ({context: state}) => ({...state, finished: true, violated: !state.reached}),
  reached: ({context: state}) => state.reached,
  finished: ({context: state}) => state.finished,
  violated: ({context: state}) => state.violated,
  project: state => ({...state}),
};`;

const reconciliationState = {
	type: "object" as const,
	fields: {
		phase: text(10, ["watching", "finishing", "reconciled", "violated"]),
		providerPaid: boolean,
		clientPaid: boolean,
		healed: boolean,
		finished: boolean,
		reconciled: boolean,
		violated: boolean,
	},
};

export const paymentReconciliationSpec: MechaReducerMachine = {
	name: "payment_reconciliation",
	version: 1,
	fuel: 1000,
	initial: "watching",
	initialize: { reduce: "initial", input: empty },
	state: reconciliationState,
	view: reconciliationState,
	contracts: {
		observe: {
			reads: ["providerPaid", "clientPaid", "healed"],
			writes: ["providerPaid", "clientPaid", "healed"],
		},
		finish: { reads: [], writes: ["finished", "reconciled", "violated"] },
		reconciled: { reads: [] },
		violated: { reads: [] },
	},
	events: {
		observe: { tier: "mecha", payload: observation },
		finish: { tier: "mecha", payload: empty },
	},
	states: {
		watching: {
			final: false,
			on: {
				observe: { reduce: "observe" },
				finish: { target: "finishing", reduce: "finish" },
			},
		},
		finishing: {
			final: false,
			on: {},
			always: [{ target: "violated", guard: ["violated"] }, {
				target: "reconciled",
				guard: ["reconciled"],
			}],
		},
		reconciled: { final: true, on: {} },
		violated: { final: false, on: { observe: { reduce: "observe" } } },
	},
};

const paymentReconciliationRules = `
return {
  initial: () => ({phase: "watching", providerPaid: false, clientPaid: false, healed: false, finished: false, reconciled: false, violated: false}),
  invariant: state =>
    (!state.reconciled || state.phase === "reconciled" || state.phase === "finishing") &&
    (!state.violated || state.phase === "violated" || state.phase === "finishing"),
  observe: ({context: state, event}) => ({...state, providerPaid: event.providerPaid, clientPaid: event.clientPaid, healed: state.healed || event.healed}),
  finish: ({context: state}) => {
    const reconciled = state.healed && state.providerPaid === state.clientPaid;
    return {...state, finished: true, reconciled, violated: !reconciled};
  },
  reconciled: ({context: state}) => state.reconciled,
  violated: ({context: state}) => state.violated,
  project: state => ({...state}),
};`;

export async function createPaymentProviderMachine(): Promise<
	EffectMachineSession
> {
	return await createEffectMachine(mechaCompiler, paymentProviderSpec, paymentProviderRules);
}

export async function createPaymentMonitorMachines(): Promise<{
	safety: EffectMachineSession;
	ambiguousCommit: EffectMachineSession;
	reconciliation: EffectMachineSession;
}> {
	const [safety, ambiguousCommit, reconciliation] = await Promise.all([
		createEffectMachine(mechaCompiler, paymentSafetySpec, paymentSafetyRules),
		createEffectMachine(mechaCompiler, ambiguousCommitSpec, ambiguousCommitRules),
		createEffectMachine(mechaCompiler, paymentReconciliationSpec, paymentReconciliationRules),
	]);
	return { safety, ambiguousCommit, reconciliation };
}

export async function createPaymentMachines(): Promise<{
	provider: EffectMachineSession;
	safety: EffectMachineSession;
	ambiguousCommit: EffectMachineSession;
	reconciliation: EffectMachineSession;
}> {
	const [provider, monitors] = await Promise.all([
		createPaymentProviderMachine(),
		createPaymentMonitorMachines(),
	]);
	return { provider, ...monitors };
}
