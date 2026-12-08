# pippy-factory

A local-first software factory for coding agents. You keep using Claude Code, Codex, OpenCode, Cursor or anything else; pippy sits underneath them as a set of sensors and gates that push a change through five steps toward production-ready code.

Everything runs on your machine: no telemetry, no API calls, no credentials.

## The five steps

| Step | What it does |
| --- | --- |
| **Brief** | Reads the repository, infers languages, commands and layers, then locks what must stay true. |
| **Build** | Guards each edit against the dependency rule, core purity and compiler escapes. |
| **Clean** | Removes slop: duplicated helpers, hollow tests, dead exports, needless complexity. |
| **Prove** | Runs seeded simulation and every allowed state transition against the locked spec. |
| **Ship** | Confirms an untampered spec and a readable intent check before the change leaves. |

A state can only move forward through these steps, one at a time, and only by the transitions in the spec. An agent cannot skip a gate.

## Install and use

```bash
npm install
npm run build
node dist/src/cli/main.js init       # brief this repository
node dist/src/cli/main.js step       # where the factory stands
node dist/src/cli/main.js step pass  # pass the current step
```

Or link the binary and use `pippy`:

```bash
npm link
pippy init
```

## What `init` writes

`.pippy/spec.json` holds the project context, the detected layer model, the state invariants and the allowed transitions. `.pippy/spec.lock.json` holds its SHA-256. Any edit to the spec breaks the lock and blocks progression with exit code `2` until a person reviews it and runs `pippy spec lock`.

`pippy spec lock` refuses a spec that weakens the factory: steps, transitions and invariants must still match the engine, so re-locking cannot remove a gate.

## Layers

The detector chooses the depth the project needs:

- **Core/Shell** for a small service: pure decisions in Core, everything that touches the world in Shell.
- **Clean Architecture** when the project already separates domain from infrastructure, or is large enough that mixing them would hurt: Entities, Use cases, Interface adapters, Frameworks and drivers.

Either way the rule is the same: a file may import only from its own layer or an inner one.
`pippy scan` detects the model again from the files on disk, so a file added after
`pippy init` is still classified and checked.

## Sensors

`pippy scan` reads the code the way a compiler would, without needing one: it lexes
every TypeScript, JavaScript and Python file, so a rule matches code and never a
comment or a string that only looks like code. Findings are one plain sentence each,
with the file and line, and the exit code is the answer a hook or a person reads.

**Blocks a change (exit `2`)**

| Rule | What it catches |
| --- | --- |
| `boundary/import` | an inner layer importing an outer one |
| `purity/clock`, `purity/random`, `purity/io`, `purity/db` | Core reading the clock, unseeded randomness, the network, the environment, the filesystem or a database |
| `escape/as-any`, `escape/ts-ignore`, `escape/type-ignore` | a silenced type error |
| `integrity/phantom-import` | an import of a file that is not there |
| `integrity/swallowed-error`, `integrity/stub`, `integrity/secret` | an empty catch, an unimplemented path, a credential in source |
| `test/hollow`, `test/focused` | a test that asserts nothing, or an `.only` / `.skip` left in |

**Warns and never blocks (exit `0`)**

| Rule | What it catches |
| --- | --- |
| `cognition/nesting` | four or more nested conditions or loops |
| `cognition/compound-condition` | a condition joining four or more tests |
| `cognition/deep-inheritance`, `structure/shallow-wrapper` | a class three levels deep, a function that only forwards its arguments |
| `escape/non-exhaustive-switch` | a switch with no default and no never check |

Severity lives in one place, `src/core/findings.ts`, so the answer to "does this stop
an agent?" never differs between a rule and its report.

`pippy scan --diff` reports only the lines the working change added, so a repository
with old violations does not bury the one an agent just wrote. New untracked files
count as changed from line one. `--staged` scans what is about to be committed and
`--base <ref>` scans what a branch adds.

## Commands

```
pippy init [--force]     scan, infer and lock the project
pippy context [--json]   what pippy knows about the project
pippy layers [--json]    the detected layer model
pippy scan [--diff]      every sensor on the whole project, or on what changed
  --staged                 only what is staged for commit
  --base <ref>             only what this branch adds over a ref
  --json                   every finding, for an agent
pippy spec show          print the locked spec
pippy spec verify        check the spec against its lock
pippy spec lock          re-lock after a reviewed change
pippy step [status]      show the factory state
pippy step pass|fail|retry|restart
```

Exit codes: `0` ready, `1` error, `2` blocked or spec tampered.

The scan prints at most four lines: the verdict with its counts, then the findings a
person has to see, then where the rest are. `--json` holds them all.

## Architecture

pippy practices the model it enforces:

- `src/core/` - pure, deterministic: state machine, invariants, canonical hashing, spec and lock rules, layer and context inference, the source lexer and every sensor. No filesystem, network, clock, randomness or environment.
- `src/shell/` - the world: filesystem scanning, manifests, git diff, `.pippy/` persistence.
- `src/cli/` - argument parsing, exit codes and terminal output.

Dependencies point inward only: `cli -> shell -> core`.

## Development

```bash
npm ci
npm run check
```

`npm run check` type-checks, builds and runs the full `node --test` suite, including the formal bounded check of the state machine, the seeded property test of the spec lock, and the seeded property test checking that the dependency rule reports exactly the outward imports.

The sensors are pure functions over file text, so a test plants a violation in a
string and asserts which rule fired and on which line; `test/scan-cli.test.ts` runs
the built CLI against throwaway git repositories for the end-to-end behaviour.

## License

MIT. See [LICENSE](LICENSE).
