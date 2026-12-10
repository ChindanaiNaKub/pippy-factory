# pippy studio

Back to the [front door](../README.md).

`pippy studio` serves one local page that draws what the CLI already knows. It is
read-only: the page draws the machine, the change, the proof and the trace, and the
CLI still moves the steps.

```bash
pippy studio                 # http://127.0.0.1:4321
pippy studio --port 5000     # choose another loopback port
pippy studio --open          # try to open that address in a browser
pippy studio --json          # print the address as JSON
```

It prints the address and writes it to the gitignored `.pippy/studio.json`, so a
script can find the server without parsing terminal output. Stop it with Ctrl+C.

## Serving model

The server uses `node:http` and binds to `127.0.0.1` only, so no project data
leaves the machine and no account is needed. Every route is a fixed name; no part
of a request path is ever used as a file path, and the page sends a content
security policy that allows inline styles but no scripts or outside resources.

A request is refused unless its `Host` is this server's loopback address and port.
If a browser sends an `Origin`, it must be that same loopback address, so another
site cannot read the page or post to it. There are no write routes at all: no
`POST /api/advance`, no intent endpoint, and no gate of its own.

| Route | Answer |
| --- | --- |
| `GET /` | the page, rendered fresh from the current files on every load |
| `GET /api/state` | the five-step state, the revision and the moves the factory would accept |
| `GET /api/scan` | the sensor verdict, counts and findings |
| `GET /api/proof` | the proof verdict, invariants, transitions, seeds and spec digest |
| `GET /api/trace` | the recorded moves and the last one |
| `GET /api/spec` | the locked spec and its digest |

An unknown route answers `404`; a request with a foreign `Host` or `Origin`
answers `403`.

## The page

One verdict sits at the top: clean, needs a look or blocked, the current step and its number of
five, the revision, the file count and the short spec digest. Five panels follow:

- **Machine** — the five steps with their statuses, and the actions `advance()`
  would accept from the current state with the current gates.
- **Change** — each finding by rule and file, so the page answers what to do next
  rather than only what happened.
- **Proof** — the invariant count, transition coverage, seeded run count and a
  chip for each invariant.
- **Decisions** — each finding still waiting on a person's word in
  `.pippy/review.jsonl`, with the latest decision and reason when there is one;
  deciding it is `pippy review` in the terminal, never the page.
- **Trace** — the moves in order, the last move and the replay command.

A refresh link re-renders the page from the files on disk. To move a step, use the
terminal: `pippy step pass`, `fail`, `retry` or `restart`. To answer the intent
gate before Ship, a person uses `pippy intent --yes` or `--no`; the page never
records it.

## Why the page cannot lie

The view model in `src/core/studio.ts` is a pure function of the state, the gate
results, the findings, the intent answer, the proof and the trace. It has no I/O.
Its list of allowed moves is built from the same `decideAdvance()` the CLI calls,
so the machine panel cannot offer a move the terminal would refuse. A bounded
check walks all eleven reachable states and every gate outcome to hold that true;
a real server test checks every route on a throwaway project and that a refused
move matches the CLI's refusal.
