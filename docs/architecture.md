# Architecture

Back to the [front door](../README.md).

pippy practices the model it enforces:

- `src/core/` - pure, deterministic: state machine, invariants, canonical hashing, spec and lock rules, layer and context inference, the source lexer, every sensor, and the seeded simulator with its in-memory shell. No filesystem, network, clock, randomness or environment; even its random numbers come from a seed.
- `src/shell/` - the world: filesystem scanning, manifests, git diff, `.pippy/` persistence.
- `src/cli/` - argument parsing, exit codes, terminal output, the adapters and the MCP server. The move itself lives once, in `src/cli/advance.ts`, so the terminal, a hook and an MCP tool cannot disagree about a gate.

Dependencies point inward only: `cli -> shell -> core`.

A Gate is the composable unit for a checker: rules, the pure check and its RED
and GREEN proofs travel together in `src/core/gate.ts`, and `src/core/proofs.ts`
plants one violation for every rule the factory can report. A gate decides PASS,
FAIL or REFUSE from its findings and the evidence it actually read; empty, skipped
or capped evidence refuses rather than passing.

The read-only [studio page](studio.md) follows the same split: `src/core/studio.ts`
builds the view model with no I/O, `src/shell/studio.ts` owns the loopback server,
and `src/cli/studio.ts` gathers the facts and serves them. Its allowed moves come
from the same `advance()` decision the CLI uses, so it cannot show a move the CLI
would refuse.

## Layers

The detector chooses the depth the project needs:

- **Core/Shell** for a small service: pure decisions in Core, everything that touches the world in Shell.
- **Clean Architecture** when the project already separates domain from infrastructure, or is large enough that mixing them would hurt: Entities, Use cases, Interface adapters, Frameworks and drivers.

Either way the rule is the same: a file may import only from its own layer or an inner one.
`pippy scan` detects the model again from the files on disk, so a file added after
`pippy init` is still classified and checked. A project may instead declare its
profile in `.pippy/layers.json` (`{"profile": "core-shell"}` or
`{"profile": "clean-architecture"}`): the declaration always wins over the
recommended model, each boundary finding names the exact edge the profile
forbids (for example `Core -> Shell`), and those edges stop a change. With no
declaration the recommended profile only advises, unless `.pippy/review.json`
names `boundary/import` or `--strict` is passed.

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

`npm run check` type-checks, builds and runs the full `node --test` suite, including the formal bounded check of the state machine, the seeded property test of the spec lock, the seeded property test checking that the dependency rule reports exactly the outward imports, the bounded check that the engine accepts exactly the moves the spec allows, the seeded property test that a seed always replays the same run, and the bounded checks that every rule proves RED and that empty, skipped or capped evidence is refused.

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

`test/formal-studio.test.ts` walks every reachable factory state and every gate
outcome to hold that the studio view lists exactly the moves `advance()` accepts,
and `test/studio-cli.test.ts` starts a real loopback server against a throwaway
project to check every route and that no request path reaches a file outside it.

pippy does not shell out to Quint, Dafny or Z3. Its invariants are checked by seeded
simulation and by walking the machine's reachable states, which needs no external
solver and no network.

## License

MIT. See [LICENSE](../LICENSE).
