# pippy-factory

A local-first software factory for coding agents. You keep using Claude Code, Codex, OpenCode, Cursor or anything else; pippy sits underneath them as a set of sensors and gates that push a change through five steps toward production-ready code.

Everything runs on your machine: no telemetry, no API calls, no credentials.

## The five steps

| Step | What it does |
| --- | --- |
| **Brief** | Reads the repository, infers languages, commands and layers, then locks what must stay true. |
| **Build** | Guards each edit against the dependency rule, core purity and compiler escapes. |
| **Clean** | Removes slop: duplicated helpers, hollow tests, dead exports, needless complexity. |
| **Prove** | Simulates seeded runs over the machine and checks every move against the locked spec. |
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

## Prove

`pippy prove` is the gate that catches what a green test suite hides. It runs three
checks over the locked spec and prints one verdict:

1. **Transitions.** It walks every state the factory can reach and every action,
   and holds the engine to the spec in both directions: no move the spec forbids,
   and no spec rule the engine never takes.
2. **Simulation.** It drives seeded random action sequences through the state
   machine and a simulated shell, cutting a write short at an unpredictable point.
   After every move it checks the six state invariants and reads the state file
   back, so a broken invariant or a half-written state is found with the seed that
   found it.
3. **The recorded trace.** Every `pippy step pass|fail|retry|restart` appends its
   move to `.pippy/trace.jsonl`. `prove` replays that file on the engine, holds
   each move to the spec, and requires the saved `.pippy/state.json` to be exactly
   the state the trace ends in. A state past the first step without a trace is
   blocked too, because nothing then records how it was reached. A hand-edited
   state that skips a gate is therefore blocked rather than silently accepted, and
   `pippy step restart` is the way out of a lost trace.

A failing run prints the seed that replays it:

```
pippy prove · blocked · 6 invariants · 4/4 transitions · 1 seeds · 1 moves · spec sha256 826b01332bb0
  ✕ proof/invariant · the state violates INV-3 after pass
  replay · pippy prove --seed 'pippy' --steps 64
```

The first run takes `--seed` exactly as given and later runs append `#1`, `#2`, so
re-running with the printed seed repeats the same failure first.

`pippy prove` also blocks a spec edited after it was locked, a re-lock that weakens
a gate, and a change that deletes a test file or removes assertions from one. A spec
a project adds for the first time is not tampering: there is no earlier locked
version to weaken.

The factory itself is held to the same facts. Before every `pippy step` action the
saved state must be the state the recorded trace ends in, and passing **Prove** or
**Ship** runs the whole proof, so an edited `.pippy/state.json` cannot skip a gate.
`pippy step restart` begins a new history when a trace is lost or broken.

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
pippy prove [options]    simulate, check every transition and the recorded trace
  --seed <seed>            the seed to run (default pippy); a failing seed replays
  --runs <n>               how many seeds to try (default 8)
  --steps <n>              how many actions in one run (default 64)
  --json                   the full proof, for an agent
pippy step [status]      show the factory state
pippy step pass|fail|retry|restart
```

Exit codes: `0` ready, `1` error, `2` blocked or spec tampered.

The scan prints at most four lines: the verdict with its counts, then the findings a
person has to see, then where the rest are. `--json` holds them all.

## Architecture

pippy practices the model it enforces:

- `src/core/` - pure, deterministic: state machine, invariants, canonical hashing, spec and lock rules, layer and context inference, the source lexer, every sensor, and the seeded simulator with its in-memory shell. No filesystem, network, clock, randomness or environment; even its random numbers come from a seed.
- `src/shell/` - the world: filesystem scanning, manifests, git diff, `.pippy/` persistence.
- `src/cli/` - argument parsing, exit codes and terminal output.

Dependencies point inward only: `cli -> shell -> core`.

## Development

```bash
npm ci
npm run check
```

`npm run check` type-checks, builds and runs the full `node --test` suite, including the formal bounded check of the state machine, the seeded property test of the spec lock, the seeded property test checking that the dependency rule reports exactly the outward imports, the bounded check that the engine accepts exactly the moves the spec allows, and the seeded property test that a seed always replays the same run.

The sensors are pure functions over file text, so a test plants a violation in a
string and asserts which rule fired and on which line; `test/scan-cli.test.ts` and
`test/prove-cli.test.ts` run the built CLI against throwaway git repositories for the
end-to-end behaviour.

pippy does not shell out to Quint, Dafny or Z3. Its invariants are checked by seeded
simulation and by walking the machine's reachable states, which needs no external
solver and no network.

## License

MIT. See [LICENSE](LICENSE).
