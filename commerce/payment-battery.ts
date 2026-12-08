import {
	type MachineSession,
	replay,
	type TestCase,
} from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import { createDeliveryMachine } from "@bonisoft3/mecha/packages/machine-test/effect-machine.ts";
import { mechaCompiler } from "../tests/mecha-compiler.ts";
import {
	expandHistories,
	type History,
	shareHistories,
} from "@bonisoft3/mecha/packages/machine-test/history.ts";
import { createPaymentAdapter, type Handler } from "./payment-adapter.ts";
import { createPaymentMachines } from "./payment-machines.ts";

export type PaymentStep =
	| {
		operation: "create" | "pay" | "read";
		request?: "pass" | "drop" | "duplicate";
		response?: "pass" | "drop";
	}
	| { webhook: "pass" | "drop" | "duplicate" | "hold" | "release" }
	| { heal: true };
export type PaymentScenario = {
	id: string;
	steps: PaymentStep[];
	ambiguous: boolean;
};

const create = { operation: "create" } as const;
const pay = { operation: "pay" } as const;
const read = { operation: "read" } as const;
const heal = { heal: true } as const;

export const paymentScenarios: PaymentScenario[] = [
	{ id: "paid-read", steps: [create, pay, heal, read], ambiguous: true },
	...[create, pay, read].flatMap((operation, index) =>
		[
			{ name: "request-lost", request: "drop" as const },
			{ name: "reply-lost", response: "drop" as const },
			{ name: "request-duplicated", request: "duplicate" as const },
		].map(({ name, ...fault }): PaymentScenario => ({
			id: `${["checkout", "payment", "read"][index]}-${name}`,
			steps: [
				...[create, pay].slice(0, index),
				{ ...operation, ...fault },
				operation,
				...index === 0 ? [pay] : [],
				heal,
				read,
			],
			ambiguous: true,
		}))
	),
	...(["pass", "drop", "duplicate", "hold"] as const).map((
		webhook,
	): PaymentScenario => ({
		id: `webhook-${webhook}`,
		steps: [
			create,
			pay,
			{ webhook },
			heal,
			...webhook === "hold" ? [{ webhook: "release" as const }] : [],
			read,
		],
		ambiguous: true,
	})),
];

// Policy charges count bounded operations, not milliseconds. Opaque adapters
// deliberately offer no restorable snapshot to the planner.
export function paymentPlanningCost(scenario: PaymentScenario): number {
	const machineDelivery = 1, providerDispatch = 5, providerInspection = 2;
	const monitors = 3 * machineDelivery;
	const physicalRequest = machineDelivery + monitors + providerDispatch +
		providerInspection;
	const issue = (request?: string) =>
		machineDelivery + providerInspection +
		(request === "drop"
			? 0
			: machineDelivery + (request === "duplicate" ? 2 : 1) * physicalRequest);
	return 7 + monitors + scenario.steps.reduce((sum, step) =>
		sum + monitors + (
			"operation" in step
				? issue(step.request)
				: "heal" in step
				? 3 * machineDelivery
				: machineDelivery + (step.webhook === "duplicate"
							? 2
							: step.webhook === "pass" || step.webhook === "release"
							? 1
							: 0) * issue()
		), 0);
}

async function composition() {
	const sessions: Record<string, MachineSession & { readonly code: string }> =
		await createPaymentMachines();
	for (const channel of ["request", "response", "webhook"] as const) {
		sessions[channel] = await createDeliveryMachine(mechaCompiler, channel);
	}
	return sessions;
}

export async function replayPaymentHistory(history: History) {
	const sessions = await composition();
	try {
		for (const test of expandHistories(history)) {
			const session = sessions[test.machine];
			if (!session) throw new Error(`unknown payment machine ${test.machine}`);
			await replay(test, session, {
				machine: test.machine,
				code: session.code,
			});
		}
	} finally {
		for (const session of Object.values(sessions)) await session.close();
	}
}

