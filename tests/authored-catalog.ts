import { collectDenoSuites } from "@bonisoft3/mecha/packages/machine-test/battery-deno.ts";

export const authoredModules = [
  "actor-migration",
  "card-art",
  "cortex-upgrade",
  "effect-queue",
  "generation-lifecycle",
  "print-order-migration",
  "pictures-same-origin-migration",
] as const;

export const retainedAuthoredModules = authoredModules.filter((name) =>
  name !== "card-art" && name !== "generation-lifecycle"
);

export async function authoredCatalog(
  modules: readonly typeof authoredModules[number][] = authoredModules,
) {
  const entries = [];
  for (const name of modules) {
    const module = new URL(`./${name}.test.ts`, import.meta.url);
    for (const suite of await collectDenoSuites(module)) {
      entries.push({ module, suite });
    }
  }
  return entries;
}
