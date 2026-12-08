import { suite } from "./battery.ts";
const testCase = suite({
  id: "acceptance-readiness",
  host: "linkedom",
  origin: "authored",
});

import { parseHTML } from "npm:linkedom@0.18.4";
import { prontoReady } from "./acceptance-readiness.ts";

testCase("readiness ignores only paused screen stamps", () => {
  const { document } = parseHTML(
    '<main><div class="shell-screen" hidden><span data-pending="true"></span></div><div class="shell-screen"><section class="screen"><span id="active"></span></section></div></main>',
  );
  const globals = globalThis as unknown as {
    document: Document;
    __prontoBusy: () => { regions: number; waits: number };
    __prontoClock?: { due(): { in: number }[] };
  };
  const previousDocument = globals.document;
  const previousBusy = globals.__prontoBusy;
  const previousClock = globals.__prontoClock;
  globals.document = document as unknown as Document;
  globals.__prontoBusy = () => ({ regions: 0, waits: 0 });
  try {
    const screen = document.querySelector(".screen")!;
    screen.classList.remove("screen");
    if (prontoReady()) {
      throw new Error(
        "zero busy regions before the first mount is not readiness",
      );
    }
    screen.classList.add("screen");
    const mount = screen.parentElement!;
    mount.setAttribute("inert", "");
    if (prontoReady()) {
      throw new Error(
        "an outgoing presentation must not count as a ready destination",
      );
    }
    mount.removeAttribute("inert");
    if (!prontoReady()) {
      throw new Error("a paused screen must not block the active screen");
    }
    globals.__prontoBusy = () => ({ regions: 0, waits: 1 });
    if (prontoReady()) throw new Error("host-time waits still block readiness");
    globals.__prontoClock = { due: () => [{ in: 4000 }] };
    if (!prontoReady()) {
      throw new Error(
        "a held future deadline does not block its current state",
      );
    }
    globals.__prontoClock = { due: () => [{ in: 0 }] };
    if (prontoReady()) {
      throw new Error("an owed deadline must be delivered before readiness");
    }
    globals.__prontoClock = { due: () => [] };
    document.getElementById("active")!.setAttribute("data-pending", "true");
    if (prontoReady()) {
      throw new Error("an active pending row must block readiness");
    }
    document.getElementById("active")!.removeAttribute("data-pending");
    // The shell reveals a slow first screen at 2 s, usable while its turn
    // still runs: a case that left /kids then took a page view never made, and
    // the lake waited 90 s for it on CI.
    document.documentElement.setAttribute("data-navigating", "");
    if (prontoReady()) {
      throw new Error("a screen whose navigation is under way is not ready");
    }
  } finally {
    globals.document = previousDocument;
    globals.__prontoBusy = previousBusy;
    if (previousClock) globals.__prontoClock = previousClock;
    else delete globals.__prontoClock;
  }
});
