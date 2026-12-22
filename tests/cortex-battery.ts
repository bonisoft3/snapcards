import { verification } from "@bonisoft3/pronto/verification-files.ts";
import { cortexStepFuel } from "@bonisoft3/mecha/packages/machine-test/cortex-planning.ts";
import {
	oracleInputProjections,
	oracleInputSql,
} from "./cortex-oracle-inputs.ts";
import { evaluateCortexPredicate } from "@bonisoft3/mecha/packages/machine-test/cel-oracle.ts";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import { createDatabase } from "@bonisoft3/mecha/packages/mecha-browser/src/database.ts";
import { browserTier } from "@bonisoft3/mecha/packages/mecha-browser/fence.ts";
import { ForkableDatabase } from "@bonisoft3/mecha/packages/machine-test/snapshot.ts";
import {
	installInvariants,
	type InvariantMap,
} from "@bonisoft3/mecha/packages/machine-test/invariants.ts";
import {
	CortexSession,
	cortexSessionClockSql,
	type CortexTrace,
} from "@bonisoft3/mecha/packages/machine-test/cortex-session.ts";
import {
	type CortexEffectStep,
	createCortexEffects,
} from "@bonisoft3/mecha/packages/machine-test/cortex-effects.ts";
import { edgeDeployment } from "@bonisoft3/mecha/packages/mecha-edge/src/dispatch.ts";
import { parseConfig } from "@bonisoft3/mecha/services/airlock/config.ts";
import {
	arrowId,
	type InputRead,
	type Observation,
	type Recorded,
	reducerGraph,
	type TestCase,
} from "@bonisoft3/mecha/packages/machine-test/cases.ts";
import {
	rowGraph,
	type RowMachine,
} from "@bonisoft3/mecha/packages/machine-test/row-session.ts";
import { emitCortexCoverageSql } from "@bonisoft3/pronto/cortex-coverage.ts";
import {
	installCortexInputSql,
	installCortexTraceSql,
} from "@bonisoft3/pronto/cortex-machine.ts";
import {
	baselineScripts,
	boundedSql,
	upgradeScripts,
} from "./cortex-cluster.ts";
import {
	type CortexCase,
	sqlOracleCount,
} from "./cortex-cases.ts";

import {
	executeProviderStep,
	installProviderSql,
	providerProjections,
} from "./cortex-provider.ts";
import { executeRejectedSql } from "./cortex-rejections.ts";

const providerRuntime = Promise.all([
	new URL("./cortex-provider.ts", import.meta.url),
	new URL("../effects/illustrate-card.js", import.meta.url),
].map((url) => Deno.readTextFile(url)));

type Step = CortexCase["steps"][number];
const tables = [
	"card_set",
	"flashcard",
	"card_art",
	"deck_level",
	"deck_progress",
	"generation_draft",
];
const projections = [
	...oracleInputProjections,
	...providerProjections,
	...tables.map((name) => ({
		name,
		sql:
			`SELECT (to_jsonb(t) - 'created_at' - 'updated_at' - 'ordinal' - 'txid' - 'transaction_id')::text AS row FROM public.${name} t ORDER BY id`,
	})),
	{
		name: "effects",
		sql:
			'SELECT key,effect,"row",input,entered,outcome FROM airlock.external_effect_ledger ORDER BY key',
	},
	{
		name: "queue",
		sql:
			"SELECT key,payload->>'key' AS effect_key FROM graphile_worker._private_jobs ORDER BY key, payload::text",
	},
];

export const cortexCode = (artifacts: unknown) =>
	createHash("sha256").update(
		JSON.stringify({
			artifacts,
			traceSchema: installCortexTraceSql(),
			inputSchema: installCortexInputSql([]),
			clock: cortexSessionClockSql,
		}),
	).digest("hex");

