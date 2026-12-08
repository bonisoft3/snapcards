# Test batteries

Snapcards uses [[../../../libraries/mecha/docs/machine-testing|Mecha's
machine-test contract]] for generated, authored, SQL, and browser cases. An
authored case has a stable identity, host, isolation declaration, and required
oracle. Generated arrow coverage never replaces that oracle.

## Profiles and evidence

Checks are organized across standard `lint`, `test`, and `integrate` verbs rather than custom verbs:

- `./saytw lint` runs read-only static checks with no runtime I/O, including `test-lint` (`deno lint` on the test infrastructure helpers).
- `./saytw test` runs fast, offline, deterministic checks with no `--allow-net` and no `--allow-write` (`unit`, `card-art`, `effect-queue`, `mechaCoverage`, the 13-case Cortex risk portfolio `cortex-coverage`, and the retained authored suites `managed-authored`).
- `./saytw integrate` adds loopback-network, shared-directory report output (`BATTERY_REPORT_DIR=.pronto/development/batteries`), Docker, and extended suites: `geocoder-battery` (loopback `127.0.0.1`), `cortex-catalog` (the full 135-case Cortex catalog), `cortex-framework` (shared Mecha/Pronto/Snapcards framework validation), `mechaSqlCoverage` (`tests/mecha-coverage.integration.test.ts` on PGlite plus `check-sql.ts --native --replay` on Docker PostgreSQL + PLV8), `native-upgrade-battery`, and the cluster/Chromium checks (`./saytw integrate@host` runs the host `process-compose` suites).

`PRONTO_HOST_PROFILE=isolated` selects the separate host-check roster, but still uses planned acceptance. The active driver has no legacy branch: `tests/acceptance.ts` runs the planned host machines, then `tests/host-journeys.ts`, the authored journeys over the stack's shared services (the operator's database, the lake, the ads simulators) that no test machine can declare. Journeys are opaque callbacks, so they run every time; their report is `acceptance-journeys`, beside the machines' `acceptance`. `CASE_FILTER` naming a journey runs that journey alone. `tests/reference/acceptance.ts` preserves independent old journeys, including checks not covered by the default portfolio; it is not imported by that driver. Historical timing comparisons use the pinned `origin/main` revision, not this reference copy.

Mecha runs its own framework roster (`packages/machine-test/framework.json`) under its `sayt integrate`; `cortex-framework` here runs Snapcards' `tests/framework.json` and the two pronto tests that need pronto's compiler, `cortex-machine.test.ts` and `effect-machine.test.ts`. Deno runs each entry as a separate test module so solver globals cannot leak into other framework checks.

When `BATTERY_REPORT_DIR` (or an explicit runner directory) is set, reports live in `.pronto/development/batteries/`. They retain case histories, obligations, evidence, failures, skipped cases, and advisory timing. `CASE_FILTER` scopes required obligations and marks the remainder skipped; such a report is not full-suite coverage. Missing capabilities fail their check rather than becoming passing coverage.

The fast Cortex portfolio (`cortex-fast.test.ts`) is a required, risk-selected subset of the complete Cortex catalog. It executes thirteen authored histories with zero generated allowance and an in-memory root image; omitted catalog cases remain listed in its report. The extended 135-case catalog (`cortex-coverage.test.ts`) runs under `./saytw integrate` (`cortex-catalog`). The portfolio is a defect-detection choice, not a claim of equivalence to the full catalog or legacy suite.

## Cortex coverage and planning

`tests/cortex-cases.ts` and `tests/cortex-command-cases.ts` define finite input
and command histories. Initial rows are reached through real creation paths;
terminal states are never fixtures used to claim an arrow. Instrumented current
triggers record transactional branch traces. The report keeps declared and
witnessed branches separately, including fact events, invocation outcomes, and
commands. Lifecycle work with no transition graph stays outside that
denominator.

`tests/cortex-authored-oracles.ts` composes named histories and CEL invariants.
SQL/CEL parity and correspondence to older business checks belong to the
framework battery, not catalog construction. A missing current predicate still
fails immediately.

`tests/cortex-battery.ts` applies the baseline and Cortex migrations, then
installs test tracing. Its replay identity includes migration and trigger SQL,
trace schema, effect declarations, and projections. PGlite roots and case forks
are copy-on-write images scoped to the current process and current inputs; they
are not result cache entries across edits.

