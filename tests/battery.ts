import { appSuite } from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";

export const suite = appSuite("snapcards", new URL("../", import.meta.url));
