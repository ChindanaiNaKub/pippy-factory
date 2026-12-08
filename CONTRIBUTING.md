# Contributing to pippy-factory

Thank you for helping build `pippy-factory`.

## Architecture Rules

`pippy-factory` practices the **Deterministic Core, Non-Deterministic Shell** model it enforces:

- **`src/core/` (Deterministic Core):** Pure state transitions, canonical hashing, spec-lock verification, context inference, adaptive layer classification, the source lexer and every sensor. Never import `node:fs`, `node:child_process`, `node:net`, or read `Date.now()`, `Math.random()`, `process.env`, or `fetch` inside `src/core/`. pippy scans itself, so a leak in Core fails `npm run check` through `pippy scan`.
- **`src/shell/` (Non-Deterministic Shell):** Filesystem scanning, `.pippy/` persistence, git diff reading, and process timestamps.
- **`src/cli/` (CLI Entrypoint):** Argument parsing, exit codes (`0` ready, `1` error, `2` blocked/tampered), and stdout/stderr wiring.

Inner layers never depend on outer layers: `cli -> shell -> core`.

## Development Checks

```bash
npm ci
npm run check
```

`npm run check` runs TypeScript type checking (`tsc --noEmit`), compiles to `dist/`, and executes the full `node --test` suite including formal invariant checks.

## Pull Request Expectations

1. Keep `src/core/` pure and deterministic.
2. A rule's severity lives only in `src/core/findings.ts`; a new sensor returns
   `Finding`s and states its rule there, so "does this block?" has one answer.
3. Sensors are pure functions over file text: they take lexed sources, never read
   the disk, and a test plants a violation as a string and asserts the rule and line.
4. Add or update tests in `test/` for every state invariant, spec-lock rule, or sensor change.
5. Preserve zero runtime dependencies and local-only, zero-telemetry behavior.
6. Keep human-facing output concise (at most 4 scannable chunks) and agent-facing errors terse and actionable.
