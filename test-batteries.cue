package snapcards

import pronto "github.com/bonisoft3/pronto"

loop: surface: checks: "geocoder-battery": {
	verb: "integrate"
	cmds: ["\(pronto.#Platforms.rule); with-env {BATTERY_REPORT_DIR: '.pronto/development/batteries'} { deno test \(_platformFlags) --allow-read --allow-env --allow-net=127.0.0.1 --allow-write=.pronto/development/batteries shell/units/geocoder/geocoder_test.ts }"]
	note: "the geocoder's protocol, latest-question semantics and request spacing"
}

loop: surface: checks: "native-upgrade-battery": {
	verb: "integrate"
	cmds: ["\(pronto.#Platforms.rule); let tmp = ([($env.TMPDIR? | default '' | str trim -r -c '/') ($nu.temp-dir | str trim -r -c '/') ($nu.temp-dir | path expand)] | where {|p| $p != ''} | uniq | str join ','); with-env {BATTERY_REPORT_DIR: '.pronto/development/batteries'} { deno test \(_platformFlags) --allow-read --allow-env --allow-run=docker,cue --allow-net=127.0.0.1 --allow-write=.pronto/development/batteries,($tmp) tests/cortex-upgrade-native.test.ts }"]
	note: "retained native Cortex data survives the real pgroll upgrade and replay"
}

build: checks: "delivery-map-battery": {
	browser: true
	application: false
	srcs: ["shell/units/delivery-map/**", "checkout-ui/deno.json", "checkout-ui/deno.lock", "commerce/deno.json"]
	cmds: ["\(_batteryPlatforms); deno test --config checkout-ui/deno.json --import-map \(_batteryImports) --lock checkout-ui/deno.lock --frozen --allow-read --allow-write --allow-env --allow-run --allow-net --allow-sys shell/units/delivery-map/map_test.ts shell/units/delivery-map/host-adapter.test.ts tests/host-clock.test.ts"]
	note: "map and geolocation controls preserve the realm protocol and only emit intentional pin changes"
}


// Each check owns its report and isolated test state.
loop: surface: sayYaml: say: test: jobs: 8

// Host checks consume generation outputs; this app’s build command is null.
build: project: targets: test: {
	deps: [":generate"]
	dockerfile: from: ref: ":generate"
}