export async function prepareCortexFixture() {
	const app = fileURLToPath(new URL("../", import.meta.url));
	const pronto = fileURLToPath(import.meta.resolve("@bonisoft3/pronto/"));
	const configUrl = new URL("../config.json", import.meta.url);
	const [
		compiled,
		inputsText,
		machines,
		declarationsText,
		scripts,
		upgrades,
		bounded,
		configText,
		flagsText,
	] = await Promise.all([
		emitCortexCoverageSql(app, pronto),
		Deno.readTextFile(new URL("../.pronto/check-inputs.json", import.meta.url)),
		verification(app).then(files => files.rows()),
		Deno.readTextFile(
			new URL("../.pronto/airlock/effects.json", import.meta.url),
		),
		baselineScripts(),
		upgradeScripts(),
		boundedSql(),
		Deno.readTextFile(configUrl),
		Deno.readTextFile(new URL("../flags.flagd.json", import.meta.url)),
	]);
	const inputs = JSON.parse(inputsText);
	const declarations = JSON.parse(declarationsText).effects;
	const deployment = edgeDeployment(parseConfig(configText, configUrl.pathname), {
		PRONTO_DEPLOYMENT: "production",
	});
	const flags = JSON.parse(flagsText);
	const identity = {
		oracleInputSql,
		provider: {
			schema: installProviderSql,
			deployment,
			flags,
			runtime: await providerRuntime,
		},
		scripts,
		upgrades,
		bounded,
		compiled,
		declarations,
		projections,
		invariants: (inputs.invariants ?? {}) as InvariantMap,
	};
	return {
		identity,
		machines: Object.values(machines).filter((machine) =>
			(machine as RowMachine).cortex
		) as RowMachine[],
	};
}

export type CortexPreparation = Awaited<
	ReturnType<typeof prepareCortexFixture>
>;

export function cortexRootSql({ identity }: CortexPreparation): string[] {
	return [
		...identity.scripts.map((script) => browserTier(script.sql)),
		browserTier(identity.bounded),
		...identity.upgrades.map(browserTier),
		installCortexTraceSql(),
		installCortexInputSql(identity.compiled.cells),
		cortexSessionClockSql,
		identity.provider.schema,
		identity.oracleInputSql,
		identity.compiled.sql,
	];
}

export async function cortexRootImage(
	prepared: CortexPreparation,
): Promise<Blob> {
	const database = await ForkableDatabase.create({}, createDatabase);
	try {
		return await database.use(async (db) => {
			for (const sql of cortexRootSql(prepared)) await db.exec(sql);
			await db.query("SELECT pronto_flags.seed($1, $2, $3)", [
				"test-release",
				prepared.identity.provider.flags,
				prepared.identity.provider.deployment.section.flags,
			]);
			await installInvariants(db, prepared.identity.invariants);
			return await db.dumpDataDir("none");
		});
	} finally {
		await database.close();
	}
}

