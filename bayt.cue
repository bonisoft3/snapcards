// The build graph is authored in program.cue (the build seat) and
// emitted under .pronto/bayt/, which bayt generate reads and validates
// through bayt.#render. This file redeclares only the escape-hatch
// seams.
package snapcards

import (
	mecha "github.com/bonisoft3/pronto/clusters:mecha"
	omnishell "github.com/bonisoft3/pronto/terminals:omnishell"
	prontoloop "github.com/bonisoft3/pronto/loops:sayt"
)

_baytProject: ".pronto/bayt"

// Compiled escape hatches (ir.html: ads-simulator, card-art-fan-out, checkout-simulator, cloudprinter-simulator, deck-advance, generation-slot-bootstrap, library-return, mail-simulator, print-checkout, prodigi-simulator, retained-rls-baseline, window-print)
// live in program.cue's cluster unification; this redeclaration
// is the out-of-band human override seam (add a cluster target,
// modify one, null to drop one; extend the terminal).
cluster:  mecha.#Cluster
terminal: omnishell.#Terminal
loop:     prontoloop.#Loop
