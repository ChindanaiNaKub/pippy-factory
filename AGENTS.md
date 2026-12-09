<!-- pippy-factory: begin -->
## pippy-factory

This project runs the pippy factory: Brief, Build, Clean, Prove, Ship. One `advance()` gate decides every move, from the terminal, a hook or MCP.

For every change:
1. Read `node .pippy/agent/pippy.mjs glance` for the state, intent, hotspots and next command.
2. Edit, run `node .pippy/agent/pippy.mjs scan --agent`, fix the first repair line and repeat until it prints nothing.
3. Run `node .pippy/agent/pippy.mjs prove` and read the verdict; a failing seed replays the run.
4. At Ship, ask a person to answer the intent check with `node .pippy/agent/pippy.mjs intent --yes` or `node .pippy/agent/pippy.mjs intent --no`. Never answer it for them.
5. Pass the step with `node .pippy/agent/pippy.mjs step pass` only when the scan is silent and the proof passes.

Stop when the scan is silent, the proof passes and the next command needs a person. Do not edit `.pippy/spec.json` or `.pippy/state.json` to get past a gate; a spec edit breaks its lock until a person reviews it.

Exit `0` means pass, `2` means blocked or a broken spec lock, `1` means an error. Silence from a hook means the edit passed; repair lines or exit `2` mean fix the first line and repeat.

With MCP tools, use `scan_diff`, `check_invariants` and `pippy_check` for the card and its one next command, `factory_status` and `factory_context` to read, and `factory_advance` to move a step. The `fix_change`, `explain_block` and `ship_check` prompts follow this loop.
<!-- pippy-factory: end -->

## This repository: GitHub Pages

- The site is `docs/index.html`, served at https://chindanainakub.github.io/pippy-factory/ .
- A change to `src/`, `README.md` or `package.json` updates `docs/index.html` in the same commit, so the page stays true to the code.
- A change with no site update states why in the commit trailer: `Site-Skip: <reason>`. CI refuses the change without a `docs/` touch or that trailer.
- `test/site.test.ts` fails when the steps, counts or dependencies on the page drift from `.pippy/spec.json` and `package.json`. Run `npm run check` before Ship.