export async function cortexFixture(
	prepared?: CortexPreparation,
	rootImage?: Blob,
) {
	const preparation = prepared ?? await prepareCortexFixture();
	const { identity, machines } = preparation;
	const { compiled, declarations, projections } = identity;
	const code = cortexCode(identity);
	let initialImage = rootImage;
	const database = await ForkableDatabase.create({}, (options) => {
		const image = initialImage;
		initialImage = undefined;
		return createDatabase({
			...options,
			...(image ? { loadDataDir: image } : {}),
		});
	});
	let ownsDatabase = true;
	try {
		if (!rootImage) {
			await database.use(async (db) => {
				for (const sql of cortexRootSql(preparation)) await db.exec(sql);
				await db.query("SELECT pronto_flags.seed($1, $2, $3)", [
					"test-release",
					identity.provider.flags,
					identity.provider.deployment.section.flags,
				]);
				await installInvariants(db, identity.invariants);
			});
		}
		const bindings = new Map(
			compiled.traces.map((
				t,
			) => [JSON.stringify([t.table, t.field, t.state, t.event, t.branch]), t]),
		);
		const session = new CortexSession(database, {
			code,
			projections,
			async resetReads(db) {
				await db.exec("DELETE FROM machine_test.cortex_reads");
			},
			async reads(db) {
				return (await db.query<InputRead>(
					"SELECT key,present,value FROM machine_test.cortex_reads ORDER BY key",
				)).rows;
			},
			async execute(db, input) {
				const step = input as Step;
				if ("sql" in step) {
					if (step.rejects) {
						await executeRejectedSql(db as PGlite, step);
					} else if (step.params?.length) await db.query(step.sql, step.params);
					else await db.exec(step.sql);
				} else if ("provider" in step) {
					await executeProviderStep(
						db as PGlite,
						declarations,
						identity.provider.deployment,
						step,
					);
				} else {await createCortexEffects(db as PGlite, declarations).step(
						step as CortexEffectStep,
					);}
			},
			async traces(db) {
				const { rows } = await db.query<
					{
						state: string;
						field: string;
						event: string;
						branch: number;
						key: string;
						index: number;
						target: string;
						relation: string;
						row_key: unknown;
					}
				>("SELECT state,field,event,branch,key,index,target,relation,row_key FROM machine_test.cortex_trace ORDER BY id");
				return rows.map((row): CortexTrace => {
					const table = row.relation.replace(/^public\./, "").replaceAll(
						'"',
						"",
					);
					const binding = bindings.get(
						JSON.stringify([
							table,
							row.field,
							row.state,
							row.event,
							row.branch,
						]),
					);
					if (
						!binding || binding.key !== row.key || binding.index !== row.index
					) throw new Error(`undeclared Cortex trace ${JSON.stringify(row)}`);
					return {
						machine: binding.machine,
						instance: row.row_key,
						state: row.state,
						key: row.key,
						index: row.index,
						from: row.state,
						to: row.target,
					};
				});
			},
		});
		ownsDatabase = false;
		return {
			session: await session.freeze(),
			identity,
			traces: compiled.traces,
			machines,
		};
	} catch (error) {
		if (ownsDatabase) await database.close();
		throw error;
	}
}

export const cortexPlanningCost = (scenario: CortexCase) =>
	20 + [...scenario.seed, ...scenario.steps].reduce((cost, step) =>
		cost + cortexStepFuel(step), 0) +
	scenario.assertions.length + scenario.requires.length;

export function assertCortexRequirements(
	scenario:
		& Pick<CortexCase, "id" | "requires">
		& Partial<Pick<CortexCase, "assertions">>,
	steps: Recorded[],
) {
	assert.ok(
		scenario.requires.length > 0 || (scenario.assertions?.length ?? 0) > 0,
		`${scenario.id}: no required transitions or independent assertions`,
	);
	const traces = steps.flatMap((step) => step.outcome.trace as CortexTrace[]);
	const obligations = [
		...scenario.requires.map((required) => JSON.stringify(required)),
		...(scenario.assertions ?? []).map((oracle) =>
			`oracle:${scenario.id}:${oracle.id}`
		),
	];
	for (const required of scenario.requires) {
		assert.ok(
			traces.some((trace) =>
				Object.entries(required).every(([key, value]) =>
					trace[key as keyof CortexTrace] === value
				)
			),
			`${scenario.id}: missing required transition ${JSON.stringify(required)}`,
		);
	}
	return {
		required: obligations,
		covered: obligations,
		missing: [] as string[],
	};
}

export function validateCortexCases(
	fixture: Pick<Awaited<ReturnType<typeof cortexFixture>>, "traces">,
	candidates: readonly CortexCase[],
) {
	assert.equal(
		new Set(candidates.map((test) => test.id)).size,
		candidates.length,
		"duplicate Cortex case",
	);
	for (const scenario of candidates) {
		for (const step of [...scenario.seed, ...scenario.steps]) {
			if ("sql" in step && step.rejects) {
				assert.ok(
					step.rejects.message.length > 0,
					`${scenario.id}: rejection needs a specific message`,
				);
			}
		}
		assert.ok(
			scenario.assertions.every((oracle) =>
				Number(typeof oracle.sql === "string") +
						Number(typeof oracle.cel === "string") === 1
			),
			`${scenario.id}: oracle needs exactly one SQL query or CEL predicate`,
		);
		assert.ok(
			scenario.assertions.every((oracle) => !oracle.rejects),
			`${scenario.id}: oracles cannot expect write rejections`,
		);
		assert.ok(
			scenario.requires.length + scenario.assertions.length > 0,
			`${scenario.id}: no obligations`,
		);
		assert.equal(
			new Set(scenario.assertions.map((oracle) => oracle.id)).size,
			scenario.assertions.length,
			`${scenario.id}: duplicate oracle`,
		);
		for (const required of scenario.requires) {
			assert.ok(
				fixture.traces.some((trace) =>
					["machine", "state", "key", "index", "to"].every((key) =>
						!(key in required) ||
						trace[key as keyof typeof trace] ===
							required[key as keyof typeof required]
					)
				),
				`${scenario.id}: undeclared required transition ${
					JSON.stringify(required)
				}`,
			);
		}
	}
}

