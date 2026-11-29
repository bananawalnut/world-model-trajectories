# Paper review SDK and executable kernel checkpoint

Status reviewed on **2026-11-29**. This branch checkpoints the reusable paper
review implementation and its paper-kernel integration. The SDK is
`@wmt/paper-sdk@0.1.0-experimental.6`. It is an experimental source/package
checkpoint, not an npm publication or a journal acceptance/release gate.

## Current integration readiness

Jess's PR #2 is merged into this working branch. It adds paper identity checks,
serialized UTF-8 and aggregate proof limits, qualified OCaml wrapper constructors,
and retained evidence on proof replacement. Follow-up regressions cover string
escaping, exact worker output limits, HTTP revision atomicity, and both UI paths.
Local validation passed **87 SDK/API tests**, **17 model/artifact tests**, both
TypeScript checks, and all nine browser suites. Native validation passed 30 tests
with one intentionally ignored external LLM probe. PR #2's updated-head CI passed.

The subsequent PR #1 browser run failed on its first solve with a pthread
creation error. The same error was reproduced in a nonisolated document that
incorrectly advertised "Z3 ready" while `SharedArrayBuffer` was unavailable.
The failing runner did not record those browser capabilities, so its log alone
does not prove resource exhaustion or establish the exact startup timing.
The shared Wasm evaluator now refuses unsupported browser documents/workers
before any solve. The original app displays the isolation requirement and
disables solve actions until the real service-worker reload. A browser regression
holds back isolation, verifies page and SDK-worker refusal, then enables the real
service worker and runs the complete original SAT/UNSAT workflow. Node execution
and custom one-argument evaluators retain their existing behavior.

A later entity-suite startup timeout exposed a second recovery gap: the
service-worker registration callback can arrive after activation and claim,
missing `updatefound` while the current document is still unisolated. A
controlled browser comparison reproduced that stuck state with the old script
and successful recovery with the local patch. The patch reloads on control by
this isolation worker, including an already controlling worker, and respects
disabled registration. It does not reload for unrelated workers or already
isolated pages. Four focused regressions and the real-browser delayed-callback
case cover this behavior; CI now runs **21 model/artifact/startup tests**.
Entity startup failures also report isolation, controller and visible error state.

The latest pushed-head CI and final readiness verdict are recorded in fork PR #1.
Earlier dated verification sections below describe historical checkpoints, not
the current test count. Private paper sources remain outside this checkout; the
only tracked PDFs are the public demo and synthetic walkthrough.
Merge readiness is for an experimental source checkpoint in the user's fork.
Production hosting, publication, and upstream scope acceptance remain separate.
A merge to `main` triggers the configured GitHub Pages workflow for `site/`.

## Roundtable repairs after the provenance checkpoint

The approved [repair plan](REPAIR_PLAN.md) addresses all seven review findings.
The Rust compiler now generates capture-free SMT binders; both committed Wasm
copies were rebuilt. Current proof checks match exact artifact digests and reject
duplicate current IDs. Repository restore uses a generation check; structured
extraction workspaces restore through their installed policy. Historical checked
receipts must match their original enclosing review and targets.

A single optional historical `restoredEvidence` slot permits legacy full-history
and large-receipt workspaces to reopen without live authority. New computation
preflights the archive before execution; imports cannot omit base history.
The unchanged-workspace persistence optimization avoids duplicating large
attachments, while every re-reviewed kernel still requires fresh replay.
Workspace downloads share import structural and exact byte limits. All browser
solver entry points now use the safe heap-owned string adapter.

Local verification: native Rust against Z3 4.16 **30 passed, one intentionally
ignored external LLM probe**; SDK/API **81 passed**; model/artifact **17 passed**;
TypeScript and actionlint passed. All nine browser suites (the original eight plus quantified capture) and an
independently packed/installed SDK smoke passed locally. Astra's final read-only
implementation roundtable passed after the atomic witness-attachment regression.
Remote CI results for the pushed commit are recorded in the draft PR.

The new Wasm SHA-256 is
`7a22d54ffa23ee1b8d887f9dd1ba82eca511665fd8c429f2fbd9d5d724902116`,
built with Rust 1.96.0, wasm-pack 0.14.0 and the lockfile's wasm-bindgen 0.2.121.
Z3 and OCaml binaries remain unchanged. Older incorrectly admitted contradictory
heads may now fail fresh restore, as required by the consistency contract.
The next section describes the preceding provenance-only checkpoint.

## November 26 provenance fixes

