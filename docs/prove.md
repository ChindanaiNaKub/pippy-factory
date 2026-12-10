# Prove

Back to the [front door](../README.md).

`pippy prove` is the gate that catches what a green test suite hides. It runs its
checks over the locked spec and the whole-project scan, and prints one verdict.
A sensor finding the stopping policy names blocks prove, so Ship cannot pass over a stopped violation; every other sensor finding never refuses prove, and `pippy scan` and `pippy glance` report it as advice.
Prove also runs the locked native commands (typecheck, build and test when the
spec carries them), cached by tree plus spec digest in `.pippy/native.json`, so
a repeat prove on an unchanged tree does not re-run the suite:

1. **Transitions.** It walks every state the factory can reach and every action,
   and holds the engine to the spec in both directions: no move the spec forbids,
   and no spec rule the engine never takes.
2. **Simulation.** It drives seeded random action sequences through the state
   machine and a simulated shell, cutting a write short at an unpredictable point.
   After every move it checks the six state invariants and reads the state file
   back, so a broken invariant or a half-written state is found with the seed that
   found it.
3. **The recorded trace.** Every `pippy step pass|fail|retry|restart` appends its
   move to `.pippy/trace.jsonl`. `prove` replays that file on the engine, holds
   each move to the spec, and requires the saved `.pippy/state.json` to be exactly
   the state the trace ends in. A state past the first step without a trace is
   blocked too, because nothing then records how it was reached. A hand-edited
   state that skips a gate is therefore blocked rather than silently accepted, and
   `pippy step restart` is the way out of a lost trace.

A command prove runs never inherits the git environment a hook is handed. A push
from a linked worktree exports `GIT_DIR` to its pre-push hook, so a suite whose
tests make a repository of their own would commit those fixtures into the
worktree being pushed. The locked commands and every mutant copy therefore start
from the person's environment with `GIT_DIR`, `GIT_WORK_TREE` and their
neighbours removed, while prove's own git reads keep them so they still read the
project being pushed.

The proof also plants one minimal violation for each of the 34 rule ids and runs
the checker that really owns the rule - the source scan, the diff check, the
prover or the command check - against it. Each RED proof must find exactly that rule at the planted
line; each gate also runs a GREEN proof on clean input. `pippy prove` prints
`34/34 RED · 4/4 GREEN · 0 gaps`, so a blind sensor cannot pass on a project that
happens to have no violations. Sensor findings block the proof only when the
stopping policy (`.pippy/review.json`, or `--strict`) names their rule; the
rest never refuse the proof, and `pippy scan` and `pippy glance` report them
as advice. Prove itself prints advice lines only for diff tamper findings
it does not block on.

A failing run prints the seed that replays it:

```
pippy prove · blocked · 6 invariants · 4/4 transitions · 1 seeds · 1 moves · spec sha256 826b01332bb0
  rules proven · 33/34 RED · 4/4 GREEN · 0 gaps
  ✕ red proof · source · expected only purity/clock at src/core/subject.ts:1, got nothing
  replay · pippy prove --seed 'pippy' --steps 64
```

The first run takes `--seed` exactly as given and later runs append `#1`, `#2`, so
re-running with the printed seed repeats the same failure first.

`pippy prove` also blocks a spec edited after it was locked, a re-lock that weakens
a gate, and a change that deletes a test file or removes assertions from one when
the stopping policy names `test/deleted` or `test/weakened` (by default those
advise, and prove prints them as advice lines). A spec
a project adds for the first time is not tampering: there is no earlier locked
version to weaken.

`pippy prove` goes one step further by default (`--no-mutants` skips it): it breaks one core line at a
time in a throwaway copy and re-runs the locked test command. A mutant the
suite misses "survives" and blocks the proof, because a test that stays green
with the behavior broken asserts nothing about that behavior. Mutants whose
target text is absent in a project are skipped and reported, never counted as
kills. Green tests alone do not prove correct behavior; a survived mutant is
the proof that nobody is watching it. A project names its own breaks in
`.pippy/mutants.json`, a JSON array of `{id, file, find, replace}` entries,
which run ahead of the built-in mutants for the factory's own core rules:

```
[{ "id": "tax/rounding", "file": "src/core/invoice.ts",
   "find": "+ 5_000n", "replace": "+ 0n" }]
```

A malformed `mutants.json` blocks prove instead of being ignored.

The factory itself is held to the same facts. Before every `pippy step` action the
saved state must be the state the recorded trace ends in, and passing **Prove** or
**Ship** runs the whole proof, so an edited `.pippy/state.json` cannot skip a gate.
`pippy step restart` begins a new history when a trace is lost or broken.

```
pippy prove [options]    simulate, check every transition and the recorded trace
  --seed <seed>            the seed to run (default pippy); a failing seed replays
  --runs <n>               how many seeds to try (default 8)
  --steps <n>              how many actions in one run (default 64)
  --mutants                break core lines in a copy and require tests to fail (default)
  --no-mutants             skip the mutant check
  --json                   the full proof, for an agent
```

`pippy glance` always prints four lines and `pippy watch` one, whatever the project
holds: the cap is what makes the card readable in two seconds.
