# pippy-factory

You prompt your coding agent and it works on anything you ask. pippy sits
underneath it as one sensor, not a driver: it reads the code the way a compiler
would, names the slop and the shapes that become bugs or tech debt later, and
explains each finding — why it matters, what it costs later, when that cost
lands, and the question only a person can answer. Advice by default: of the 33
rules, only a secret written into source stops a change unless your project
names more rules that stop. Everything else is a suggestion with its reason,
so you can fix it, accept it with your reason recorded, or ask why first —
never a blind trust, and never a forced silence.

pippy keeps five checkpoints that order the work (Brief, Build, Clean, Prove,
Ship); advisory findings never refuse a step. Clean code a person can read and
continue by hand is the point: the reasons are written down, and a decision
made once is remembered instead of re-asked.

Everything runs on your machine: no telemetry, no API calls, no credentials.

## Install and use

Agent first. Paste this prompt into your agent, for a new project or for
the project you already have:

```text
Read https://github.com/ChindanaiNaKub/pippy-factory/blob/main/docs/SKILL.md and set up pippy-factory in this project.
```

The agent installs the binary if needed, runs `pippy init` in the project
root and shows you the card. Prefer the terminal? One curl command installs
the prebuilt release tarball (checksum verified, Node >= 22 required), and
`pippy init` then briefs this repository and wires your agents:

```bash
curl -fsSL https://raw.githubusercontent.com/ChindanaiNaKub/pippy-factory/main/install.sh | sh
pippy init                   # brief this repository and wire your agents
pippy glance                 # the 2-second card
pippy review                 # findings waiting on your decision
pippy studio                 # open the local visual page
pippy step pass              # pass the current step
```

`pippy review` lists the findings still waiting on a person and records one
person's word — `pippy review --accept|--fixed|--ask <n> --reason "<why>"` —
in `.pippy/review.jsonl`, fingerprinted by rule, path and a short hash of the
flagged line. An accepted reason is the project's declared exception: later
scans stop repeating that finding until a later decision supersedes it. The
glance card, the studio page and the Ship intent question all name the
decisions still open.

With npm, `npx pippy-factory init` and `npm install -g pippy-factory` do the
same. From a checkout, run `npm ci && npm run build` first, then call
`node dist/src/cli/main.js` in place of `pippy`. `pippy init` also
writes a portable launcher at `.pippy/agent/pippy.mjs`, so every agent config
calls one relative command and a moved checkout keeps working.

The page `pippy studio` opens at `http://127.0.0.1:4321`. It is read-only: it
draws the machine, the change, the proof and the trace, while the CLI still
moves the steps.

## The five checkpoints

| Checkpoint | What it does |
| --- | --- |
| **Brief** | Reads the repository, infers languages, commands and layers, then locks what must stay true. |
| **Build** | Watches each edit for dependency-rule, core-purity and compiler-escape shapes, and advises with the reason. |
| **Clean** | Names slop — duplicated helpers, hollow tests, dead exports, needless complexity — for a person to weigh. |
| **Prove** | Simulates seeded runs, checks every move against the locked spec, proves every rule can fail and refuses empty evidence. |
| **Ship** | Confirms an untampered spec and a readable intent check before the change leaves. |

A state can only move forward through these checkpoints, one at a time, and only by the
transitions in the spec. An agent cannot skip a checkpoint, but an advisory finding
never refuses one: pass needs no stopping finding, a passing proof, and readable
evidence. Stopping is a short, named list — by default only `integrity/secret`; a
project names more in `.pippy/review.json`, a declared layer profile adds
`boundary/import`, and `--strict` restores the 22 rules that blocked before the
advice-first default. Before Ship, a person answers one plain-English intent
question; a machine cannot close that checkpoint.

## Ask an agent

Point an agent at [the pippy skill](docs/SKILL.md), or wire the agents already
installed in your project with `pippy adapters`. One engine, four thin ways in:
MCP, lifecycle hooks, git and the terminal. Read the repair, not a report.