Successive paper kernels now preserve earlier artifacts and receipts in optional,
flat `evidenceHistory` entries with their original proposal/review bindings. Entries
are validated, deduplicated by digest and bounded to 32 entries / 18 MB. History
is shown separately from current proof results; old submissions without the field
remain readable. Restore retains saved evidence but clears live review/check
authority and never automatically executes imported code. The replay policy is
unchanged: admission replays the new computation, then checks the entire bucket.

The checked-kernel sidecar is captured at admission with the relevant available
before/after snapshots and ancestry. It excludes unrelated buckets and later heads
and remains unchanged after review edits or workspace switches. Generic exports
still permit partial history and external parent references. Relevant ancestor
snapshots can contain claims from other papers; their exact contents preserve
their digests.

Local validation on 2026-11-26 (macOS arm64 / Node 26.8.2):

- **65 SDK/API tests**, **17 model/artifact tests**, and TypeScript checks passed.
- All **eight browser suites** passed, including successive kernels, v1/v2/v3
  ancestry, review edits, workspace switching and restore without live authority.
- An independently packed/installed SDK passed real PDF extraction, chained
  kernel replay/admission, full ancestry export and historical-evidence restore.
- OpenAPI and pinned Castalia projections accept the additive history field
  without changing the closed publication projection.
- `git diff --check` passed. Runtime adapter checksums were regenerated; compiler,
  solver and OCaml runtime binaries are unchanged.

One local browser attempt stopped safely when Z3 could not create a thread
(resource temporarily unavailable); an isolated rerun passed. CI at `111726f`
then failed at initial bucket creation and, on retry, at a walkthrough solve with
an unknown SMT constant. Inspection of Z3 4.16's wrapper found an input-lifetime
bug: the asynchronous native call retains the character pointer after the JS
wrapper restores its temporary stack. The SDK's browser and Node workers now
keep UTF-8 input on the heap until settlement, with delayed/rejected-call and
real Unicode SAT/UNSAT regressions. The full 65-test suite, packaged consumer,
and all five affected browser suites passed after this fix; the other three
browser suites had passed and do not use the changed worker.

The solver binary, replay policy and solver limits are unchanged. Remote CI for
the follow-up is tracked in the draft PR; the older results below describe the
November 5 checkpoint.

## What is complete in this checkpoint

“Complete” below means implemented and covered by the verification recorded
here, within the stated limits. It does not mean production-ready or formally
verified.

| Area | Implemented behavior |
| --- | --- |
| Original WMT | Typed claims, real Rust/Wasm and Z3 consistency checks, collective conflicts, coherent positions and trajectory views. |
| Paper review | PDF text extraction with source locators, controlled/configured formalization, candidate and definition organization, editable typed IR and explicit source-to-formula review. |
| Versioned buckets | Personal/RFC scopes, whole-conjunction SAT admission, unchanged conflict/stopped results, version/digest concurrency checks, idempotency, separately checked forks and export/restore. |
| Reasoning | Nonvacuous entailment and minimal witnesses, explicit defaults, finite named normal extensions, alternate extensions and checked bucket forks. |
| Executable experiments | Replaceable OCaml runtimes, schema-defined entity equality and a pinned veri7vn quantity example. |
| New in SDK .6 | Paper-bound kernel requests, explicit execution, authored observation IR, separate observation review, fresh replay before bucket admission and exportable execution evidence. |
| Browser .6 flow | Synthetic kernel PDF, code/input editor, score/embedding/quantity examples, JSON import without execution, cancellation, review invalidation after edits and checked sidecar download. |
| Integration | JavaScript exports and TypeScript declarations, loopback sidecar API, OpenAPI contract and pinned Castalia projection fixtures. Kernel authoring is a JS SDK API; no new HTTP authoring routes are claimed. |

### Changes since .5

- Added `kernels.mjs` and declarations for request/run/observation artifacts and
  `wmt.kernel-execution/1` replay verification.
- Added the `@wmt/paper-sdk/kernels/browser` entry point and a fresh-worker OCaml
  adapter supporting the existing Wasm-GC and JavaScript runtime builds.
- Connected execution, exact observation review and replay to `papers.html`.
  The general workbench submission path also rechecks attached kernel evidence.
- Added SDK failure/binding tests and a real-browser paper-kernel suite, including
  Unicode/JSON round trips, compilation errors, cancellation and a looping-worker
  timeout. The walkthrough test now waits for the actual PDF highlight paint.
