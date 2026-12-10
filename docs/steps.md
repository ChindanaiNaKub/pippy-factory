# The five steps

Back to the [front door](../README.md).

| Step | What it does |
| --- | --- |
| **Brief** | Reads the repository, infers languages, commands and layers, then locks what must stay true. |
| **Build** | Guards each edit against the dependency rule, core purity and compiler escapes. |
| **Clean** | Removes slop: duplicated helpers, hollow tests, dead exports, needless complexity. |
| **Prove** | Simulates seeded runs over the machine and checks every move against the locked spec. |
| **Ship** | Confirms an untampered spec and a readable intent check before the change leaves. |

A state can only move forward through these steps, one at a time, and only by the
transitions in the spec. An agent cannot skip a gate.

There are four moves and eleven reachable states: `pass` from an active step,
`fail` from an active step, `retry` from a blocked step, and `restart` from any
step. Only one step is active at a time, and the current step is the first one
that has not passed. The [studio page](studio.md) draws that machine and lights
only the moves the factory would accept.

## The 2-second glance

`pippy glance` prints exactly four chunks, so the whole factory fits in one look:

```
pippy · blocked · ●─◉─○─○─○ · Build · 2 stopping · 1 advisory · 12 files
Intent ? Core stays pure, and the Shell keeps every side effect. Is that still true of this change? · pippy intent --yes
Hotspots 1 src/core/order.ts:1 boundary/import · 2 src/core/messy.ts:40 cognition/nesting · +3 more
Next src/core/order.ts:1 boundary/import · move the import outward or depend on an interface you own · 6 invariants · 4 transitions · spec 826b01332bb0
```

The chunks always mean the same thing:

1. **State** - the traffic light, the five-step bar, the current step, the counts and the files read.
2. **Intent** - the one plain-English sentence this project must keep true, the question to confirm it, or the answer already recorded.
3. **Hotspots** - the top three places to look, ranked so a broken boundary or invariant comes first.
4. **Next** - the one command that moves the change forward, with the locked invariant count and spec digest.

Scripts and agents can pass `--json`; it carries the same four chunks plus every
ranked hotspot.

`pippy watch` is the same information as one line, repainted in place while an
agent edits. It reads the whole project like the card, and `--diff` follows the
change instead:

```
pippy watch · ◉ Build · 2 stopping · 1 advisory · 12 files · 14:03:22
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
refuses to finish while the answer is missing, stale or no. This is the one gate
a machine cannot close: the studio page is read-only and never records it.

## Moving a step

```
pippy step [status]      show the factory state
pippy step pass|fail|retry|restart
```

Exit codes: `0` ready, `1` error, `2` blocked or spec tampered. The same gates
apply to the terminal, a hook, an MCP tool and the studio page's view of what is
allowed; none of them can move a step the others would refuse.

## What `init` writes

`.pippy/spec.json` holds the project context, the detected layer model, the state invariants and the allowed transitions. `.pippy/spec.lock.json` holds its SHA-256. Any edit to the spec breaks the lock and blocks progression with exit code `2` until a person reviews it and runs `pippy spec lock`.

`pippy spec lock` refuses a spec that weakens the factory: steps, transitions and invariants must still match the engine, so re-locking cannot remove a gate.

```
pippy spec show          print the locked spec
pippy spec verify        check the spec against its lock
pippy spec lock          re-lock after a reviewed change
```