export async function checkCortexCase(
	session:
		& Pick<CortexSession, "code">
		& Partial<Pick<CortexSession, "readOnlyQuery">>,
	scenario: CortexCase,
	steps: Recorded[],
	initial: Observation,
) {
	const obligations = assertCortexRequirements(scenario, steps);
	for (const oracle of scenario.assertions) {
		if (oracle.cel !== undefined) {
			assert.equal(
				evaluateCortexPredicate(
					oracle.cel,
					steps.at(-1)?.outcome.observation ?? initial,
					`${scenario.id}: ${oracle.id}`,
				),
				true,
				`${scenario.id}: ${oracle.id}`,
			);
			continue;
		}
		assert.ok(
			session.readOnlyQuery,
			"SQL assertions require a read-only oracle session",
		);
		assert.deepEqual(
			await session.readOnlyQuery(oracle.sql, oracle.params),
			oracle.expected,
			`${scenario.id}: ${oracle.id}`,
		);
	}
	return {
		test: {
			version: 1,
			machine: "snapcards-cortex",
			code: session.code,
			initial,
			steps,
		} as TestCase,
		scenario: {
			id: scenario.id,
			planningCost: cortexPlanningCost(scenario),
			assertions: scenario.assertions.length,
			sqlAssertions: sqlOracleCount(scenario),
			obligations,
		},
	};
}

export type CortexCapturedCase = {
	id: string;
	checked: Awaited<ReturnType<typeof checkCortexCase>>;
};
export type CortexBatteryOptions = {
	capture?: (captured: CortexCapturedCase) => void | Promise<void>;
};

export function cortexCoverage(machines: RowMachine[], cases: TestCase[]) {
	return machines.map((machine) => {
		const graph = rowGraph(machine);
		const declared = [
			...new Set([
				...reducerGraph(graph.spec).arrows.map(arrowId),
				...graph.unsupported.filter((id) => id.startsWith("[")),
			]),
		].sort();
		const witnessed = new Set(
			cases.flatMap((test) =>
				test.steps.flatMap((step) =>
					(step.outcome.trace as CortexTrace[]).filter((trace) =>
						trace.machine === machine.name
					).map(arrowId)
				)
			),
		);
		for (const id of witnessed) {
			if (!declared.includes(id)) {
				throw new Error(`undeclared ${machine.name} arrow ${id}`);
			}
		}
		const categories = ["facts", "invoke", "command"].map((category) => {
			const arrows = declared.filter((id) => {
				const key = JSON.parse(id)[1] as string;
				return (key.startsWith("facts.")
					? "facts"
					: key.startsWith("invoke:")
					? "invoke"
					: "command") === category;
			});
			return {
				category,
				declared: arrows.length,
				covered: arrows.filter((id) => witnessed.has(id)).length,
			};
		});
		return {
			machine: machine.name,
			categories,
			declared,
			covered: [...witnessed].sort(),
			gaps: declared.filter((id) => !witnessed.has(id)).map((arrow) => ({
				arrow,
				reason: "no reachable witness in the finite candidate set",
			})),
		};
	});
}

export type CortexReport = {
	version: 1;
	host: string;
	code: string;
	cases: TestCase[];
	scenarios: Awaited<ReturnType<typeof checkCortexCase>>["scenario"][];
	rowReports: ReturnType<typeof cortexCoverage>;
	execution: {
		elapsedMs: number;
		deliveries: number;
		forks: number;
		opens: number;
		checkpoints: number;
		assertions: number;
		oracleQueries: number;
		independentDeliveries: number;
	};
};
