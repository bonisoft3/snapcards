package snapcards

import pronto "github.com/bonisoft3/pronto"

code: state: migrations: "20261028_bounded_effect_jobs": operations: [{sql: up: """
	CREATE FUNCTION airlock.snapcards_enqueue_job(identifier text, payload json, job_key text, max_attempts integer)
	RETURNS void LANGUAGE sql AS $fn$
	  SELECT graphile_worker.add_job(identifier, payload,
	    job_key => encode(sha256(convert_to(job_key, 'UTF8')), 'hex'),
	    max_attempts => max_attempts);
	$fn$;
	REVOKE ALL ON FUNCTION airlock.snapcards_enqueue_job(text, json, text, integer) FROM PUBLIC;
	DO $migration$
	DECLARE source text;
	BEGIN
	  source := pg_get_functiondef('public.trg_generation_draft_status_machine()'::regprocedure);
	  IF position('graphile_worker.add_job(' in source) = 0 THEN
	    RAISE EXCEPTION 'generation trigger has no effect enqueue call';
	  END IF;
	  EXECUTE replace(source, 'graphile_worker.add_job(', 'airlock.snapcards_enqueue_job(');
	END
	$migration$;
	"""}]

// Extends pronto.#Platforms.flags with mecha-edge's external imports (pglite-icu-full,
// graphile-worker) for tests that exercise the edge cluster or PGlite migrations.
_batteryPlatforms: pronto.#Platforms.check

_battery: pronto.#Platforms.battery & {configs: ["$pronto deno.json", "$mecha services compute deno.json", "$mecha packages mecha-edge deno.json", "$mecha packages mecha-browser cluster.deno.json", "$mecha packages machine-test deno.json", "checkout-ui deno.json", "commerce deno.json", "tests deno.json"]}
_batteryImports: _battery.imports
_platformFlags:  _battery.flags

loop: surface: checks: "effect-queue": {
	verb: "test"
	cmds: [
		"\(pronto.#Platforms.rule); deno test \(_platformFlags) --allow-read --allow-env --allow-sys=homedir --allow-run=cue tests/generation-recovery.test.js tests/cortex-snapshot-parity.test.ts tests/legacy-generation.test.js",
	]
	note: "browser generation recovery and snapshot parity retain their authored checks"
}
