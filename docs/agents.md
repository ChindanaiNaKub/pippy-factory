# Agents and hooks

Back to the [front door](../README.md).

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
pippy mcp               # speak MCP on stdio: six tools, four prompts, two resources
pippy explain <rule-id>   # why one rule matters, for a person reading agent code
pippy hook <agent>      # what a lifecycle hook calls; exit 2 only when a stopping rule or a failed proof blocks
pippy hook claude SessionStart  # the four-chunk card as hook JSON, no gate
pippy hook claude PreToolUse    # a Bash command checked for a hook bypass before it runs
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
| Claude Code | `.mcp.json`, `.claude/settings.json` PreToolUse (Bash), PostToolUse and Stop hooks, a one-line `CLAUDE.md` importing `AGENTS.md` when there is none, and a plugin under `.claude/skills/pippy-factory/` with a `pippy` skill, a SessionStart glance hook and its own MCP server |
| Codex CLI | `.codex/config.toml` `[mcp_servers.pippy]`, `.codex/hooks.json` with PreToolUse (Bash), PostToolUse and Stop hooks, `.agents/skills/pippy/SKILL.md` |
| OpenCode | `opencode.json` `mcp.servers.pippy`, `.opencode/plugins/pippy-factory.ts`, `.opencode/commands/pippy.md` |
| Cursor | `.cursor/mcp.json`, `.cursor/rules/pippy.mdc`, `.cursor/commands/pippy.md` |
| Gemini CLI | `.gemini/settings.json` with `mcpServers.pippy` and `AGENTS.md` in its context file list |
| GitHub Copilot | the same `.mcp.json` server (the CLI reads workspace `.mcp.json`) and `.github/copilot-instructions.md` when no instructions file exists |
| Anything else | `AGENTS.md` rules; `.git/hooks/pre-commit` and `pre-push` when the project is a git repository |

Every agent reads one contract in `AGENTS.md`: read `pippy glance`, edit, run `pippy scan --agent` and weigh each line with its why and ask, run `pippy prove`, ask a person to answer the intent check before Ship, then pass the step. Exit `0` means ready (advice included), and `2` means a stopping finding, refused evidence or a broken spec lock. The Cursor rule, the Codex skill, the OpenCode and Cursor commands and the Claude skill are generated from that same text and name the six tools the server really serves, so they cannot drift. Claude Code reads `AGENTS.md` only when a project has no `CLAUDE.md`, so a fresh project gets a one-line `CLAUDE.md` that imports it; a `CLAUDE.md` you already wrote is left alone.

The Claude Code plugin lives under `.claude/skills/pippy-factory/`, which Claude Code loads from a repository without a marketplace or an install step. Its `SessionStart` hook returns the four-chunk card as `hookSpecificOutput.additionalContext`, so the model reads the factory state before its first turn. The hook is a context injection, not a gate; the PostToolUse and Stop hooks in `.claude/settings.json` still enforce the edit and proof gates. A standalone copy of the plugin is in `plugins/claude-code/` for `claude --plugin-dir`. Every native file is written only when absent, and removal deletes only the bytes pippy wrote.

Every file is merged, never replaced: an MCP server or hook you already had stays
exactly where it was, a TOML section is only appended when it is missing, and a
git hook that already existed is renamed to `<name>.pippy-local` and still runs
first. When `<name>.pippy-local` is already taken, the pair is left alone and the
line says so, because writing the shim would delete one of them. Hooks land in the
folder git names, so a linked worktree still runs them. Running the adapters twice
writes nothing the second time.

## Agents get four lines, not a wall

`pippy scan --agent` prints at most four terse repair lines, worst first, and
prints nothing at all when the change is clean:

```
src/core/order.ts:1 boundary/import · move the import outward or depend on an interface you own
```

A hook can run it on every edit and hand the lines straight back to the agent.
Every rule states both its severity and its one-line repair in
`src/core/findings.ts`. `pippy explain <rule-id>` (and the MCP
`/explain_rule` prompt, which takes the same rule id) prints that rule's bad
example, why it hurts, what it costs later, its good example and the question
only a person can answer, from the same table, so a reader can judge the code
instead of trusting it blindly.

## Hooks

A hook is a command whose exit code is the whole conversation:

```
pippy hook claude      # PostToolUse: scan the change, exit 2 only when a stopping rule blocks
pippy hook claude      # Stop: run the proof and the whole-project scan
pippy hook claude SessionStart  # print the card as JSON context, never block
pippy hook claude PreToolUse  # Bash only: name a hook bypass spelling, exit 2 only when hook/bypass is named to stop
```

At most four repair lines reach stderr, and the repair-line hooks write nothing
to stdout; the SessionStart card and the pre-tool advice below answer as JSON
context instead, so the agent
reads a fix and not a report. A hook on a project that was never briefed, on a
payload that is not JSON, or on a pippy bug exits `0` with one line, because a
hook must never be the reason someone cannot work.

One hook runs before a command instead of after an edit. Claude Code and Codex
wire a `PreToolUse` group with matcher `Bash`, and `pippy hook <agent> PreToolUse`
reads `tool_input.command` and names one plain spelling that skips a git hook:
`--no-verify`, `git commit -n`, `LEFTHOOK=0` or `core.hooksPath` (the rule
`hook/bypass`). By default that is one advice line delivered as JSON context
and the command runs; it exits
`2` only when `.pippy/review.json` names `hook/bypass` to stop, which both
harnesses read as a refusal with the line as the reason. The advice travels as
exit-0 JSON context on stdout (`hookSpecificOutput.additionalContext`, with a
`systemMessage` for the person), because neither harness shows stderr from a
hook that exits `0`. Reading or removing a value is not a bypass:
`git config --get core.hooksPath` and `--unset` name nothing, and neither does a
commit message that mentions a flag. Only Claude Code and
Codex can refuse a call this way, so `pippy doctor` carries a `bypass guard`
check for them and a warning for every other agent. Quoting tricks that hide a
spelling inside a string are not caught, and the git `pre-commit` and `pre-push`
shims stay exactly as they were.
