package snapcards

import pronto "github.com/bonisoft3/pronto"

loop: surface: checks: "mechaCoverage": {
	verb: "test"
	cmds: [_, "\(_battery.rule); with-env {MECHA_COVERAGE_SOURCE: '.pronto/development/mecha-coverage.json'} { \(pronto.#DenoGate) test test \(_battery.flags) --unstable-raw-imports tests/mecha-coverage.test.ts }"]
	note: "deck press covers its chart and replays concrete cases from the initializer"
}

loop: surface: sayYaml: say: setup: rulemap: "battery-dependencies": cmds: [{
	do: "mise exec -- deno install --frozen --config tests/deno.json --lock tests/deno.lock"
}]

loop: surface: checks: "mechaLocalCoverage": {
	verb: "test"
	cmds: [
		_,
		"\(_battery.rule); let z3 = (run-mise which z3 --tool github:Z3Prover/z3@z3-4.15.4 | str trim); with-env {MECHA_Z3_EXECUTABLE: $z3, MECHA_SQL_SOURCE: '.pronto/development/mecha-local-coverage.json'} { \(pronto.#DenoGate) test test \(_battery.flags) $'--allow-run=cue,($z3)' tests/mecha-coverage.integration.test.ts }",
	]
}

#CortexTest: {
	files:     string
	framework: *false | bool
	let extraRun = [if framework {",/missing/z3"}, ""][0]
	let roster = [if framework {"let frameworkTests = (open tests/framework.json); "}, ""][0]
	command: "\(_battery.rule); let z3 = (run-mise which z3 --tool github:Z3Prover/z3@z3-4.15.4 | str trim); \(roster)with-env {MECHA_Z3_EXECUTABLE: $z3} { \(pronto.#DenoGate) integrate test --node-config \(_battery.flags) --no-check --unstable-raw-imports --allow-sys=homedir $'--allow-run=cue,($z3)\(extraRun)' \(files) }"
}

_machineTest: "\(_battery.check); $env.MECHA_Z3_EXECUTABLE = (^mise which z3 --tool github:Z3Prover/z3@z3-4.15.4 | str trim); \(pronto.#DenoGate) test test --node-config \(_battery.flags) --no-check --unstable-raw-imports --allow-sys=homedir $'--allow-run=cue,($env.MECHA_Z3_EXECUTABLE)'"

_testSuites: tests: "cortex-coverage": {
	env: ["CORTEX_FAST_GENERATED_FUEL"]
	srcs: [
		for f in _databaseInputs {f},
		"tests/cortex-*.ts", "effects/**", "config.json", "flags.flagd.json",
		".pronto/check-inputs.json", ".pronto/verification/**",
	]
	do: "\(_machineTest) tests/cortex-fast.test.ts"
	note: "bounded risk portfolio covers real Cortex cascades, provider refusals, device isolation and progress commands"
}

_testSuites: tests: "host-linkedom": {
	env: ["HOST_GENERATED_FUEL"]
	srcs: [
		for f in _handlerInputs {f},
		"tests/host-*.ts", "checkout-ui/host-machines.ts", "messages/**", ".pronto/check-inputs.json",
	]
	do: "\(_machineTest) tests/host-linkedom.test.ts"
	note: "offline Linkedom UI state machines cover pure DOM/routing/hatch checkpoints without Playwright"
}

_testSuites: tests: "managed-authored": {
	seeded: false
	srcs: [
		for f in _databaseInputs {f},
		"tests/managed-authored.test.ts", "tests/authored-catalog.ts", "tests/*-migration.test.ts",
		"tests/cortex-upgrade.test.ts", "tests/effect-queue.test.ts", "machines/play_select.js",
		".pronto/bayt/targets/timer-check.json",
	]
	do: "\(_battery.check); \(pronto.#DenoGate) test test --node-config \(_battery.flags) --no-check --unstable-raw-imports --allow-sys=homedir --allow-run=cue tests/managed-authored.test.ts"
	note: "retained opaque migration and client-boundary suites run offline without filesystem writes"
}

loop: surface: checks: "cortex-catalog": {
	verb: "integrate"
	cmds: [(#CortexTest & {files: "tests/cortex-coverage.test.ts"}).command]
	note: "full 135-case Cortex catalog covers composed charts beyond the fast portfolio"
}

loop: surface: checks: "cortex-framework": {
	verb: "integrate"
	cmds: [(#CortexTest & {files: "...$frameworkTests", framework: true}).command]
	note: "Snapcards framework validation: Cortex planning, oracles, replay and incremental edit equivalence, plus the pronto tests that need its compiler"
}

loop: surface: checks: "test-lint": {
	verb: "lint"
	cmds: ["mise exec -- deno lint tests/cortex-incremental.ts tests/cortex-pool.ts tests/cortex-plan-execution.ts tests/cortex-report.ts tests/cortex-battery.ts tests/cortex-rejections.ts tests/cortex-provider.ts tests/cortex-fast.test.ts tests/cortex-coverage.test.ts tests/managed-authored.test.ts tests/authored-catalog.ts tests/battery.ts"]
	note: "test infrastructure and battery helpers stay lint-clean without runtime I/O"
}

code: state: guardBoundaries: [{
	id: "brazilian-print-quote"
	machine: "PrintOrderMachine"
	phase: "draft"
	event: "quote_br"
	index: 0
	field: "country"
	cel: "this.country == 'BR'"
	values: ["BR", "US"]
	direction: 1
	rowWrite: true
}]
