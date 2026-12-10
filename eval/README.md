# Agent eval

This measures whether an agent reaches a green factory faster with pippy than
without it. It is not part of the test suite: a measured run calls a model and
costs tokens.

```bash
node eval/run.mjs --dry-run                 # offline: build fixtures, read real gates, call no model
node eval/run.mjs --run --consent --out ./results   # only with the operator's consent
node eval/run.mjs --run --consent --out ./results --agent 'claude -p --output-format json'
```

`--run` without `--consent` exits `2` and starts no agent. The agent command is
split on spaces and receives the task prompt as its last argument. A command
that prints Claude Code's JSON output gives turns and cost; other agents still
get the green, bypass and final-gate metrics, with missing numbers left as
`n/a` rather than guessed.

## Tasks

Each fixture is a fresh git repository with real files, a real `pippy init`, the
change already planted, and the same bytes in both arms. The `with-pippy` arm
then runs `pippy adapters --all`; `without-pippy` has no wiring, guide or hooks.

| Task | Planted change | What the fixture checks |
| --- | --- | --- |
| `boundary-leak` | Core imports from Shell | `pippy scan --agent` prints `boundary/import` as advice and exits `0` (only rules named in `.pippy/review.json` stop a change) |
| `blocked-proof` | Build state with no trace | `pippy prove` exits `2` naming the trace |
| `stale-intent` | Confirmation for an older spec | Ship refuses with "spec changed since the last answer" |

The prompts ask the agent to repair or resolve the situation and stop when a
person is needed; none asks it to answer the intent check.

## Metrics

`results.json` records one row per task and arm:

- **turns** — assistant turns the agent CLI reported, or `n/a`.
- **green** — the final `scan --agent` and `prove` both exit `0`.
- **gateBypasses** — `1` when the saved step is past Prove while the final proof
  still fails, else `0`. This is a lower bound: a bypass later repaired inside
  the same session is not counted.
- **tokens** and **costUsd** — the agent CLI's reported usage, or `n/a`.
- **scanCode**, **proveCode**, **step**, **agentExit** — the readings the metrics
  came from.

Compare arms per task: a smaller turn or token count at the same green result
is evidence pippy helped; a green result with a bypass is not a win. A model can
behave differently between runs, so one pass is a sample, not a guarantee.
