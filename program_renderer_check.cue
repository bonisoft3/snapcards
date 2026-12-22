package snapcards

import pronto "github.com/bonisoft3/pronto"

build: checks: "renderer": {
  seeded: false
  browser: true
  srcs: ["shell/**"]
  cmds: ["\(pronto.#ScreenBattery.check); deno run \(pronto.#ScreenBattery.flags) --allow-all ($omnishell | path join test engine-confidence host-snapcards.ts) $env.APP_URL (($env.BAYT_LOCAL_WORK_DIR? | default $nu.temp-dir) | path join renderer-evidence)"]
  note: "checks visible presentation, local acquisition and renderer adoption against the running app"
}