- Updated package/API version metadata, runtime adapter checksums and SDK usage
  documentation. Rust/Wasm, Z3 and OCaml compiler binaries are unchanged.

## What is not complete or not provided

| Area | Remaining boundary or work |
| --- | --- |
| Production release | No published npm release, signing/provenance release pipeline or completed Castalia Gate 0 acceptance. |
| Identity and authority | Review identities are self-attributed. No authenticated author endorsement, peer-review decision, repository acceptance or journal publication is implemented by this SDK. |
| Durable hosting | Browser and loopback repository state is in memory with explicit export/restore. Durable multi-user storage, server authorization and production deployment are host responsibilities. |
| General scientific parsing | The built-in parser has a controlled grammar. General prose needs configured extraction/formalization adapters or authored IR; OCR is not installed by default. Ambiguous candidates stay explicit. |
| Formal assurance | Reproducing a kernel result does not prove program correctness, validate an output-to-formula interpretation or establish empirical truth. The quantity example does not transfer a theorem to arbitrary user code. |
| Untrusted execution | Workers provide lifecycle isolation and cancellation, not a hostile-code security sandbox. The browser executor requires trusted same-origin runtime assets and explicitly installed libraries. No native Node OCaml executor is bundled. |
| Solver coverage | Strict-IR, grounding and enumeration budgets remain. UNKNOWN, timeout, cancellation and incomplete enumeration are not successful proofs or adoptable extensions. |
| Host integration | Lower-level bucket APIs check consistency, not mandatory kernel replay. Hosts must use `submitKernelObservation` or enforce equivalent fresh verification. Hosts supply additional executors/checkers and honor cancellation. |
| Compatibility coverage | Browser verification covers Chrome/Chromium on macOS and Ubuntu CI; other browser engines and hostile-code hardening are not established. The Rust/Wasm compiler was rebuilt for capture-free binders; Z3 and OCaml binaries are unchanged. |

## Repository and upstream workflow

