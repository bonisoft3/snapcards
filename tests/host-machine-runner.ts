import { hostClock } from "./host-clock.ts";
import { createCheckoutAdapter } from "../checkout-ui/host-adapter.ts";
import { createMapAdapter } from "../shell/units/delivery-map/host-adapter.ts";
/// <reference lib="dom" />
import { type Browser, chromium, type Page } from "playwright";
import { assertBattery } from "@bonisoft3/mecha/packages/machine-test/battery.ts";
import { browserConcurrency, planHostMachines, reportHostMachines } from "@bonisoft3/mecha/packages/machine-test/host-machine-battery.ts";
import {
	executeMachineSchedule,
	type MachineAdapter,
	MachineExecutionError,
	type MachineExecutionReport,
} from "@bonisoft3/mecha/packages/machine-test/test-machine.ts";
import {
	hostGeneratedFuel,
	hostMachineCatalog,
	hostWorkers,
} from "./host-machines.ts";
import { partitionHostCatalog } from "./host-tier.ts";
import { writeBatteryReport } from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";
import { createHostBrowserAdapter } from "./host-browser-adapter.ts";
import type { CommerceCheckout } from "./host-commerce-adapter.ts";
import { batterySeed } from "@bonisoft3/mecha/packages/machine-test/seed.ts";

