# pippy-factory

A local-first software factory for coding agents. You keep using Claude Code, Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot or anything else; pippy sits underneath them as a set of sensors and gates that push a change through five steps toward production-ready code.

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
node dist/src/cli/main.js glance     # the 2-second card
node dist/src/cli/main.js step pass  # pass the current step
```

Or link the binary and use `pippy`:

```bash
npm link
pippy init
pippy glance
```

`pippy init` also wires the factory into the agents this project uses, and
`pippy adapters` re-runs that wiring alone. It writes a small launcher at
`.pippy/agent/pippy.mjs`; every config calls that one relative command, so a
moved checkout, a reinstall or a teammate's clone keeps working. The launcher
finds the CLI in your project's installed `pippy-factory`, then `pippy` on PATH,
then a machine-specific path recorded in the gitignored `.pippy/agent/cli-path`.

## Use it from the agent you already have

There is one engine and four thin ways in: MCP, lifecycle hooks, git and the
terminal. Nothing about your agent changes; pippy only adds a gate it can call.

```bash
pippy adapters          # wire the agents installed here, changing nothing that was there
pippy adapters --all    # wire all eight targets anyway, for a new machine or a fresh clone
pippy adapters --agent codex   # wire or refresh just one
pippy adapters --dry-run       # print what would change, write nothing
pippy adapters --remove        # restore hooks and drop only entries pippy wrote
pippy doctor [--json]   # what each agent has wired, and the command that fixes it
pippy adapters --agent claude   # add the CLAUDE.md import when Claude Code needs it
pippy mcp               # speak MCP on stdio: six tools, three prompts, two resources
pippy hook <agent>      # what a lifecycle hook calls; exit 2 blocks the change
pippy hook claude SessionStart  # the four-chunk card as hook JSON, no gate
```

An agent counts as installed when its project folder is here (`.claude/`,
`.codex/`, `.cursor/`, `.gemini/`, `opencode.json`, or
`.github/copilot-instructions.md`) or its CLI is on PATH. `AGENTS.md`
and the git hooks are always written. `pippy doctor` starts `pippy mcp` once and
checks the handshake rather than trusting a config file, so it can tell a config
that points at an old absolute path from one that works. It exits `2` when an
agent needs a fix. `pippy adapters --remove` restores a hook from its
`<name>.pippy-local` neighbour and deletes only files and entries carrying the
pippy marker, leaving everything you wrote untouched.

| Agent | What `pippy init` writes |
| --- | --- |
| Claude Code | `.mcp.json`, `.claude/settings.json` PostToolUse and Stop hooks, a one-line `CLAUDE.md` importing `AGENTS.md` when there is none, and a plugin under `.claude/skills/pippy-factory/` with a `pippy` skill, a SessionStart glance hook and its own MCP server |
| Codex CLI | `.codex/config.toml` `[mcp_servers.pippy]`, `.codex/hooks.json`, `.agents/skills/pippy/SKILL.md` |
| OpenCode | `opencode.json` `mcp.servers.pippy`, `.opencode/plugins/pippy-factory.ts`, `.opencode/commands/pippy.md` |
| Cursor | `.cursor/mcp.json`, `.cursor/rules/pippy.mdc`, `.cursor/commands/pippy.md` |
| Gemini CLI | `.gemini/settings.json` with `mcpServers.pippy` and `AGENTS.md` in its context file list |
| GitHub Copilot | the same `.mcp.json` server (the CLI reads workspace `.mcp.json`) and `.github/copilot-instructions.md` when no instructions file exists |
| Anything else | `AGENTS.md` rules; `.git/hooks/pre-commit` and `pre-push` when the project is a git repository |

Every agent reads one contract in `AGENTS.md`: read `pippy glance`, edit, run `pippy scan --agent` until it prints nothing, run `pippy prove`, ask a person to answer the intent check before Ship, then pass the step. Exit `0` means pass, `2` means blocked, and silence from a hook means the edit passed. The Cursor rule, the Codex skill, the OpenCode and Cursor commands and the Claude skill are generated from that same text and name the six tools the server really serves, so they cannot drift. Claude Code reads `AGENTS.md` only when a project has no `CLAUDE.md`, so a fresh project gets a one-line `CLAUDE.md` that imports it; a `CLAUDE.md` you already wrote is left alone.

The Claude Code plugin lives under `.claude/skills/pippy-factory/`, which Claude Code loads from a repository without a marketplace or an install step. Its `SessionStart` hook returns the four-chunk card as `hookSpecificOutput.additionalContext`, so the model reads the factory state before its first turn. The hook is a context injection, not a gate; the PostToolUse and Stop hooks in `.claude/settings.json` still enforce the edit and proof gates. A standalone copy of the plugin is in `plugins/claude-code/` for `claude --plugin-dir`. Every native file is written only when absent, and removal deletes only the bytes pippy wrote.

Every file is merged, never replaced: an MCP server or hook you already had stays
exactly where it was, a TOML section is only appended when it is missing, and a
git hook that already existed is renamed to `<name>.pippy-local` and still runs
first. When `<name>.pippy-local` is already taken, the pair is left alone and the
line says so, because writing the shim would delete one of them. Hooks land in the
folder git names, so a linked worktree still runs them. Running the adapters twice
writes nothing the second time.

### What to commit and what to ignore

Commit the wiring so a clone arrives ready: `AGENTS.md`, `CLAUDE.md`, `.mcp.json`,
`.claude/settings.json`, `.claude/skills/pippy-factory/`, `.codex/config.toml`,
`.agents/skills/pippy/`, `.cursor/`, `opencode.json`, `.opencode/commands/`,
`.gemini/settings.json`, `.github/copilot-instructions.md`,
`.pippy/spec.json` and `.pippy/spec.lock.json`, and the launcher
`.pippy/agent/pippy.mjs`.

Ignore what belongs to one checkout or one machine: `.pippy/state.json`,
`.pippy/context.json`, `.pippy/trace.jsonl`, `.pippy/intent.json`, and the
recorded `.pippy/agent/cli-path` and the ownership marks
`.pippy/agent/claude-import` and `.pippy/agent/gemini-context`. The launcher itself is portable, so it is not in
that list. The `.gitignore` in this repository already carries these entries.

Codex loads a project `.codex/` only when the repository is trusted, so mark the
project trusted once if pippy does not appear there.

### The MCP server

`pippy mcp` is a stdio server with no dependencies, so any agent that speaks MCP
can drive the factory without a configuration of its own. A client can call
`server/discover` first: it names the versions the server really speaks
(`2026-07-28` over per-request metadata, `2025-06-18` over the older handshake),
its capabilities and a three-sentence description of the loop. An unknown
version gets a `-32022` error listing the supported ones instead of a reply in a
version the server does not speak; a legacy `initialize` is always answered with
the legacy version pippy implements.

| Tool | Answers |
| --- | --- |
| `factory_status` | the same four chunks as `pippy glance` |
| `factory_context` | languages, commands, layers, the locked spec and the step |
| `scan_diff` | `clean` in one line, or at most four repair lines for the change |
| `check_invariants` | the proof verdict, with the seed that replays a failure |
| `factory_advance` | pass, fail, retry or restart, refused exactly when the terminal refuses |
| `pippy_check` | scan, proof and the card with its one next command in one call |

Every tool has a display title and annotations: the five read tools are marked
read-only, `factory_advance` is marked as changing state, and none opens the
outside world, so a client can stop asking for approval to read the card.
`factory_status`, `factory_context`, `scan_diff` and `pippy_check` also return
`structuredContent` that matches their advertised `outputSchema`; the plain text
is still there for older clients.

Three prompts — `/fix_change`, `/explain_block` and `/ship_check` — hand the
agent the repair, block and ship loops. It also serves `pippy://context` and
`pippy://status` as resources. A tool that cannot answer says so as an error
result; a blocked change is an ordinary answer, because an agent should read the
repair, not a failure.