```bash
pippy adapters              # wire the agents installed here, changing nothing that was there
pippy doctor                # what each agent has wired, and the command that fixes it
pippy mcp                   # speak MCP on stdio: six tools, four prompts, two resources
pippy explain <rule-id>     # why one rule matters: bad example, cost later, good example, the question to ask
```

Every command exits `0` ready (advice included), `1` error, `2` a stopping finding, refused evidence or a tampered spec.

## Promises

<!-- promises:begin -->
| Promise | Where it holds | Test that fails if it stops holding |
| --- | --- | --- |
| Brief step | `src/core/machine.ts` | `test/machine.test.ts` "starts with Brief active and every invariant holding" |
| Build step | `src/core/gate.ts` | `test/boundaries.test.ts` "blocks an entity that imports infrastructure in a Clean Architecture project" |
| Clean step | `src/core/debt.ts` | `test/debt-sensors.test.ts` "flags a function over 40 lines at its declaration and leaves 40 alone" |
| Prove step | `src/core/prove.ts` | `test/prove-cli.test.ts` "passes the Prove step once the trace agrees, and writes its move down" |
| Ship step | `src/cli/advance.ts` | `test/glance-cli.test.ts` "keeps Ship shut until a person confirms the intent" |
| Intent gate | `src/core/intent.ts` | `test/intent.test.ts` "confirms only a yes about this spec and this question" |
| Advice by default | `src/core/findings.ts` | `test/advice-default.test.ts` "pins the default and strict sets from the captain words and the old table" |
| Exit codes, CLI and hooks | `src/cli/main.ts` | `test/scan-cli.test.ts` "reports a clean project with exit code 0" |
| Four-chunk card | `src/core/card.ts` | `test/card.test.ts` "reads in four chunks with a stable order" |
| One advance() on every surface | `src/cli/advance.ts` | `test/formal-advance.test.ts` "accepts only moves the locked spec lists, from every reachable state" |
| Six tools, four prompts, two resources | `src/core/mcp.ts` | `test/mcp.test.ts` "lists six tools with titles, annotations and schemas on the structured three" |
| Zero runtime dependencies | `package.json` | `test/site.test.ts` "states the runtime dependency count package.json carries" |
| Spec lock | `src/core/spec.ts` | `test/formal-spec-lock.test.ts` "a locked spec always verifies back" |
<!-- promises:end -->

## Documentation

One question per page:

- [Getting started](docs/getting-started.md) — install, wire agents, what to commit and ignore, per-agent entry points.
- [The five checkpoints](docs/steps.md) — the state machine, the intent check and what `init` writes.
- [Agents and hooks](docs/agents.md) — the eight targets, the shared contract and lifecycle hooks.
- [The MCP server](docs/mcp.md) — tools, prompts, resources and honest versions.
- [Sensors](docs/sensors.md) — the one rule that stops by default, the 32 that advise, and how to read a diff.
- [Prove](docs/prove.md) — transitions, seeded simulation and the recorded trace.
- [pippy studio](docs/studio.md) — the local read-only visual page and its routes.
- [Architecture](docs/architecture.md) — layers, the agent eval and development checks.
- [The pippy skill](docs/SKILL.md) — the short prompt an agent reads first.

## Development

```bash
npm ci
npm run check
```

`npm run check` type-checks, builds and runs the full test suite, including the
bounded and seeded formal checks. See [the architecture page](docs/architecture.md)
for how pippy holds itself to the same advice it gives.

## Prior art

pippy was inspired by [Redproof](https://github.com/schalermthai/redproof), which asks a question worth keeping: if a guardrail stopped detecting the problem tomorrow, would we know? Redproof is Apache-2.0 and proves guardrails can fail; pippy watches one change through a locked five-checkpoint machine and advises at each one. pippy shares no code with Redproof and is not affiliated with it.

## License

MIT. See [LICENSE](LICENSE).
