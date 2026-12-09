# What can the system improve?

Research note, 2026-12-09. Method: every web claim was treated as false until
its mechanism survived independent reasoning. Web sources are listed only as
inspiration. Load-bearing claims below were verified against this code with
executable probes (built CLI and `scanSources`), not taken from sources.

## Fix status after the first pass

Landed with tests (269 → 287 tests, `npm run check` green):

- Finding 1 (scan part): `prove` now blocks on whole-project scan findings,
  and every `step pass` requires a clean scan (`scanClear` gate shared by
  CLI, MCP and studio). Native typecheck/test/build commands are NOT run
  yet — see Remaining.
- Finding 3 (partial): intent answers now bind to the source tree digest;
  editing any source file after `--yes` voids Ship until a fresh answer.
  Identity is still honor-system on one OS user.
- Finding 4 (partial): multiline imports, tsconfig `paths`/`baseUrl`
  aliases, bare root-relative specifiers and Python src-layout imports
  resolve; `eval`/`Function`/`__import__`/`importlib.import_module` refuse
  in deterministic layers; `@ts-nocheck` and `# pyright: ignore` block.
  Computed specifiers and value aliases (`const n = Date.now`) still pass.
- Finding 6 (partial): `validateSpec` now runs on every spec surface
  (`readVerifiedSpec`, `spec verify`) and tolerates malformed steps.
  Layers/context inside a re-locked spec are still not cross-checked
  against a fresh detection.
- Finding 9 (skipped-dir part): output folders (`build`, `dist`, …) skip
  only at the root; a `src/core/build/` folder is scanned again.
- MCP contract: verdict enums include `refuse`; `runs`/`steps` are
  schema-bounded and clamped server-side.

Landed in the second pass (294 tests):

- Finding 5: scan uses the locked layer model (assignments and kind)
  merged with fresh classification for new files; `validateSpec` now
  checks layer shape, ranks, dependency rule, and duplicate files.
- Finding 1 (native part): `prove` runs the locked typecheck/build/test
  commands, cached by tree plus spec digest in `.pippy/native.json`, with
  a timeout, an unsafe-command refusal, and a same-tree recursion guard.
- Finding 10: one-move lock with stale stealing, unique temp names,
  file+directory fsync, trace written before state, and behind-state
  healing by trace replay (`replayTrace`).
- Finding 9 (canary part): `doctor` spawns each wired hook handler as a
  canary and warns, instead of staying silent, where an agent has no
  blocking hook (Cursor/Gemini/Copilot/OpenCode).

Remaining, in order: tree-bound prove attestations with a hash-chained
trace (finding 2; intent is bound, trace moves are not yet chained);
PreToolUse blocking, which needs per-harness proposed-content scanning
before the edit lands (finding 9 rest); adversarial RED variants and
execution-based hollow-test detection (findings 7–8); computed-import
refusal and value-alias purity (finding 4 rest); generated-file refresh
on upgrade in adapters; language coverage beyond TS/JS/Python;
incremental scan cache; held-out eval corpus.

## Verified findings, in priority order

### 1. `prove` and Ship never run the scan, the tests, or the typecheck

`prove()` blocks only on simulation violations, trace replay, tamper findings
and RED/GREEN gate proofs (`src/cli/prove.ts:69-88,144-160`). It never calls
`collectFindings`, and never runs the commands inferred into
`spec.context.commands` (`commandById` has no caller in `src/`).
`advance()` consults proof only for Prove/Ship and intent only for Ship
(`src/core/advance.ts:20-26`); passing Brief/Build/Clean needs only a clear
trace.

Verified end to end in a throwaway repo with a Core→Shell import:
`pippy scan` exited 2 (`boundary/import`), `pippy prove` passed, and five
`step pass` calls plus `intent --yes` reached "all five steps passed" while
`glance` simultaneously reported the same violation as blocking.

Fix: make `advance()` require a current scan verdict for every `pass`, and
make `prove()` run the project's own typecheck/test/build commands from the
locked context. Test: the probe repo above must not reach Ship.

### 2. No proof is bound to the code it proved

State and trace moves carry no tree hash, diff hash, or HEAD
(`src/core/trace.ts:20-27`). Any edit after Prove is invisible to Ship except
for spec/test tamper lines in the working diff. A consistent state+trace pair
can be written by hand and `verifyTrace` accepts it (verified: five forged
`pass` moves replay cleanly to a complete state).

