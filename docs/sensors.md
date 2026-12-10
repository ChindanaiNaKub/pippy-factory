# Sensors

Back to the [front door](../README.md).

One sensor, 33 rules. `pippy scan` reads the code the way a compiler would,
without needing one: it lexes every TypeScript, JavaScript and Python file, so a
rule matches code and never a comment or a string that only looks like code.
You keep prompting your agent as usual; pippy watches underneath and reports.

Every finding carries more than a repair line. Each rule states why the shape
costs, what it becomes later, when that cost lands (breaks now, costs a debug
session, slows every read, or costs the next change), the question only a person
who knows the intent can answer, and a bad and a good example. `pippy explain
<rule-id>` prints all of it for one rule. The point is first-principles
judgment: fix the finding when the reason is right for this change, or record
why it stands — the advice is the offer, the decision is yours.

## Stops by default (exit `2`)

Exactly one rule stops a change unless the project names more:

| Rule | What it catches |
| --- | --- |
| `integrity/secret` | a credential written into source |

A project extends the list in `.pippy/review.json` (`{ "stops": ["..."] }`, rule
ids only). Declaring a layer profile in `.pippy/layers.json` also stops
`boundary/import`, because a project that declares its layers has already
answered that question. `--strict` on scan, glance, watch, step, prove or hook
restores the older answer, where the 22 rules that once blocked all stop again.

## Advises (exit `0`, a finding to weigh)

The other 32 rules advise. A historically blocking severity now only decides
whether the card says `needs a look`; it does not refuse the step. Warn-tier
rules were always advisory style and size.

| Family | Rules | What they catch |
| --- | --- | --- |
| Boundaries and purity | `boundary/import`, `purity/clock`, `purity/random`, `purity/io`, `purity/db` | an inner layer importing an outer one; Core reading the clock, unseeded randomness, the network, the environment, the filesystem or a database |
| Compiler escapes | `escape/as-any`, `escape/ts-ignore`, `escape/type-ignore`, `escape/non-exhaustive-switch` | a silenced type error; a switch with no default and no never check |
| Integrity | `integrity/phantom-import`, `integrity/swallowed-error`, `integrity/stub` | an import of a file that is not there, an empty catch, an unimplemented path |
| Tests and proof | `test/hollow`, `test/focused`, `test/deleted`, `test/weakened`, `spec/tampered`, `proof/transition`, `proof/trace`, `proof/invariant`, `proof/recovery`, `proof/engine` | a test that asserts nothing, a focused or skipped test, a deleted or weakened test, a tampered spec, a proof that disagrees with the machine |
| Reading cost | `cognition/nesting`, `cognition/compound-condition`, `cognition/deep-inheritance`, `structure/shallow-wrapper` | four or more nested conditions, a condition joining four or more tests, a class three levels deep, a function that only forwards its arguments |
| Later debt | `debt/function-length`, `debt/file-length`, `debt/repeated-block`, `debt/magic-number`, `debt/hub-module`, `debt/untested-module` | a function over 40 lines and a file over 300 lines, a six-line block repeated, a bare number with no name, a module more than five files import, a changed module with no test beside it (in `--diff` scans) |

Severity, the fix and the voice live in one place, `src/core/findings.ts`, so
the answer to "does this stop an agent?" comes from the stopping policy, never
from a rule's old severity alone. Architecture works the same way: pippy
recommends a layer profile from what it detects, and enforces its forbidden
edges only when the project declares one.

**Refuses (exit `2`)**

A scan that read no source files, skipped a file it could not read or stopped at
the 20,000-file cap prints `refuse` and names the missing evidence. The same
answer reaches `pippy glance`, `pippy watch`, the hooks and the MCP scan tool, so
a silent skip is never shown as a clean change. An empty repository is not a
pass: it has nothing to check. Refusal means pippy could not judge — it is not
advice, and no decision in the ledger overrides it.

`pippy scan --diff` reports only the lines the working change added, so a repository
with old violations does not bury the one an agent just wrote. New untracked files
count as changed from line one. `--staged` scans what is about to be committed and
`--base <ref>` scans what a branch adds.

A checker wraps up as one Gate: its rules from the one rule table, a pure check
that returns findings and the evidence it read, one planted RED proof per rule and
a GREEN proof on clean input. `createGate` in `src/core/gate.ts` holds those four
things and returns the same `run` and `prove` an outside-tool adapter gets; the
built-in source, tamper and prover gates live in `src/core/proofs.ts`.

```
pippy scan [--diff]      every sensor on the whole project, or on what changed
  --agent                  at most four terse lines per finding: fix, why, later cost, ask
  --staged                 only what is staged for commit
  --base <ref>             only what this branch adds over a ref
  --json                   every finding, for an agent
pippy explain <rule-id>  why one rule matters, with a bad and a good example
pippy review             findings waiting on a person's decision
```

The scan prints at most four lines: the verdict with its counts, then the findings a
person has to see, then where the rest are. `--agent` prints one line per finding
carrying its reason, later cost, horizon and question; `--json` holds them all.