export async function runHostMachines(options: {
	base: string;
	api?: string;
	checkout: CommerceCheckout;
	browserArgs: string[];
	ready(page: Page): Promise<void>;
}): Promise<number> {
	const started = performance.now();
	const { seed, source } = batterySeed();
	console.log(`acceptance: seed ${seed} (${source})`);
	const filter = Deno.env.get("CASE_FILTER");
	const rawCatalog = hostMachineCatalog(filter);
	const partitioned = partitionHostCatalog(rawCatalog);
	const catalog = partitioned.playwright;
	const linkedomMandatory = partitioned.linkedom.cases.filter((test) =>
		test.selection === "mandatory"
	).length;
	const playwrightMandatory = catalog.cases.filter((test) =>
		test.selection === "mandatory"
	).length;
	console.log(
		`acceptance: ${linkedomMandatory} linkedom mandatory (demoted to parity), ${playwrightMandatory} playwright mandatory`,
	);
	const executable = Deno.env.get("MECHA_Z3_EXECUTABLE");
	if (!executable) {
		throw Error("MECHA_Z3_EXECUTABLE must name the pinned native solver");
	}
	const generatedFuelBudget = hostGeneratedFuel(
		Deno.env.get("HOST_GENERATED_FUEL"),
	);
	const workers = hostWorkers(Deno.env.get("HOST_WORKERS"));
	const concurrency = Math.min(workers, browserConcurrency(
		Number(Deno.env.get("SAYT_CPUS") ?? navigator.hardwareConcurrency),
	));
	const { compiled, plan, mandatoryIndependentFuel } = await planHostMachines(catalog, {
		workers,
		generatedFuelBudget,
		seed,
		executable: { path: executable, version: "4.15.4" },
		requiredCase: filter,
		obligationWeight: (id) => /^(transition|visual|parity):/.test(id) ? 1 : 0,
	});
	const directory = new URL(
		"../.pronto/development/batteries/",
		import.meta.url,
	);
	await Deno.mkdir(directory, { recursive: true });
	const planningMs = performance.now() - started;
	if (plan.status !== "sat") {
		await Deno.writeTextFile(
			new URL("host-machine-plan.json", directory),
			JSON.stringify({ plan, planningMs }) + "\n",
		);
		throw Error(`Host machine planning ${plan.status}`);
	}
	if (!plan.budget) {
		throw Error("Host planning requires a generated fuel allowance");
	}
	console.log(
		`Host machines: ${playwrightMandatory} mandatory, ${plan.cases.length} selected, ${workers} planned worker(s), ${concurrency} concurrent; fuel ${
			JSON.stringify(plan.budget)
		}`,
	);
	Deno.env.set("PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS", "1");
	const visualFloors = JSON.parse(
		await Deno.readTextFile(new URL("../.pronto/shell/index.json", import.meta.url)),
	).floors;
	const visualEvidence: unknown[] = [];
	let visualScreenshotSeq = 0;
	let browserPromise: Promise<Browser> | undefined;
	const getBrowser = () =>
		browserPromise ??= chromium.launch({
			args: [
				"--ignore-certificate-errors",
				"--no-sandbox",
				"--disable-setuid-sandbox",
				...options.browserArgs,
			],
		});
	let execution: MachineExecutionReport | undefined;
	let failure: unknown;
	try {
		execution = await executeMachineSchedule(
			plan,
			compiled,
			() => {
				let active: MachineAdapter | undefined;
				const current = () => {
					if (!active) throw Error("No host machine adapter is open");
					return active;
				};
				return {
					async open(machine) {
						if (active) {
							throw Error("Previous host machine adapter is still open");
						}
						const input = machine.input as { target?: string };
						switch (input.target) {
							case "checkout-ui":
								active = createCheckoutAdapter({ browser: getBrowser });
								break;
							case "delivery-map":
								active = createMapAdapter({ browser: getBrowser });
								break;
							case undefined:
								active = createHostBrowserAdapter({
									...options,
									visualFloors,
									browser: getBrowser,
									visualEvidence: async (evidence, page) => {
										const screenshot =
											`host-visual-${visualScreenshotSeq++}.png`;
										await Deno.writeFile(
											new URL(screenshot, directory),
											await page.screenshot(),
										);
										visualEvidence.push({
											...evidence as Record<string, unknown>,
											screenshot,
										});
									},
								});
								break;
							default:
								throw Error(`Unknown host machine target: ${input.target}`);
						}
						await active.open(machine);
					},
					transition: (operation, transition, machine) =>
						current().transition(operation, transition, machine),
					assert: (assertion, machine) => current().assert(assertion, machine),
					async close() {
						if (!active) return;
						try {
							await current().close();
						} finally {
							active = undefined;
						}
					},
				};
			},
			{ concurrency },
		);
	} catch (error) {
		failure = error;
		if (error instanceof MachineExecutionError) execution = error.report;
	} finally {
		if (browserPromise) {
			const live = await browserPromise.catch(() => undefined);
			await live?.close();
		}
		await Deno.writeTextFile(
			new URL("host-machine-plan.json", directory),
			JSON.stringify(
				{
					plan,
					mandatoryIndependentFuel,
					timingSemantics:
						"Case times include shared prefixes; check trace events include their nested assertion times.",
					bounds: rawCatalog.bounds,
					omittedAuthored: rawCatalog.omittedAuthored,
					authored: catalog.cases.filter((test) =>
						test.selection === "mandatory"
					).map((test) => ({
						id: test.id,
						machine: test.machine,
						covers: test.covers,
					})),
					coverageScope:
						"Test-machine transitions and named observations; not application-arrow or complete acceptance-contract coverage.",
					clock: hostClock,
					visualEvidence,
					execution,
					advisory: { planningMs, totalMs: performance.now() - started },
					failure: failure instanceof Error ? failure.message : failure,
				},
				null,
				2,
			) + "\n",
		);
	}
	if (!execution) throw failure ?? Error("No host execution report");
	const report = reportHostMachines({ compiled, plan }, catalog.cases, execution, {
		seed,
		host: "playwright-chromium",
		isolation: "shared",
	});
	for (const result of report.cases) {
		if (result.status !== "skipped") console.log(`${result.status.toUpperCase()} ${result.id}`);
	}
	await writeBatteryReport("acceptance", report, new URL("../", import.meta.url), directory);
	if (failure) throw failure;
	assertBattery(report);
	console.log(
		`acceptance: ${report.statuses.passed}/${plan.cases.length} PASS (${playwrightMandatory} mandatory; generated fuel ${plan.budget.generatedFuel}/${generatedFuelBudget})`,
	);
	return 0;
}