export async function runPaymentScenario(
	scenario: PaymentScenario,
	mode: "in-process" | "http",
	options: { check?: Handler } = {},
) {
	const adapter = await createPaymentAdapter(mode, options);
	const sessions: Record<string, MachineSession & { readonly code: string }> =
		{};
	const cases: Record<string, TestCase> = {};
	try {
		Object.assign(sessions, await composition());
		for (const [name, session] of Object.entries(sessions)) {
			cases[name] = {
				version: 1,
				machine: name,
				code: session.code,
				initial: await session.observe(),
				steps: [],
			};
		}
		const event = async (
			name: string,
			event: string,
			payload: unknown = {},
		) => {
			const stimulus = { kind: "event" as const, event, payload };
			const outcome = await sessions[name].step(stimulus);
			cases[name].steps.push({ stimulus, outcome });
			if (outcome.kind !== "accepted") {
				throw new Error(`${name}.${event} rejected: ${outcome.reason}`);
			}
		};
		const identities = {
			session: new Map<string, string>(),
			payment: new Map<string, string>(),
		};
		const identity = (kind: keyof typeof identities, value: string) => {
			if (!value) return "";
			const map = identities[kind];
			if (!map.has(value)) map.set(value, `${kind}-${map.size + 1}`);
			return map.get(value)!;
		};
		let healed = false,
			clientPaid = false,
			providerPaid = false,
			sessionId = "",
			paymentId = "";
		let seenWebhooks = 0;
		const pending: number[] = [], held: number[] = [];
		const observations: {
			tick: number;
			sessionId: string;
			paymentId: string;
			providerPaid: boolean;
			clientPaid: boolean;
			healed: boolean;
			pending: number[];
			held: number[];
		}[] = [];
		const observe = async () => {
			const value = { sessionId, paymentId, providerPaid, clientPaid, healed };
			for (const name of ["safety", "ambiguousCommit", "reconciliation"]) {
				await event(name, "observe", value);
			}
			observations.push({
				tick: observations.length,
				...value,
				pending: [...pending],
				held: [...held],
			});
		};
		const issue = async (step: Extract<PaymentStep, { operation: string }>) => {
			await event("request", step.request ?? "pass");
			if (step.request !== "drop") {
				await event("response", step.response ?? "pass");
			}
			const result = await adapter.issue(step.operation, {
				request: step.request,
				response: step.response,
			});
			if (result.receipts.length !== result.commits.length) {
				throw new Error("each dispatch requires a provider observation");
			}
			for (const [index, operation] of result.commits.entries()) {
				await event("provider", operation, {
					orderId: "order-1",
					idempotencyKey: "checkout-key",
				});
				const receipt = result.receipts[index];
				sessionId = identity("session", receipt.sessionId);
				paymentId = identity("payment", receipt.paymentId);
				providerPaid = receipt.providerPaid;
				const model = await sessions.provider.observe();
				if (
					model.phase !==
						(providerPaid ? "paid" : sessionId ? "open" : "absent")
				) throw new Error("provider model disagrees with adapter");
				await observe();
			}
			sessionId = identity("session", result.observation.sessionId);
			paymentId = identity("payment", result.observation.paymentId);
			providerPaid = result.observation.providerPaid;
			if (result.delivered && result.clientPaid !== null) {
				clientPaid = result.clientPaid;
			}
			while (seenWebhooks < result.webhookCount) pending.push(seenWebhooks++);
		};
		for (const step of scenario.steps) {
			if ("operation" in step) await issue(step);
			else if ("heal" in step) {
				for (const channel of ["request", "response", "webhook"]) {
					await event(channel, "heal");
				}
				healed = true;
			} else {
				await event("webhook", step.webhook);
				const deliveries = await adapter.deliverWebhook(step.webhook);
				const expected = step.webhook === "duplicate"
					? 2
					: step.webhook === "hold" || step.webhook === "drop"
					? 0
					: 1;
				if (deliveries !== expected) {
					throw new Error("webhook receiver delivery differs from schedule");
				}
				if (step.webhook === "release") {
					if (!held.length) throw new Error("no held webhook to release");
					held.shift();
				} else {
					const next = pending.shift();
					if (next === undefined) {
						throw new Error("no pending webhook to deliver");
					}
					if (step.webhook === "hold") held.push(next);
				}
				for (let delivery = 0; delivery < deliveries; delivery++) {
					await issue(read);
				}
			}
			await observe();
		}
		await event("safety", "finish");
		if (scenario.ambiguous) await event("ambiguousCommit", "finish");
		await event("reconciliation", "finish");
		const violations: string[] = [];
		for (const name of ["safety", "ambiguousCommit", "reconciliation"]) {
			if ((await sessions[name].observe()).phase === "violated") {
				violations.push(name);
			}
		}
		return {
			observations,
			machines: shareHistories(Object.values(cases)),
			violations,
		};
	} finally {
		for (const session of Object.values(sessions)) await session.close();
		await adapter.close();
	}
}

// Shrinking preserves the protocol skeleton and an actual post-heal read;
// deleting the recovery requirement would manufacture a different failure.
export async function shrinkPaymentScenario(
	scenario: PaymentScenario,
	fails: (candidate: PaymentScenario) => Promise<boolean>,
) {
	let current = structuredClone(scenario);
	for (let i = 0; i < current.steps.length;) {
		const steps = current.steps.filter((_, index) => index !== i);
		let created = false,
			paid = false,
			healed = false,
			recovered = false,
			valid = true;
		for (const step of steps) {
			if ("webhook" in step) {
				valid = false;
				break;
			}
			if ("heal" in step) {
				if (healed) valid = false;
				healed = true;
			} else {
				if (step.operation !== "create" && !created) valid = false;
				if (step.operation === "create" && step.request !== "drop") {
					created = true;
				}
				if (step.operation === "pay" && step.request !== "drop") paid = true;
				if (healed && step.operation === "read") recovered = true;
			}
		}
		const candidate = { ...current, steps };
		if (valid && paid && recovered && await fails(candidate)) {
			current = candidate;
		} else i++;
	}
	for (const [index, step] of current.steps.entries()) {
		if (!("operation" in step) || (!step.request && !step.response)) continue;
		const candidate = {
			...current,
			steps: current.steps.map((value, at) =>
				at === index ? { operation: step.operation } : value
			),
		};
		if (await fails(candidate)) current = candidate;
	}
	return current;
}
