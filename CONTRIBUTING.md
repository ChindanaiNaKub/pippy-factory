# Contributing to pippy-factory

Thank you for helping build `pippy-factory`.

## Architecture Rules

`pippy-factory` practices the **Deterministic Core, Non-Deterministic Shell** model it enforces:

- **`src/core/` (Deterministic Core):** Pure state transitions, canonical hashing, spec-lock verification, context inference, adaptive layer classification, the source lexer, every sensor, and the seeded simulator with its in-memory shell and diff-tamper rules. Never import `node:fs`, `node:child_process`, `node:net`, or read `Date.now()`, `Math.random()`, `process.env`, or `fetch` inside `src/core/`. pippy scans itself, so a leak in Core fails `npm run check` through `pippy scan`.
- **`src/shell/` (Non-Deterministic Shell):** Filesystem scanning, `.pippy/` persistence (spec, state, the recorded trace and the intent answer), git diff reading, and the wall clock the watch strip shows.
- **`src/cli/` (CLI Entrypoint):** Argument parsing, exit codes (`0` ready, advice included, `1` error, `2` stopped by a named rule, refused evidence or a tampered lock), stdout/stderr wiring, the one `advance()` every surface moves through, the agent adapters and the MCP server.

Inner layers never depend on outer layers: `cli -> shell -> core`.

## Development Checks

```bash
npm ci
npm run check
```

`npm run check` runs TypeScript type checking (`tsc --noEmit`), compiles to `dist/`, and executes the full `node --test` suite including the formal checks: the bounded walk of every reachable state, the seeded property test that a seed replays the same run, and the round trip of a saved state.

## Pull Request Expectations

1. Keep `src/core/` pure and deterministic.
2. A rule's severity, its one-line repair and its voice live only in `src/core/findings.ts`;
   a new sensor returns `Finding`s and states its rule there, so "what do I do
   next?" and "why does this matter?" have one answer each. Whether a finding
   stops a change is not the table's answer: the stopping policy
   (`effectiveStoppingRules` there, fed by `.pippy/review.json`) decides — by
   default only `integrity/secret` stops, plus `boundary/import` when a profile
   is declared in `.pippy/layers.json`, and `--strict` restores the
   severity answer. Severity now only records which rules blocked before the
   advice-first default.
3. Sensors are pure functions over file text: they take lexed sources, never read
   the disk, and a test plants a violation as a string and asserts the rule and line.
4. Add or update tests in `test/` for every state invariant, spec-lock rule, sensor change, or proof result.
5. A prover violation names one of `PROOF_RULES` in `src/core/findings.ts`, so severity still has one owner.
6. Anything random in Core takes a seed; `simulate` must stay reproducible for a given seed, plan and spec.
7. Every accepted step action is recorded to `.pippy/trace.jsonl`, and `pippy prove` must be able to replay it.
8. Preserve zero runtime dependencies and local-only, zero-telemetry behavior.
9. Keep human-facing output concise (at most 4 scannable chunks) and agent-facing errors terse and actionable. `src/core/card.ts` owns that cap: `glanceCard` returns exactly four chunks, `watchStrip` one line and `agentDiagnostics` at most four repair lines; a test asserts the card keeps the cap for any state and any findings.
10. The intent check is the one gate a machine cannot close: it is recorded against the spec digest and question, and Ship refuses a missing, stale or negative answer. Keep it that way.
11. Every surface moves the factory through `advance()` in `src/cli/advance.ts`. The MCP tool, a hook and `pippy step` must refuse the same moves for the same reasons; `test/formal-advance.test.ts` walks every reachable state and every action to hold that true.
12. The MCP surface is `src/core/mcp.ts` (pure protocol) plus `src/cli/mcp.ts` (the wiring). Nothing but protocol lines goes to stdout there. Tool answers stay as terse as the card: one line for a clean change, at most four repair lines.
13. Adapters merge, never replace: preserve unknown keys and existing entries, parse a file before touching it, skip one you cannot parse, and write nothing on a second run. `test/adapters.test.ts` checks each of those on a config that already had content.
14. The `AGENTS.md` block and the Cursor rule are generated from one text in `src/cli/adapters.ts`, so the agent contract has one owner. The Claude adapter writes a one-line `CLAUDE.md` import only when the file is absent; an existing `CLAUDE.md` is left byte for byte as it was, and only a one-line import we wrote is removed.
15. Native components - the Claude plugin from `src/cli/plugin.ts` and the Codex, OpenCode and Cursor commands - are generated from that same guide text, and the command files name the tools exported by `MCP_TOOLS`. Every one is written only when absent and removed only while its bytes still match what pippy wrote. `test/native.test.ts` and `test/formal-adapters.test.ts` check this for all eight agents.
16. A `SessionStart` hook adds the four-chunk card as context and never gates; the PostToolUse and Stop hooks keep their exit-code contract. A new lifecycle hook must not change the gate behaviour. The one pre-tool exception is the `PreToolUse` Bash guard for `hook/bypass`: it advises at exit `0` as JSON context on stdout (neither harness shows exit-0 stderr) and refuses at exit `2` only when `effectiveStoppingRules` names the rule, and no other hook may refuse a command.
17. `eval/` may call a model only with the operator's explicit consent. Its dry-run path plants real fixtures and reads real gates without a model call, and a measured run refuses to start without `--consent`; `test/eval.test.ts` holds both.
18. A checker composes as a Gate in `src/core/gate.ts`: its rules come from `RULES`, its check returns findings and the evidence it read, and it carries one RED proof per rule plus a GREEN proof. Every rule id has exactly one RED proof that the gate's own check reports at the planted line; `test/formal-gate.test.ts` holds that and the rule that empty, skipped or capped evidence refuses.
19. The GitHub Pages site is `docs/index.html`. A change to `src/`, `README.md` or `package.json` updates it in the same commit; CI refuses the change without a `docs/` touch, unless a commit in the range carries a `Site-Skip: <reason>` trailer. `test/site.test.ts` holds the page to the locked steps, counts and dependency total.

20. Every number in `docs/improvement-research.md` comes from a command the note names.
