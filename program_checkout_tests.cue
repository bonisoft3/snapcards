package snapcards

build: checks: "checkout-ui": {
	browser: true
	application: false
	srcs: ["commerce/deno.json", "checkout-ui/*.ts", "commerce/catalogue.ts", "commerce/money.ts", "commerce/address-formats.json", "shell/shared/address-formats.css", "checkout-ui/deno.json", "checkout-ui/deno.lock", "screens/print.html", ".pronto/shell/**", "shell/screens/print.css", "messages/en.json"]
	cmds: [
		"deno task --config checkout-ui/deno.json --frozen build",
		"\(_batteryPlatforms); deno check --import-map \(_batteryImports) --config checkout-ui/deno.json --frozen checkout-ui/checkout.ts checkout-ui/artwork.ts checkout-ui/build.ts checkout-ui/test.ts",
		"deno lint --config checkout-ui/deno.json checkout-ui/checkout.ts checkout-ui/artwork.ts checkout-ui/build.ts checkout-ui/test.ts",
		"\(_batteryPlatforms); deno task --config checkout-ui/deno.json --frozen test --import-map \(_batteryImports)",
		"\(_batteryPlatforms); deno test --config checkout-ui/deno.json --import-map \(_batteryImports) --frozen --allow-all checkout-ui/host-adapter.test.ts",
	]
	note: "Frozen multilingual postcard artwork and explicit simulated checkout preserve the chosen collection without live payment or mail requests."
}
