package snapcards

build: checks: commerce: {
	application: false
	srcs: ["checkout-ui/deno.json", "commerce/*.ts", "commerce/deno.json", "commerce/deno.lock", "effects/print-*.js"]
	cmds: [
		"\(_batteryPlatforms); deno check --unstable-raw-imports --import-map \(_batteryImports) --config commerce/deno.json commerce/*.ts",
		"deno lint --config commerce/deno.json commerce/*.ts",
		"\(_batteryPlatforms); deno task --config commerce/deno.json test --import-map \(_batteryImports)",
	]
	note: "Print effects and payment fault histories against direct and loopback HTTP provider adapters."
}
