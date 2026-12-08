import { compileMechaReducer, type MechaReducerMachine } from "@bonisoft3/pronto/mecha-reducer.ts";
import { instrument } from "@bonisoft3/omnishell/instrument.ts";
import ses from "@bonisoft3/omnishell/interpreter/vendor/ses.umd.min.js" with {
	type: "text",
};
import { mechaExecutor } from "@bonisoft3/omnishell/test/mecha-local.ts";
import type { MechaCompiler } from "@bonisoft3/mecha/packages/machine-test/effect-machine.ts";

const terminal = { instrument, ses };

/** Compiles a reducer as the emitter does and runs it in the terminal's
 * metered cage: the compiler the effect fixtures and the payment monitors run
 * on, so they take the same reducer and scheduler path as the application's
 * machines. It lives here because an app may import every platform tree;
 * pronto, installed, has no sibling tree to reach. */
export const mechaCompiler: MechaCompiler<MechaReducerMachine> = async (
	spec,
	rules,
) => {
	const reduced = await compileMechaReducer(spec, rules, terminal);
	const run = await mechaExecutor(reduced.source, spec.fuel);
	const hash = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(reduced.source),
	);
	return {
		code: Array.from(
			new Uint8Array(hash),
			(byte) => byte.toString(16).padStart(2, "0"),
		).join(""),
		execute: async (input: unknown) => await run(input),
	};
};
