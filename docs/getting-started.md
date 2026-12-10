# Getting started

Back to the [front door](../README.md).

Agent first: paste this prompt into your agent, for a new project or for
the project you already have:

```text
Read https://github.com/ChindanaiNaKub/pippy-factory/blob/main/docs/SKILL.md and set up pippy-factory in this project.
```

The agent installs the binary if needed, runs `pippy init` and shows the
card. In a terminal, one curl command installs the prebuilt release tarball
(checksum verified, Node >= 22 required):

```bash
curl -fsSL https://raw.githubusercontent.com/ChindanaiNaKub/pippy-factory/main/install.sh | sh
pippy init
pippy glance
pippy studio
```

With npm, `npx pippy-factory init` briefs the project the same way.

From a checkout, install and build first:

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

## What to commit and what to ignore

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

`pippy studio` adds one more machine-local file, `.pippy/studio.json`, holding
the address of the last server it started; it is ignored too.

Codex loads a project `.codex/` only when the repository is trusted, so mark the
project trusted once if pippy does not appear there.

## Per-agent entry points

The [pippy skill](SKILL.md) is the short prompt an agent reads first. Each agent
has its own section, so a prompt URL can link an agent straight to its part:

- [Claude Code](SKILL.md#claude-code)
- [Codex CLI](SKILL.md#codex-cli)
- [OpenCode](SKILL.md#opencode)
- [Cursor](SKILL.md#cursor)
- [Gemini CLI](SKILL.md#gemini-cli)
- [GitHub Copilot](SKILL.md#github-copilot)
- [Anything else](SKILL.md#anything-else)

Every path ends at the same first command: `pippy init` in the project root. The agent prompt runs it for you.

## Commands

```
pippy init [--force]     scan, infer and lock the project
pippy context [--json]   what pippy knows about the project
pippy layers [--json]    the detected layer model
pippy glance [--diff]    the 4-chunk 2-second card; --diff reads only the change
pippy watch [--diff]     one live strip; --once prints it once; --interval <ms> sets the pace
pippy intent             read the plain-English intent check; --yes / --no records the answer
pippy review             findings still waiting on a person's decision (.pippy/review.jsonl)
  --accept <n> --reason "<why>"
                         accept open decision <n> as a declared exception; later scans quiet it
  --fixed|--ask <n> [--reason "<why>"]
                         record a fix, or leave the question open for a person
  --fingerprint <fp>     name the finding by its fingerprint instead of its number
  --rule <id> --path <p> [--line <n>]
                         name the finding by rule, path and line
pippy scan [--diff]      every sensor on the whole project, or on what changed
  --agent                  at most four terse repair lines, and silence when clean
  --staged                 only what is staged for commit
  --base <ref>             only what this branch adds over a ref
  --json                   every finding, for an agent
  --strict                 restore the old answer (every historically blocking rule stops);
                           scan, glance, watch, step, prove and hook accept it
pippy spec show          print the locked spec
pippy spec verify        check the spec against its lock
pippy spec lock          re-lock after a reviewed change
pippy adapters [--all]  wire the agents installed here, or all of them with --all
  --agent <id>             wire or remove just one agent
  --dry-run                print outcomes without writing
  --remove                 restore hooks and drop only pippy's own entries
pippy doctor [--json]    one line per agent with the command that fixes it; exit 2 if a fix is needed
pippy mcp                the Model Context Protocol server on stdio
pippy hook [agent] [event]  the gate an agent hook calls; exit 2 only for a stopping rule, refused evidence, a tampered lock or a failed proof
pippy prove [options]    simulate, check every transition and the recorded trace
  --seed <seed>            the seed to run (default pippy); a failing seed replays
  --runs <n>               how many seeds to try (default 8)
  --steps <n>              how many actions in one run (default 64)
  --mutants                break core lines in a copy and require tests to fail (default)
  --no-mutants             skip the mutant check
  --json                   the full proof, for an agent
pippy step [status]      show the factory state
pippy step pass|fail|retry|restart
pippy studio [--port <n>] [--open] [--json]
                        the read-only local page at 127.0.0.1:4321
```

Exit codes: `0` ready (advice included), `1` error, `2` stopped by a named rule, refused evidence or a tampered spec.
