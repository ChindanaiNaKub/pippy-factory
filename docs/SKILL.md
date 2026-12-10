---
name: pippy
description: Use pippy-factory as a sensor that advises while a change passes the Brief, Build, Clean, Prove and Ship checkpoints on the local machine.
---

# pippy skill

You are working in a project that uses pippy-factory. Keep using the tools you
already have, and keep prompting your agent as you normally would. pippy sits
underneath as one sensor: it does not replace your agent, drive it, or call a
service. It reads each change, names the slop and the shapes that become bugs
or debt later, and explains why — then a person decides. Everything runs on
the local machine.

## The loop

1. Read the card with `pippy glance`. It holds four chunks: state, intent,
   hotspots and the one next command.
2. Make the change the task asks for.
3. Run `pippy scan --agent`. Read what each line prints — the shape, its why,
   what it becomes later, and the question only a person can answer. Fix the
   lines that are right for this change and weigh the rest; a finding advises
   by default and does not refuse the step. Only a rule named in
   `.pippy/review.json` stops a change (by default only `integrity/secret`),
   plus `boundary/import` when a layer profile is declared in
   `.pippy/layers.json`,
   and `--strict` on scan, glance, watch, step, prove or hook restores the old
   answer where every historically blocking rule stops (other commands,
   including studio, take no `--strict`). Exit 0 is ready, advice included; exit 2
   means a stopping finding, refused evidence or a tampered spec lock.
   To go deeper on any line, run `pippy explain <rule-id>` for its bad and good
   example and the question to ask.
4. For advice you judge acceptable as it stands, record one person's word with
   `pippy review --accept|--fixed|--ask <n> --reason "<why>"`. The reason lands
   in the committed ledger `.pippy/review.jsonl` and quiets that exact finding
   until a later decision supersedes it, so the same question is not re-asked.
5. Run `pippy prove`. A blocked proof prints the seed and the replay command.
6. Ask a person to answer the intent check with `pippy intent --yes` or
   `--no` before Ship. Never answer it yourself.
7. Pass the current checkpoint with `pippy step pass` when no stopping finding
   stands and the proof passes. Advisory findings may remain — they are
   advice recorded for a person to weigh, not a checkpoint you must silence.

A state moves only forward, one checkpoint at a time, through Brief, Build, Clean,
Prove and Ship. `pippy step fail` blocks the current checkpoint, `retry` unblocks it
and `restart` begins again. An agent cannot skip a checkpoint, but advisory
findings never refuse one.

## Reading a finding

A finding names a rule, a file and a line, and `src/core/findings.ts` owns its
one-line repair, its why, what it becomes later, and the question only a
person can answer. Weigh that question before you fix: move an import outward,
pass the clock in from the shell, narrow a type instead of casting it, or give
a test an assertion that can fail — when the shape is right for this change.
The card says `needs a look` while advice remains; it says `blocked` only when
a stopping rule stands or a step was explicitly failed.

If the trace is lost, `pippy prove` says so and the step stays put. `pippy step
restart` is the way out; it begins a new history rather than trusting a
hand-edited state.

## Helpers

- `pippy review` lists findings still waiting on a person's decision; its
  `--accept|--fixed|--ask` writes the decision and reason to the ledger.
- `pippy explain <rule-id>` prints one rule's why, later cost, horizon, ask and
  bad and good examples.
- `pippy watch --once` prints the same card as one line.
- `pippy studio` opens a read-only local page with the machine, the change, the
  proof and the trace. It never moves a step or records the intent answer.
- `pippy doctor --json` says what each agent has wired and what to fix.
- `pippy adapters` wires the agents installed here, merging never replacing.
- `pippy mcp` speaks the Model Context Protocol on stdio for an agent that
  prefers tools to a terminal.

## Claude Code

`pippy init` writes `.mcp.json`, hooks in `.claude/settings.json`, a one-line
`CLAUDE.md` importing `AGENTS.md` when none exists, and a plugin under
`.claude/skills/pippy-factory/`. Its SessionStart hook adds the card as context.

## Codex CLI

`pippy init` writes `[mcp_servers.pippy]` in `.codex/config.toml`, `.codex/hooks.json`
and `.agents/skills/pippy/SKILL.md`. Mark the project trusted if the server is
missing.

## OpenCode

`pippy init` writes `mcp.servers.pippy` in `opencode.json`, a plugin and a
`/pippy` command.

## Cursor

`pippy init` writes `.cursor/mcp.json`, `.cursor/rules/pippy.mdc` and a
`/pippy` command.

## Gemini CLI

`pippy init` writes `mcpServers.pippy` in `.gemini/settings.json` and lists
`AGENTS.md` in the context file list.

## GitHub Copilot

`pippy init` writes the workspace `.mcp.json` server and
`.github/copilot-instructions.md` when no instructions file exists.

## Anything else

`pippy init` writes `AGENTS.md` and, in a git repository, `pre-commit` and
`pre-push` hooks. Read `pippy glance` before editing and follow its Next chunk.

## Start here

Set up pippy-factory in this project, new or existing:

1. If `pippy` is not on PATH, install it with the curl installer (Node >= 22 required):

   ```bash
   curl -fsSL https://raw.githubusercontent.com/ChindanaiNaKub/pippy-factory/main/install.sh | sh
   ```

   `npx pippy-factory init` also works where npm has the package.
2. Run `pippy init` in the project root. On an existing project, check
   `git status` first and report the files init wires.
3. Run `pippy glance`, show the person the card, then follow the loop above.

## Docs index

See [llms.txt](llms.txt) for one row per doc page: its question, byte cost and cheapest call.
