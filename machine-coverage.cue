package snapcards

import pronto "github.com/bonisoft3/pronto"

loop: surface: checks: "mechaCoverage": {
	verb: "test"
	cmds: ["\(pronto.#Platforms.rule); deno test \(_platformFlags) --unstable-raw-imports --allow-read --allow-env tests/mecha-coverage.test.ts"]
	note: "deck press covers its chart and replays concrete cases from the initializer"
}

loop: surface: checks: "mechaSqlCoverage": {
	verb: "integrate"
	cmds: [
		"\(pronto.#Platforms.rule); with-env {BATTERY_REPORT_DIR: '.pronto/development/batteries', MECHA_SQL_REPORT: '.pronto/development/mecha-sql-coverage.json'} { deno test \(_platformFlags) --allow-write=.pronto/development --allow-read --allow-env --allow-run=docker tests/mecha-coverage.integration.test.ts }",
		_,
	]
	note: "row-only strategy reaches both quote routes and delegates composed charts to cortex-coverage, then native PostgreSQL/PLV8 replays minimal arrow and rejection witnesses"
}

#CortexTest: {
	files:     string
	framework: *false | bool
	tier:      *"test" | "integrate"
	let extraEnv = [if framework {", NATIVE_Z3_EXECUTABLE: $z3, NATIVE_Z3_VERSION: '4.15.4'"}, ""][0]
	let extraRun = [if framework {",/missing/z3"}, ""][0]
	let roster = [if framework {"let frameworkTests = ([...(open tests/framework.json) ($pronto | path join cortex-machine.test.ts) ($pronto | path join effect-machine.test.ts)]); "}, ""][0]
	let tmpSetup = [if tier == "integrate" {"let tmp = ([($env.TMPDIR? | default '' | str trim -r -c '/') ($nu.temp-dir | str trim -r -c '/') ($nu.temp-dir | path expand)] | where {|p| $p != ''} | uniq | str join ','); "}, ""][0]
	let tierEnv = [if tier == "integrate" {", BATTERY_REPORT_DIR: '.pronto/development/batteries'"}, ""][0]
	let writeFlag = [if tier == "integrate" {"--allow-write=.pronto/development/batteries,($tmp) "}, ""][0]
	command: "\(pronto.#Platforms.rule); let z3 = (run-mise which z3 --tool github:Z3Prover/z3@z3-4.15.4 | str trim); \(roster)\(tmpSetup)with-env {CORTEX_Z3_EXECUTABLE: $z3\(tierEnv)\(extraEnv)} { deno test \(_platformFlags) --no-check --unstable-raw-imports \(writeFlag)--allow-read --allow-env --allow-sys=homedir $'--allow-run=cue,($z3)\(extraRun)' \(files) }"
}

loop: surface: checks: "cortex-coverage": {
	verb: "test"
	cmds: [(#CortexTest & {files: "tests/cortex-fast.test.ts", tier: "test"}).command]
	note: "bounded risk portfolio covers real Cortex cascades, provider refusals, device isolation and progress commands"
}

loop: surface: checks: "host-linkedom": {
	verb: "test"
	cmds: [(#CortexTest & {files: "tests/host-linkedom.test.ts", tier: "test"}).command]
	note: "offline Linkedom UI state machines cover pure DOM/routing/hatch checkpoints without Playwright"
}

loop: surface: checks: "managed-authored": {
	verb: "test"
	cmds: ["\(pronto.#Platforms.rule); deno test \(_platformFlags) --no-check --unstable-raw-imports --allow-read --allow-env --allow-sys=homedir --allow-run=cue tests/managed-authored.test.ts"]
	note: "retained opaque migration and client-boundary suites run offline without filesystem writes"
}

loop: surface: checks: "cortex-catalog": {
	verb: "integrate"
	cmds: [(#CortexTest & {files: "tests/cortex-coverage.test.ts", tier: "integrate"}).command]
	note: "full 135-case Cortex catalog covers composed charts beyond the fast portfolio"
}

loop: surface: checks: "cortex-framework": {
	verb: "integrate"
	cmds: [(#CortexTest & {files: "...$frameworkTests", framework: true, tier: "integrate"}).command]
	note: "Snapcards framework validation: Cortex planning, oracles, replay and incremental edit equivalence, plus the pronto tests that need its compiler"
}

loop: surface: checks: "test-lint": {
	verb: "lint"
	cmds: ["mise exec -- deno lint tests/cortex-planning.ts tests/cortex-incremental.ts tests/cortex-pool.ts tests/cortex-plan-execution.ts tests/cortex-report.ts tests/cortex-battery.ts tests/cortex-rejections.ts tests/cortex-provider.ts tests/cortex-fast.test.ts tests/cortex-coverage.test.ts tests/managed-authored.test.ts tests/authored-catalog.ts tests/battery.ts"]
	note: "test infrastructure and battery helpers stay lint-clean without runtime I/O"
}
