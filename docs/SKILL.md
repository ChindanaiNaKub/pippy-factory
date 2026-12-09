---
name: pippy
description: Use pippy-factory to push a change through the Brief, Build, Clean, Prove and Ship gates on the local machine.
---

# pippy skill

You are working in a project that uses pippy-factory. Keep using the tools you
already have. pippy sits underneath them as sensors and gates; it does not
replace your agent or call a service. Everything runs on the local machine.

## The loop

1. Read the card with `pippy glance`. It holds four chunks: state, intent,
   hotspots and the one next command.
2. Make the change the task asks for.
3. Run `pippy scan --agent`. Fix the lines it prints, then run it again until it
   prints nothing. Silence means the edit passed. Exit 2 means blocked.
4. Run `pippy prove`. A blocked proof prints the seed and the replay command.
5. Ask a person to answer the intent check with `pippy intent --yes` or
   `--no` before Ship. Never answer it yourself.
6. Pass the current step with `pippy step pass`. Exit 0 is ready, 1 is an error
   and 2 is blocked or a tampered spec.

A state moves only forward, one step at a time, through Brief, Build, Clean,
Prove and Ship. `pippy step fail` blocks the current step, `retry` unblocks it
and `restart` begins again. An agent cannot skip a gate.

## Reading a block

A finding names a rule, a file and a line. `src/core/findings.ts` owns the
one-line repair for every rule. Fix the cause rather than the message: move an
import outward, pass the clock in from the shell, narrow a type instead of
casting it, or give a test an assertion that can fail.

If the trace is lost, `pippy prove` says so and the step stays put. `pippy step
restart` is the way out; it begins a new history rather than trusting a
hand-edited state.

## Helpers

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