The working branch is `spike/pluggable-browser-kernels` in
[bananawalnut/world-model-trajectories](https://github.com/bananawalnut/world-model-trajectories).
`origin` refers to that fork; `upstream` refers to
[emberian/world-model-trajectories](https://github.com/emberian/world-model-trajectories).
Development stays on the fork branch. The fork's PR tracks integration
into the fork's `main`; a separate upstream draft PR proposes the work to
Emberian. Neither PR constitutes acceptance or a release.

This checkpoint integrates upstream `main` at
`b4bc12d59ab54306e55a2f984abe434e0948fc1e`, including Action SHA pinning
(`70bccea`) and read-only workflow permissions (`b4bc12d`). Both SDK and browser
CI jobs retain those restrictions. Existing feature history is preserved by a
merge; no force push or rewrite is required. New upstream changes should be
fetched and merged into this branch after local changes have been committed.

Maintainer handoff:

1. Review this scope and the SDK semantics before treating the draft PR as ready.
2. Check the latest commit's GitHub SDK/browser jobs. Cross-fork workflow runs
   can require upstream maintainer approval; local checks are recorded separately.
3. Agree which experimental features belong in upstream and whether the proposal
   should be split before merging. No merge into either `main` is part of this
   checkpoint.
4. Address the production boundaries above before publishing or hosting it as an
   authenticated, durable service. The current review flow is a local tool.

## Paper review and reasoning semantics

The public [definition example](site/definitions.html) generates its own PDF.
It exercises source extraction, a single symbol binding with its definition and
uses, retained ambiguous candidates, editable strict IR and mathematical preview,
explicit source-to-formula review, and actual SAT/UNSAT bucket operations.
Uninterpreted primitives remain explicit; a declaration alone asserts nothing.

The [reasoning examples](site/reasoning.html) preserve whole conflict groups,
discover nonvacuous inclusion-minimal supports, ground normal defaults for named
entities, enumerate all complete extensions within reported budgets, preserve
tied preferred alternatives, and independently check selected bucket forks.
A bucket's whole conjunction controls admission. Optional repair enumeration
does not erase a completed UNSAT verdict or permit an incomplete append.

## Included

- Source-bound candidate taxonomy, review feedback, definition identity and uses,
  merge/separate/undo, retained principles, and import/export validation.
- KaTeX rendering and editable browser drafts with a mathematical preview.
- A generic authored-draft adapter: exact source mapping, paper/revision-qualified
  symbols, separate local review, and immutable bucket receipts/workspaces.
- Collective-conflict displays, explanation witnesses, explicit whole-rule
  defaults, finite named normal extensions, and direct conjunction checks.
- SDK/API/type contracts, synthetic fixtures, and browser regression coverage.

## Kept outside public commits

Private paper sources/PDFs, extracted passages, case-specific formalizations,
assessment JSON, private receipts/sidecars, screenshots and source-bearing parser
report snapshots remain in the original external preview workspace. Its files
were preserved rather than moved. Ignore rules guard the known local case paths.
Public tests import only independently authored synthetic fixtures and the
existing public examples. No private source is required to install or test.

## Compatibility and limits

The Rust/Wasm compiler has been rebuilt for capture-free SMT translation; Z3 and
executable-kernel binaries are unchanged. Existing strict submissions and bucket
records remain structurally readable and their heads undergo fresh consistency checks. Candidate/definition
review and browser draft artifacts are separate from formalization review.
New conflict metadata and extension receipts are additive. A restored historical
receipt does not authorize a fresh fork. Self-attributed review is not an
authenticated author signature or empirical verification.
Corrected UTF-8 budgets can reject older oversized multibyte artifacts; they are
never truncated. Browser Wasm solving requires cross-origin isolation and
`SharedArrayBuffer`; an unsupported document cannot advertise solver readiness.

The explicit strict-IR and grounding budgets remain in force. UNKNOWN, timeout,
cancellation or incomplete enumeration never becomes a successful proof or an
adoptable extension. See the [SDK guide](site/sdk/README.md) for exact profiles.

## Historical verification (November 5)

Local verification date: 2026-11-05, macOS arm64, Node 26.8.2. CI uses Node 20
on Ubuntu; its result must be checked separately for the pushed commit.

- SDK/API suite: **59 tests passed**, including six kernel-specific tests.
- TypeScript consumer and authored-draft declarations: **passed**.
- Kernel/entity/coherence/walkthrough model and artifact suite: **17 tests passed**.
- Real-browser suites: **all eight passed** (`e2e`, `kernels`, `entities`,
  `papers`, `walkthrough`, `reasoning`, `definitions`, `paper-kernels`), using
  Playwright 1.64.1 / Chromium 156.0.8078.4. Tests include desktop/mobile layouts;
  the paper-kernel desktop/mobile screenshots were also inspected locally.
- Independently packed/installed `.6` SDK: **passed** public entry-point imports,
  actual PDF extraction and Z3 admission, kernel replay/admission, adapter
  checksum verification and the TypeScript consumer against installed exports.
  This was a local tarball installation, not an npm publication.
- `actionlint` and `git diff --check`: **passed** after upstream integration.

The runtime under test is committed in `f56ee86`; upstream integration and SDK
Action pinning are in `6e943d4`. Subsequent checkpoint edits document these
results and remove an unused workflow-loop variable; they do not change the
runtime. Remote CI is deliberately not claimed here before it runs.

The initial sandboxed HTTP tests could not bind loopback sockets (`EPERM`).
The full SDK/API suite was rerun with local-server permission and passed; that
environmental failure is not reported as a successful initial run.

```sh
npm ci --prefix site/sdk
npm ci --prefix e2e
node --test --test-concurrency=1 site/sdk/test/*.test.mjs
npm run test:types --prefix site/sdk
site/sdk/node_modules/.bin/tsc --noEmit --strict --skipLibCheck --module NodeNext --target ES2022 --lib ES2022,DOM site/papers/formal-drafts.d.mts site/papers/reviewed-draft.d.mts
node --test e2e/kernel-model.test.mjs e2e/entity-model.test.mjs e2e/coherence-view.test.mjs e2e/walkthrough-model.test.mjs e2e/isolation.test.mjs
python3 -m http.server 8799 --bind 127.0.0.1 --directory site
# In another terminal, after installing a Playwright Chromium:
cd e2e
for suite in e2e kernels entities papers walkthrough reasoning definitions paper-kernels quantifiers; do
  BASE=http://127.0.0.1:8799/ PW_CHANNEL=chromium node "$suite.mjs" || exit 1
done
```

The commands above reflect the current nine browser suites. GitHub CI includes
all nine, including the delayed-isolation startup regression. Browser integration tests
execute the actual pinned runtimes; SDK executor unit tests also use explicit
host callbacks to exercise replay and failure policies. A passing suite checks
these fixtures, not arbitrary papers or all possible programs. See the
[SDK guide](site/sdk/README.md#paper-kernels) for the API, artifact bindings,
limits and interpretation boundary, and
[kernel experiment guide](experiments/kernels/README.md) for runtime provenance.