`factory_advance` runs the same gates as `pippy step`: an untrusted trace, an
uncleared proof and an unanswered intent check all refuse the move and leave the
saved state untouched, so an agent cannot skip a gate by asking over MCP.

### Hooks

A hook is a command whose exit code is the whole conversation:

```
pippy hook claude      # PostToolUse: scan the change, exit 2 when it blocks
pippy hook claude      # Stop: run the proof and the whole-project scan
pippy hook claude SessionStart  # print the card as JSON context, never block
```

At most four repair lines reach stderr and nothing reaches stdout, so the agent
reads a fix and not a report. A hook on a project that was never briefed, on a
payload that is not JSON, or on a pippy bug exits `0` with one line, because a
hook must never be the reason someone cannot work.

## The 2-second glance

`pippy glance` prints exactly four chunks, so the whole factory fits in one look:

```
pippy · blocked · ●─◉─○─○─○ · Build · 2 blocking · 1 warning · 12 files
Intent ? Core stays pure, and the Shell keeps every side effect. Is that still true of this change? · pippy intent --yes
Hotspots 1 src/core/order.ts:1 boundary/import · 2 src/core/messy.ts:40 cognition/nesting · +3 more
Next src/core/order.ts:1 boundary/import · move the import outward or depend on an interface you own · 6 invariants · 4 transitions · spec 826b01332bb0
```

The chunks always mean the same thing:

1. **State** - the traffic light, the five-step bar, the current step, the counts and the files read.
2. **Intent** - the one plain-English sentence this project must keep true, the question to confirm it, or the answer already recorded.
3. **Hotspots** - the top three places to look, ranked so a broken boundary or invariant comes first.
4. **Next** - the one command that moves the change forward, with the locked invariant count and spec digest.

Scripts and agents can pass `--json`; it carries the same four chunks plus every
ranked hotspot.

`pippy watch` is the same information as one line, repainted in place while an
agent edits. It reads the whole project like the card, and `--diff` follows the
change instead:

```
pippy watch · ◉ Build · 2 blocking · 1 warning · 12 files · 14:03:22
```

## Confirm the intent before Ship

