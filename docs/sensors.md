# Sensors

Back to the [front door](../README.md).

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

**Refuses (exit `2`)**

A scan that read no source files, skipped a file it could not read or stopped at
the 20,000-file cap prints `refuse` and names the missing evidence. The same
answer reaches `pippy glance`, `pippy watch`, the hooks and the MCP scan tool, so
a silent skip is never shown as a clean change. An empty repository is not a
pass: it has nothing to check.

**Warns and never blocks (exit `0`)**

| Rule | What it catches |
| --- | --- |
| `cognition/nesting` | four or more nested conditions or loops |
| `cognition/compound-condition` | a condition joining four or more tests |
| `cognition/deep-inheritance`, `structure/shallow-wrapper` | a class three levels deep, a function that only forwards its arguments |
| `escape/non-exhaustive-switch` | a switch with no default and no never check |
| `debt/function-length`, `debt/file-length` | a function over 40 lines, a file over 300 lines |
| `debt/repeated-block`, `debt/magic-number` | a six-line block repeated, a bare number with no name |
| `debt/hub-module`, `debt/untested-module` | a module more than five files import, a changed module with no test beside it (in `--diff` scans) |

Severity lives in one place, `src/core/findings.ts`, so the answer to "does this stop
an agent?" never differs between a rule and its report.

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
  --agent                  at most four terse repair lines, and silence when clean
  --staged                 only what is staged for commit
  --base <ref>             only what this branch adds over a ref
  --json                   every finding, for an agent
```

The scan prints at most four lines: the verdict with its counts, then the findings a
person has to see, then where the rest are. `--agent` prints one repair line per
finding for a machine; `--json` holds them all.