`tests/cortex-pool.ts` executes the planned cases in isolated PGlite workers and
checks observed opens, deliveries, captures, and assertions against the plan.
Native Z3 4.15.4 is the only test planner backend, pinned and version checked. Solver failure or a version mismatch fails; there
is no substitution. Static fuel and storage guide planning, while wall time is
reporting only. Cortex maximizes coverage, then minimizes total fuel before
balancing worker fuel. This is the same priority used for mandatory-case budgets;
it can favor less total work over the best worker balance when resources compete.
Fuel-first is a deliberate trade: the balance objective is the expensive one,
since the solver must refute every assignment below the balance it found, and
with balance first that refutation spans every snapshot choice too. The planner
states the bound the balance cannot beat, an even split of the total fuel, so a
fuel-first solve of the full catalog closes in well under a second where a
makespan-first solve still takes tens of seconds. See
[[../../../libraries/mecha/docs/machine-testing#mandatory-and-budgeted-histories|the
shared planning contract]].

`CortexIncrementalBattery` is an in-process edit-loop helper. It reuses only
validated receipts under the shared invalidation rules. Unchanged CEL-only cases reuse
validated results. A changed CEL oracle on unchanged inputs is rechecked where
the case already stands, since a CEL predicate reads only the retained
observations; changed inputs rerun. SQL-oracle cases always rerun against
current code. Reruns use the ordinary planner and
schedule executor with one worker and a budget for prefix snapshots. It does not
reuse execution prefixes across code changes or persist application results remotely.
Framework tests cover its replay and invalidation behavior.

## Browser and native time

Host browser histories use `?clock=manual` at a recorded epoch. Explicit clock
operations advance browser-local Mecha time and the declared waits on that
clock; ordinary operations do not advance future time. Fresh browser contexts
isolate sessions, but the shared application database, queues, blobs, and
simulators still require a `shared` host declaration.

Native PostgreSQL, Redis, provider simulators, transport, rendering, and
watchdogs remain on host time. Before a browser checkout poll advances, the host
commerce adapter observes the corresponding native row change. The clock pump
only enforces each operation's declared advancement policy. That imposes the
tested ordering between external input and browser timer delivery; it is not
global virtual time, an exactly-once proof, or a claim about continuous absence.

The geocoder worker uses Mecha's virtual clock for debounce and rate-limit
assertions. The virtual clock controls the worker's `Date` and timeouts, not a
network response or every browser primitive.

## Host-machine authoring

`tests/host-machine-authoring.ts` supplies `oracle`, `visible`, `hidden`,
`attribute`, `transition`, and `sequentialMachine` for declarative browser
machines. Give each transition an explicit operation and each required outcome a
mandatory checkpoint. Bounded generated walks are additional candidates, not a
substitute for those checkpoints.

An operation with `clock` must declare its allowed deadline kinds and
`maxAdvances`; `sequentialMachine` adds that bound to the transition's static
fuel. `host-machine-runner.ts` sends the catalog through the joint native-Z3
planner and writes `host-machine-plan.json` beside the common battery report.
The report separates the mandatory baseline from generated fuel and derives case
timing from the operation trace; neither timing changes selection or a verdict.

## Effect and payment boundaries

`commerce/payment-battery.ts` composes compiled delivery machines, a provider
model, and independent monitors around the checkout simulator. It exercises a
finite set of request/reply/webhook loss, duplication, delay, and recovery
histories through direct and loopback adapters. Both adapters must produce the
same normalized observation and replayable machine history.

This tests the app's payment boundary, not a bank ledger, deployed webhook
route, database effect queue, arbitrary reordering, or concurrent in-flight
requests. The simulator and local servers restore by fresh construction and
schedule replay, not copy-on-write snapshots or incremental reuse.

## Roots and scope

`tests/mecha-roots.json` supplies the deck-press owner witness and
`tests/mecha-seed.sql` creates relational prerequisites. The reducer walk proves
only the paths it witnesses. The separate Cortex strategy executes composed SQL
charts and reports its remaining gaps; the row-only report delegates those
charts rather than silently counting them.

The shared guide defines snapshot, replay, native SQL, and worker semantics.
[[../../../libraries/mecha/docs/decisions/2026-11-23-incremental-test-execution|Incremental
execution]] and
[[../../../libraries/mecha/docs/decisions/2026-11-23-test-planner|planner]]
records preserve the experiments that led to the current runner.
