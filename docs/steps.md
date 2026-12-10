# The five checkpoints

Back to the [front door](../README.md).

pippy does not drive your agent. You prompt, the agent works, and pippy watches
underneath as one sensor. The five checkpoints below only order that watching:
they never refuse on advice. A checkpoint asks for proof that the change was
checked, not for silence.

| Checkpoint | What it does |
| --- | --- |
| **Brief** | Reads the repository, infers languages, commands and layers, then locks what must stay true. |
| **Build** | Watches each edit for dependency-rule, core-purity and compiler-escape shapes, and advises with the reason. |
| **Clean** | Names slop — duplicated helpers, hollow tests, dead exports, needless complexity — for a person to weigh. |
| **Prove** | Simulates seeded runs over the machine and checks every move against the locked spec. |
| **Ship** | Confirms an untampered spec and a readable intent check before the change leaves. |

A state can only move forward through these checkpoints, one at a time, and only by the
transitions in the spec. An agent cannot skip a checkpoint. Advisory findings never
refuse a pass: passing needs no stopping finding (by default only a secret in source
stops; a project names more in `.pippy/review.json`, a declared layer profile adds
`boundary/import`, and `--strict` restores the older answer), a passing proof, and
evidence pippy could actually read. When evidence is missing, pippy says it could not
check — that is a refusal to guess, not advice.

There are four moves and eleven reachable states: `pass` from the active checkpoint,
`fail` from the active checkpoint, `retry` from a blocked checkpoint, and `restart` from any
checkpoint. Only one checkpoint is active at a time, and the current checkpoint is the first one
that has not passed. The [studio page](studio.md) draws that machine and lights
only the moves the factory would accept.

## The 2-second glance

`pippy glance` prints exactly four chunks, so the whole factory fits in one look:

```
pippy · needs a look · ●─◉─○─○─○ · Build · 0 stopping · 1 advisory · 12 files
Intent ? Core stays pure, and the Shell keeps every side effect. Is that still true of this change? · pippy intent --yes
Hotspots 1 src/core/order.ts:1 boundary/import · 2 src/core/messy.ts:40 cognition/nesting · +3 more
Next src/core/order.ts:1 boundary/import · move the import outward or depend on an interface you own · 6 invariants · 4 transitions · spec 826b01332bb0
```

The chunks always mean the same thing:

1. **State** - the verdict (`clean`, `needs a look`, `blocked`, `refuse` or `done`), the five-checkpoint bar, the current checkpoint, the stopping and advisory counts and the files read.
2. **Intent** - the one plain-English sentence this project must keep true, the question to confirm it, or the answer already recorded.
3. **Hotspots** - the top three places to look, ranked so a broken boundary or invariant comes first.
4. **Next** - the one command that moves the change forward, with the locked invariant count and spec digest.

Scripts and agents can pass `--json`; it carries the same four chunks plus every
ranked hotspot.

`needs a look` is advice waiting, not a stop: fix what is right, or record a
decision with `pippy review`. `blocked` means a rule the stopping policy names
stands in the scan. `refuse` means pippy could not read enough evidence to judge.

`pippy watch` is the same information as one line, repainted in place while an
agent edits. It reads the whole project like the card, and `--diff` follows the
change instead:

```
pippy watch · ◉ Build · 0 stopping · 1 advisory · 12 files · 14:03:22
```

## Confirm the intent before Ship

Before a change leaves the factory, a person answers one question about the rule
that matters for the project's layer depth:

```bash
pippy intent         # read the question and any recorded answer
pippy intent --yes   # record that the change matches the intent
pippy intent --no    # record that it does not, which leaves Ship shut
```

The answer is bound to the spec digest, the question wording and the source tree
digest, so a re-locked spec or an edited source file asks again rather than
trusting an old yes. `pippy step pass` at **Ship**
refuses to finish while the answer is missing, stale or no. This is the one checkpoint
a machine cannot close: the studio page is read-only and never records it.

## Moving a checkpoint

```
pippy step [status]      show the factory state
pippy step pass|fail|retry|restart
```

Exit codes: `0` ready, advice included, `1` error, `2` a stopping finding, refused
evidence or a tampered spec. The same decision
applies to the terminal, a hook, an MCP tool and the studio page's view of what is
allowed; none of them can move a checkpoint the others would refuse. Advisory
findings may stand at a pass — they stay on the card as advice a person weighed,
or as findings still waiting on a decision in `pippy review`.

## Deciding a finding once

A finding a person accepts, fixes or asks about is recorded in the committed
ledger `.pippy/review.jsonl`, fingerprinted by rule, path and a short hash of the
flagged line. An accepted reason is the project's declared exception: later scans
stop repeating that exact finding, and editing the flagged line asks again rather
than trusting the old decision. The glance card, the studio page and the Ship
intent question all name the decisions still open.

## What `init` writes

`.pippy/spec.json` holds the project context, the detected layer model, the state invariants and the allowed transitions. `.pippy/spec.lock.json` holds its SHA-256. Any edit to the spec breaks the lock and blocks progression with exit code `2` until a person reviews it and runs `pippy spec lock`.

`pippy spec lock` refuses a spec that weakens the factory: checkpoints, transitions and invariants must still match the engine, so re-locking cannot remove a checkpoint.

```
pippy spec show          print the locked spec
pippy spec verify        check the spec against its lock
pippy spec lock          re-lock after a reviewed change
```
