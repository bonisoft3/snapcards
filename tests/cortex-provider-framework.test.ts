import assert from "node:assert/strict";
import { suite } from "./battery.ts";
import { cortexFixture } from "./cortex-battery.ts";
import { runCortexBattery } from "./cortex-reference.ts";
import { providerCases } from "./cortex-provider-cases.ts";

const testCase = suite({
  id: "cortex-provider-framework",
  host: "pglite-cortex",
  origin: "authored",
});

const caseOf = (index: number) => structuredClone(providerCases[index]);

async function rejects(
  fixture: Awaited<ReturnType<typeof cortexFixture>>,
  candidate: ReturnType<typeof caseOf>,
  message: RegExp,
) {
  await assert.rejects(() => runCortexBattery(fixture, [candidate]), message);
}

testCase(
  "provider scripts fail loudly when text, answers, or dispatch fuel is missing",
  async () => {
    const fixture = await cortexFixture();
    try {
      const missingText = caseOf(0);
      missingText.id = "provider-framework-missing-text";
      const complete = missingText.steps[0];
      if (!("provider" in complete)) {
        throw new Error("complete provider step is missing");
      }
      complete.provider.texts = {};
      await rejects(fixture, missingText, /no scripted text outcome/);

      const exhausted = caseOf(1);
      exhausted.id = "provider-framework-exhausted-script";
      const faults = exhausted.steps[0];
      if (!("provider" in faults)) {
        throw new Error("fault provider step is missing");
      }
      faults.provider.images[2].answers.length = 1;
      await rejects(fixture, exhausted, /exhausted/);

      const limited = caseOf(0);
      limited.id = "provider-framework-dispatch-limit";
      const limitedStep = limited.steps[0];
      if (!("provider" in limitedStep)) {
        throw new Error("limited provider step is missing");
      }
      limitedStep.provider.maxDispatches = 1;
      await rejects(fixture, limited, /provider dispatch limit 1 exceeded/);
    } finally {
      await fixture.session.close();
    }
  },
);
