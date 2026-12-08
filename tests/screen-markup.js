import { attrMap, resolveMachineMarkup } from "@bonisoft3/omnishell/interpreter/lint.ts";
import { loadShell } from "@bonisoft3/omnishell/load-shell.ts";

const config = await loadShell(new URL("../", import.meta.url), { inlineSeed: false });

export async function screenMarkup(screen) {
  const route = config.routes.find(route => route.screen === screen);
  if (!route?.files?.html) throw new Error(`No HTML declared for screen ${screen}`);
  const html = await Deno.readTextFile(new URL(`../${route.files.html}`, import.meta.url));
  return resolveMachineMarkup(html, config.cortex?.actors, screen);
}

export const machineAttribute = value => JSON.parse(attrMap(` data-machine='${value}'`).get("data-machine"));
