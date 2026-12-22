package snapcards

build: checks: "checkout-ui": {
	seeded:      false
	browser:     true
	application: false
	srcs: ["tests/deno.json", "tests/battery.ts", "tests/shop-pdf.ts", "commerce/deno.json", "checkout-ui/*.ts", "commerce/catalogue.ts", "commerce/money.ts", "commerce/address-formats.json", "shell/shared/address-formats.css", "checkout-ui/deno.json", "checkout-ui/deno.lock", "screens/print.html", ".pronto/shell/**", "shell/screens/print.css", "messages/en.json"]
	cmds: [
		"deno task --config checkout-ui/deno.json --frozen build",
		"\(_battery.check); deno check --import-map \(_battery.imports) --config checkout-ui/deno.json --frozen checkout-ui/checkout.ts checkout-ui/artwork.ts checkout-ui/build.ts checkout-ui/test.ts",
		"deno lint --config checkout-ui/deno.json checkout-ui/checkout.ts checkout-ui/artwork.ts checkout-ui/build.ts checkout-ui/test.ts",
		"\(_battery.check); deno task --config checkout-ui/deno.json --frozen test --import-map \(_battery.imports)",
		"\(_battery.check); deno test --config checkout-ui/deno.json --import-map \(_battery.imports) --frozen --allow-all checkout-ui/host-adapter.test.ts",
	]
	note: "Frozen multilingual postcard artwork and explicit simulated checkout preserve the chosen collection without live payment or mail requests."
}
