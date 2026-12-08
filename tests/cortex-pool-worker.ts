import { serveWorker } from "@bonisoft3/mecha/packages/machine-test/worker-pool.ts";
import { cortexFixture, type CortexPreparation } from "./cortex-battery.ts";
import {
	type CortexPlanJob,
	executeCortexPlan,
} from "./cortex-plan-execution.ts";

serveWorker({
	initialize: ({ prepared, rootImage }: {
		prepared: CortexPreparation;
		rootImage?: Blob;
	}) => cortexFixture(prepared, rootImage),
	run: (
		cases: CortexPlanJob,
		fixture: Awaited<ReturnType<typeof cortexFixture>>,
	) => executeCortexPlan(fixture, cases),
	close: (fixture: Awaited<ReturnType<typeof cortexFixture>>) =>
		fixture.session.close(),
});
