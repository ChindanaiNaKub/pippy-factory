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

**Warns and never blocks (exit `0`)**

| Rule | What it catches |
| --- | --- |
| `cognition/nesting` | four or more nested conditions or loops |
| `cognition/compound-condition` | a condition joining four or more tests |
| `cognition/deep-inheritance`, `structure/shallow-wrapper` | a class three levels deep, a function that only forwards its arguments |
| `escape/non-exhaustive-switch` | a switch with no default and no never check |

Severity lives in one place, `src/core/findings.ts`, so the answer to "does this stop
an agent?" never differs between a rule and its report.

`pippy scan --diff` reports only the lines the working change added, so a repository
with old violations does not bury the one an agent just wrote. New untracked files
count as changed from line one. `--staged` scans what is about to be committed and
`--base <ref>` scans what a branch adds.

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