Before a change leaves the factory, a person answers one question about the rule
that matters for the project's layer depth:

```bash
pippy intent         # read the question and any recorded answer
pippy intent --yes   # record that the change matches the intent
pippy intent --no    # record that it does not, which leaves Ship shut
```

The answer is bound to the spec digest and the question wording, so a re-locked
spec asks again rather than trusting an old yes. `pippy step pass` at **Ship**
refuses to finish while the answer is missing, stale or no.

## Agents get four lines, not a wall

`pippy scan --agent` prints at most four terse repair lines, worst first, and
prints nothing at all when the change is clean:

```
src/core/order.ts:1 boundary/import · move the import outward or depend on an interface you own
```

A hook can run it on every edit and hand the lines straight back to the agent.
Every rule states both its severity and its one-line repair in
`src/core/findings.ts`.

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
pippy glance [--diff]    the 4-chunk 2-second card; --diff reads only the change
pippy watch [--diff]     one live strip; --once prints it once; --interval <ms> sets the pace
pippy intent             read the plain-English intent check; --yes / --no records the answer
pippy scan [--diff]      every sensor on the whole project, or on what changed
  --agent                  at most four terse repair lines, and silence when clean
  --staged                 only what is staged for commit
  --base <ref>             only what this branch adds over a ref
  --json                   every finding, for an agent
pippy spec show          print the locked spec
pippy spec verify        check the spec against its lock
pippy spec lock          re-lock after a reviewed change
pippy adapters [--all]  wire the agents installed here, or all of them with --all
  --agent <id>             wire or remove just one agent
  --dry-run                print outcomes without writing
  --remove                 restore hooks and drop only pippy's own entries
pippy doctor [--json]    one line per agent with the command that fixes it; exit 2 if a fix is needed
pippy mcp                the Model Context Protocol server on stdio
pippy hook [agent] [event]  the gate an agent hook calls; exit 2 blocks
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
person has to see, then where the rest are. `--agent` prints one repair line per
finding for a machine; `--json` holds them all.

`pippy glance` always prints four lines and `pippy watch` one, whatever the project
holds: the cap is what makes the card readable in two seconds.

## Architecture

pippy practices the model it enforces:

- `src/core/` - pure, deterministic: state machine, invariants, canonical hashing, spec and lock rules, layer and context inference, the source lexer, every sensor, and the seeded simulator with its in-memory shell. No filesystem, network, clock, randomness or environment; even its random numbers come from a seed.
- `src/shell/` - the world: filesystem scanning, manifests, git diff, `.pippy/` persistence.
- `src/cli/` - argument parsing, exit codes, terminal output, the adapters and the MCP server. The move itself lives once, in `src/cli/advance.ts`, so the terminal, a hook and an MCP tool cannot disagree about a gate.

Dependencies point inward only: `cli -> shell -> core`.

## Agent eval

`eval/run.mjs` measures whether an agent reaches green faster with pippy. It
plants three real changes in fresh repositories - a boundary leak, a blocked
proof and a stale intent answer - and runs each in two arms: wired with
`pippy adapters --all`, and with no wiring at all. It records turns, green
results, gate bypasses and reported token cost for both arms.

```bash
node eval/run.mjs --dry-run   # offline: prepare fixtures and read real gates
node eval/run.mjs --run --consent --out ./results
```

A measured run calls a model and costs tokens, so it exits `2` without
`--consent`; only run it with the operator's approval. The dry run makes no
model calls. See `eval/README.md` for the exact metrics and their limits.

## Development

```bash
npm ci
npm run check
```

`npm run check` type-checks, builds and runs the full `node --test` suite, including the formal bounded check of the state machine, the seeded property test of the spec lock, the seeded property test checking that the dependency rule reports exactly the outward imports, the bounded check that the engine accepts exactly the moves the spec allows, and the seeded property test that a seed always replays the same run.

The sensors are pure functions over file text, so a test plants a violation in a
string and asserts which rule fired and on which line; `test/scan-cli.test.ts` and
`test/prove-cli.test.ts` run the built CLI against throwaway git repositories for the
end-to-end behaviour. `test/mcp-cli.test.ts` drives a real `pippy mcp` session over
a pipe, and `test/adapters.test.ts` checks every config merge against a file that
already had something in it. `test/doctor.test.ts` drives the doctor against real
wired and stale projects, and `test/formal-adapters.test.ts` walks every agent,
config shape and `CLAUDE.md` content to hold the launcher, removal and shared-guide
rules. CI checks the project the same way an agent does: it runs `pippy scan` and
`pippy prove` against this repository's locked spec. `test/native.test.ts`
drives the eight adapters, the plugin and the SessionStart card against real
projects; `test/eval.test.ts` checks the eval's offline fixtures and its
consent refusal; `test/formal-adapters.test.ts` walks every agent and config
shape to hold the launcher, removal and shared-guide rules.

pippy does not shell out to Quint, Dafny or Z3. Its invariants are checked by seeded
simulation and by walking the machine's reachable states, which needs no external
solver and no network.

## License

MIT. See [LICENSE](LICENSE).
