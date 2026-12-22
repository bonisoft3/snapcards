package snapcards

build: checks: commerce: {
	seeded:      false
	application: false
	srcs: ["tests/deno.json", "tests/battery.ts", "tests/mecha-compiler.ts", "checkout-ui/deno.json", "commerce/*.ts", "commerce/deno.json", "commerce/deno.lock", "effects/print-*.js"]
	cmds: [
		"\(_battery.check); deno check --unstable-raw-imports --import-map \(_battery.imports) --config commerce/deno.json commerce/*.ts",
		"deno lint --config commerce/deno.json commerce/*.ts",
		"\(_battery.check); deno task --config commerce/deno.json test --import-map \(_battery.imports)",
	]
	note: "Print effects and payment fault histories against direct and loopback HTTP provider adapters."
}
