import {
	baseUrl,
	browserArgs,
	liveCheckout,
	readerOrigin,
	waitForPronto,
} from "./host-services.ts";
import { runHostMachines } from "./host-machine-runner.ts";
import { JOURNEY_IDS, runHostJourneys } from "./host-journeys.ts";

if (import.meta.main) {
	const profile = Deno.env.get("HOST_BATTERY_PROFILE") ?? "planned";
	if (profile !== "planned") {
		throw Error(
			`Unsupported HOST_BATTERY_PROFILE: ${profile}; compare the legacy suite from its pinned revision`,
		);
	}
	const api = await baseUrl(Deno.args[0] ?? ".");
	const filter = Deno.env.get("CASE_FILTER");
	const journeyOnly = filter !== undefined && JOURNEY_IDS.has(filter);
	let code = journeyOnly ? 0 : await runHostMachines({
		base: readerOrigin(api),
		api,
		checkout: liveCheckout,
		browserArgs: browserArgs(),
		ready: waitForPronto,
	});
	if (code === 0 && (filter === undefined || journeyOnly)) {
		code = await runHostJourneys({
			api,
			browserArgs: browserArgs(),
			filter,
			directory: new URL("../.pronto/development/batteries/", import.meta.url),
		});
	}
	Deno.exit(code);
}