Fix: bind each step attestation to (spec digest, tree hash, checker version,
prev-hash) and re-verify at Ship. Be honest about the limit: with one OS user
this is tamper-evident, not tamper-proof — SLSA Level 1 has the same property
(https://slsa.dev/spec/v1.2/build-track-basics). The external root of trust
must live outside the agent's privilege: a signed git commit or a human PR
approval.

### 3. The intent gate is an honor system

`pippy intent --yes` records a plain JSON file with no TTY, identity, or
signature check (`src/cli/intent.ts:64-65`). The same agent that must not
answer it can run it (verified in finding 1). Docs claim "a machine cannot
close that gate"; code does not enforce that.

Fix options, weakest to strongest: require an interactive terminal and a
typed confirmation of the exact tree hash being approved; record overrides
and report the yes-rate (a gate always answered yes is decoration); move the
root of trust to a signed commit / PR approval. Do not claim more than the
mechanism gives.

### 4. Sensors are line regexes over a hand lexer, and aliases walk through

`src/core/lexer.ts` blanks template-literal contents including `${...}`
expressions, and every purity rule is a spelling pattern
(`src/core/purity.ts:16-29`). Verified misses, all printing CLEAN:

- `const n = Date.now; n()`, `globalThis['Date'].now()`, `eval('Date.now()')`,
  `` `${Date.now()}` ``, `process?.env`, `const f = globalThis.fetch`
- multiline imports — the normal output of every formatter
  (`import {\n h\n} from '../shell/driver.js'` scanned CLEAN, verified;
  `src/core/importStatements.ts:14-42` is per-line and takes the first
  string on the import line)
- `@/shell/driver.js` and `src/shell/driver.js` imports (no tsconfig
  `paths`/`baseUrl` resolution in `src/core/resolve.ts`)
- dynamic `import(p)` / `require(p)` with the specifier on another line
- Python `importlib.import_module('os')`, `__import__('subprocess')`
- Go module-path imports; Java files (no import scanner at all,
  `src/core/importStatements.ts:23-33`)

Fix: resolve tsconfig paths and workspace aliases; refuse (exit 2) on
dynamic specifiers, `eval`/`Function`/computed member access to platform
objects in deterministic layers; or move to real parsers and refuse on parse
error nodes. Tree-sitter itself recovers from broken code with ERROR nodes,
so a parser only helps if errors refuse (https://tree-sitter.github.io/tree-sitter/).

### 5. The layer boundary is a folder-name guess, re-guessed on every scan

Layers are classified by path segment regexes (`src/core/layers.ts:43-66`)
and `collectFindings` re-detects them from disk on every scan
(`src/cli/scan.ts:41`); the locked spec's layers are not used. Verified:
moving impure code from `src/core/` to `src/lib/` makes it "Shell" and every
purity rule stops applying. Test paths launder arbitrarily: Core importing a
`test/` helper that imports Shell and calls `Date.now()` scanned CLEAN
(boundaries skip test importers, `src/core/boundaries.ts:20`; layers skip
test targets, `src/core/boundaries.ts:24-25`).

Fix: use the locked layer model at scan time; treat any reclassification as
a spec change needing re-lock; give test files a rank that cannot be
imported by production code (or flag production→test imports directly).

### 6. Spec lock validation ignores layers and context

`validateSpec` pins steps, transitions and invariants, but not layers or
context (`src/core/spec.ts:115-143`). Verified: emptying all layer file
lists, then re-locking, passes `validateSpec` and `verifySpecLock`. The
tamper gate only sees uncommitted working-diff edits
(`src/core/tamper.ts:9,24`), so a committed weakened spec is history.

Fix: validate that locked layers match a fresh detection, or that differences
are exactly the reviewed set; surface "spec changed since Brief" as a diff a
person approves, not a hash a command recomputes.

The tamper gate has the same horizon problem: it reads only the uncommitted
working diff vs HEAD (`src/cli/prove.ts:138-142`). Commit a weakened test
(or rename a test file to `src/helper.ts`, which is not a deletion) and the
evidence is gone. Assertion *counting* also passes a swap of
`expect(x).toBe(2)` for `expect(true).toBe(true)` (equal counts). Bind test
integrity to the tree hash in finding 2, not to a diff anyone can commit.

Related: `validateSpec` runs only inside `prove()`; `readVerifiedSpec`
hash-checks alone (`src/cli/project.ts:49-55`), so `advance`, `intent` and
hooks accept a re-locked weakened or malformed spec that `prove` rejects —
and a null step crashes `validateSpec` into a stack trace that the hook
catches as exit 0 (`src/cli/hook.ts:40-42`). `SECURITY.md:9` claims human
review via `pippy spec lock --approve`; no such flag exists in `src/cli/`.
Fix the doc or implement the flag; run the same validation on every surface.

### 7. RED proofs prove the canonical spelling only

Each rule has one hand-written fixture authored with its sensor
(`src/core/proofs.ts:57-77`) and `proveGate` requires exactly that finding
(`src/core/gate.ts:112-126`). This detects a sensor that died completely; it
cannot detect the alias variants in finding 4. It is the inverse of mutation
testing's lesson: a check that has never failed on an *unseen* fault carries
little information (https://stryker-mutator.io/docs/mutation-testing-elements/equivalent-mutants/).

Fix: keep the RED/GREEN proofs, add an adversarial variant corpus per rule
(the probe cases above are a ready seed), and add meta-mutation: flipping a
sensor to always-pass must make `prove` fail. Report live variants by name;
do not chase a percentage.

### 8. "Hollow test" and "swallowed error" check for vocabulary, not effect

`test/hollow` fires only when no assert-shaped token appears
(`src/core/slop.ts:15,156`); `expect(true).toBe(true)` and `assert.ok(true)`
pass (verified). `catch { ignore(e) }` and `catch { return 0 }` pass
(verified). Split secrets (`'sk-' + '...'`), secrets in test files, and
`as unknown as T` casts also pass (verified). Compiler escapes beyond the
three spellings pass too: `// @ts-nocheck`, Python `# pyright: ignore`,
`cast(Any, x)` (verified). Conversely an explanatory `// TODO: document
this` comment blocks with no waiver mechanism anywhere in `src/` — false
positives with no audited escape hatch train agents to reword comments
instead of fixing code. Add a waiver file (rule, path, reason, expiry)
bound into the spec hash, so suppression is reviewed, not invisible.

Fix: execution beats tokens — run the changed tests against a mutated
subject (historical-revert or one mutant per changed line) and require a
kill; treat catch bodies that only call a no-op-shaped handler or return a
constant as swallowed; extend secret scan to test files.

### 9. Hooks fail open, and the main edit hook cannot block

Any hook error returns exit 0 (`src/cli/hook.ts:40-42`), and Claude wiring
uses PostToolUse, which by the harness's own docs cannot undo the edit — it
only returns feedback (https://code.claude.com/docs/en/hooks). A missing or
crashing pippy is indistinguishable from a clean scan.

Fix: `doctor` should run a canary per harness — plant a boundary violation,
attempt the edit through that harness, and report blocked/not-blocked per
agent. Use PreToolUse blocking where the harness supports it. Silence must
mean "checked", never "hook absent". Keep fail-open for SessionStart;
fail closed at Stop/commit/Ship. Today only some agents get a hook at all
(Cursor/Gemini/Copilot get MCP/rules only; the OpenCode plugin injects
context and ignores exit codes, `src/cli/adapters.ts:501-525`), generated
files are written once and never refreshed (`writeIfAbsent`,
`src/cli/adapters.ts:726`), and removal requires byte-equality with the
*current* generator output — so after an upgrade, `--remove` silently
leaves the old wiring behind. Version the generated marker and refresh on
`adapters` re-run.

### 10. State writes are not a transaction, and the simulator models a safer world

`advance()` writes state, then appends trace (`src/cli/advance.ts:100-104`):
two writes, no lock, no fsync, fixed temp name `${path}.tmp`
(`src/shell/store.ts:51-53,59-61`). The simulator models only single-file
atomic rename (`src/core/simShell.ts:20-27`), so the real crash window —
state advanced, trace not yet appended — is unmodelled and blocks the next
move by design. Rename gives atomic visibility, not durability; durable
publish needs fsync of file and directory
(https://lwn.net/Articles/323412/).

Fix: one append-only journal as the source of truth (state derived by
replay), unique temp names, file+dir fsync, and a lock file with stale
detection for parallel agents. Extend the simulated shell to the real
two-write sequence and crash it between writes.

### 11. Seeded simulation mostly checks the engine against itself

`exploreTransitions` BFS-walks the same `transition()` that `checkInvariants`
judges (`src/core/simulate.ts:41-63`). That is a useful regression net, not
evidence the invariants are the right ones. INV-4 is implied by INV-1/INV-6;
INV-5's "never decreases" is not checkable from one state, only across a
trace (and trace replay does check restart revisions).

Fix: keep BFS (the reachable space is tiny). Spend proof budget where
uncertainty lives: sensor variants (finding 7), execution of project tests
(finding 1), and the shell crash model (finding 10).

## Second-order improvements

- **Native checkers in Prove.** Run locked `typecheck`/`test`/`build`
  commands; a passing visible suite still overfits (agents pass generated
  tests yet fail held-out ones at rates around 22–33% in one study,
  https://arxiv.org/abs/2511.16858 — treat the number as suspect, the
  mechanism as real). Keep a private corpus of past failures that the agent
  never sees, and report the visible/held-out gap.
- **Language honesty.** Java/Ruby/C#/PHP are counted as code files but no
  sensor reads them; Go/Rust get import strings only. Either refuse those
  extensions in Brief or state the blind spot in `glance`. Dynamic-escape
  constructs (`eval`, subprocess, reflection) should at minimum refuse in
  deterministic layers.
- **Scale and availability.** Every scan reads the whole tree synchronously
  (even `--diff`, even on every PostToolUse hook and every studio request),
  with per-match bracket rescans that make adversarial files quadratic
  (`src/core/lexer.ts:270-301`); one unreadable or >512 KiB file refuses the
  entire scan (`src/shell/scan.ts:26-27,127-130`), so one generated file can
  wedge the factory. Worse, directories named `build`, `dist`, `target`,
  `vendor`… are skipped at *any* depth and the skip list is discarded before
  the refusal check — `src/core/build/evil.ts` with a boundary import was
  invisible in a live CLI run (verified: file count stayed 2). Symlinked
  directories are followed with no visited-set — a one-file repo with a
  symlink loop reported 41 files (verified). Respect `.gitignore`, skip
  symlinked dirs (or bound them), cache by content hash, scope refusal to
  the diff, and make skipped-evidence loud.
- **MCP contract drift.** Advertised verdict enums exclude `refuse`
  (`src/core/mcp.ts:74,160,186` allows only clean/blocked/done) while the
  CLI returns `refuse` — a strict client sees schema-invalid output exactly
  in the degraded case. `runs`/`steps` parameters have no upper bound
  before the simulation loop. Fix the enums, cap the parameters, and add a
  contract test that drives an empty repo through `scan_diff`.
- **Brief inference limits.** Commands come from a fixed id list, frameworks
  from a hardcoded table, one manifest at the root (`src/core/context.ts`).
  Monorepos, nested packages and non-npm test runners are invisible. Mined
  behaviour can only propose invariants; with few observations most mined
  invariants are spurious (https://homes.cs.washington.edu/~mernst/pubs/invariants-tse2001.pdf).
  Keep Brief inference, but mark each inferred fact with its evidence and
  let a person promote it.
- **Cognitive warnings.** The evidence that nesting/compounds metrics
  predict comprehension is mixed and metric-vs-metric comparisons are
  roughly tied (https://doi.org/10.1016/j.jss.2022.111561). Warn-only is the
  right severity; do not promote them to blocks. Brace-depth counting also
  miscounts JSX and template literals.
- **MCP pin.** `MCP_PROTOCOL_VERSION` is pinned to 2025-06-18
  (`src/core/mcp.ts:13`) while 2025-11-25 exists. Negotiate versions, keep
  tools read-only and narrow, and treat tool descriptions as untrusted text
  (https://modelcontextprotocol.io/specification/2025-11-25/server/tools).
- **Eval.** Three fixtures, one sample per arm, bypass counted as a lower
  bound (`eval/README.md:40-42`). Grow a held-out fixture set from real
  failures, run multiple seeds/models, and report counts with n, not
  percentages alone.
- **First-run launcher.** On a fresh clone with no built `dist/`, no package
  install and no recorded cli-path, every wired agent config calls a
  launcher that exits 1 ("no pippy CLI found", verified before first build).
  Doctor should detect this state and print the one command that fixes it.

## What is already strong — keep it

- Refusing on empty/skipped/capped evidence instead of passing.
- RED/GREEN gate shape (`createGate`) and seeded replay of simulation
  failures.
- Deterministic pure core; one `advance()` shared by CLI, hooks and MCP.
- Trace replay catching naive hand-edits of `state.json`.
- Read-only loopback studio with path-traversal tests.

## Suggested order

1. Gate `advance()`/`prove()` on scan + native checks (finding 1).
2. Bind attestations to tree hash; validate locked layers (findings 2, 6).
3. Refuse dynamic/aliased escapes; lock layer model at scan (findings 4, 5).
4. Adversarial variant corpus + meta-mutation (findings 7, 8).
5. Per-harness canary in `doctor`; PreToolUse where supported (finding 9).
6. Journal-based state with lock and fsync; model it in the simulator
   (finding 10).
7. Honest intent root of trust outside agent privilege (finding 3).
