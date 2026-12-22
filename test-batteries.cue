package snapcards

import pronto "github.com/bonisoft3/pronto"

loop: surface: checks: _testSuites.checks
build: project: targets: _testSuites.targets
_testSuites: pronto.#TestSuites

_platformInputs: ["tests/deno.json", "tests/deno.lock", "tests/battery.ts", "checkout-ui/deno.json", "commerce/deno.json"]
_handlerInputs: [
	for f in _platformInputs {f},
	"tests/screen-markup.js", "shell/**", "machines/**", "screens/**", ".pronto/shell/**",
]
_databaseInputs: [
	for f in _platformInputs {f},
	"tests/cortex-cluster.ts", "effect-queue.cue", "migrations/**", "services/database/sql/**",
	".pronto/database/**", ".pronto/shell/index.json", ".pronto/airlock/effects.json", ".pronto/cluster.json",
]

_testSuites: tests: "effect-queue": {
	seeded: false
	env: ["BATTERY_REPORT_DIR"]
	srcs: [
		for f in _handlerInputs {f},
		"tests/generation-recovery.test.js", "tests/cortex-snapshot-parity.test.ts", "tests/legacy-generation.test.js",
		"migrations/**", ".pronto/check-inputs.json", ".pronto/verification/**",
	]
	do: "\(_battery.check); deno test \(_battery.flags) --allow-read --allow-env --allow-sys=homedir --allow-run=cue tests/generation-recovery.test.js tests/cortex-snapshot-parity.test.ts tests/legacy-generation.test.js"
	note: "browser generation recovery and snapshot parity retain their authored checks"
}

loop: surface: checks: "geocoder-battery": {
	verb: "integrate"
	cmds: ["\(_battery.rule); with-env {BATTERY_REPORT_DIR: '.pronto/development/batteries'} { deno test \(_battery.flags) --allow-read --allow-env --allow-net=127.0.0.1 --allow-write=.pronto/development/batteries shell/units/geocoder/geocoder_test.ts }"]
	note: "the geocoder's protocol, latest-question semantics and request spacing"
}

loop: surface: checks: "native-upgrade-battery": {
	verb: "integrate"
	cmds: ["\(_battery.rule); let tmp = ([($env.TMPDIR? | default '' | str trim -r -c '/') ($nu.temp-dir | str trim -r -c '/') ($nu.temp-dir | path expand)] | where {|p| $p != ''} | uniq | str join ','); with-env {BATTERY_REPORT_DIR: '.pronto/development/batteries'} { deno test \(_battery.flags) --allow-read --allow-env --allow-run=docker,cue --allow-net=127.0.0.1 --allow-write=.pronto/development/batteries,($tmp) tests/cortex-upgrade-native.test.ts }"]
	note: "retained native Cortex data survives the real pgroll upgrade and replay"
}

build: checks: "delivery-map-battery": {
	seeded:      false
	browser:     true
	application: false
	srcs: ["tests/deno.json", "tests/battery.ts", "tests/host-clock.test.ts", "tests/host-clock.ts", "tests/host-commerce-adapter.ts", "shell/units/delivery-map/**", "checkout-ui/deno.json", "checkout-ui/deno.lock", "commerce/deno.json"]
	cmds: ["\(_battery.check); deno test --config checkout-ui/deno.json --import-map \(_battery.imports) --lock checkout-ui/deno.lock --frozen --allow-all shell/units/delivery-map/map_test.ts shell/units/delivery-map/host-adapter.test.ts tests/host-clock.test.ts"]
	note: "map and geolocation controls preserve the realm protocol and only emit intentional pin changes"
}


// Each check owns its report and isolated test state.
loop: surface: sayYaml: say: test: jobs: 8

// Host checks consume generation outputs; this app’s build command is null.
build: project: targets: test: {
	deps: [":generate"]
	dockerfile: from: ref: ":generate"
}
