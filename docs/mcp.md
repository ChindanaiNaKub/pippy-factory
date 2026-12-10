# The MCP server

Back to the [front door](../README.md).

`pippy mcp` is a stdio server with no dependencies, so any agent that speaks MCP
can drive the factory without a configuration of its own. A client can call
`server/discover` first: it names the versions the server really speaks
(`2026-07-28` over per-request metadata, `2025-06-18` over the older handshake),
its capabilities and a three-sentence description of the loop. An unknown
version gets a `-32022` error listing the supported ones instead of a reply in a
version the server does not speak; a legacy `initialize` is always answered with
the legacy version pippy implements.

| Tool | Answers |
| --- | --- |
| `factory_status` | the same four chunks as `pippy glance` |
| `factory_context` | languages, commands, layers, the locked spec and the step |
| `scan_diff` | `clean` in one line, or at most four repair lines for the change |
| `check_invariants` | the proof verdict, with the seed that replays a failure |
| `factory_advance` | pass, fail, retry or restart, refused exactly when the terminal refuses |
| `pippy_check` | scan, proof and the card with its one next command in one call |

Every tool has a display title and annotations: the five read tools are marked
read-only, `factory_advance` is marked as changing state, and none opens the
outside world, so a client can stop asking for approval to read the card.
`factory_status`, `factory_context`, `scan_diff` and `pippy_check` also return
`structuredContent` that matches their advertised `outputSchema`; the plain text
is still there for older clients.

Four prompts — `/fix_change`, `/explain_block`, `/explain_rule` and
`/ship_check` — hand the agent the repair, block, explain and ship loops.
`/explain_rule` takes a required `rule` argument (a rule id such as
`boundary/import`) and renders that rule's bad example, why it hurts, what it
costs later, its good example and the question to ask, from the same rule
table as `pippy explain <rule-id>`, so the prompt and the terminal cannot
drift apart. It also serves `pippy://context` and
`pippy://status` as resources. A tool that cannot answer says so as an error
result; a change that needs a look is an ordinary answer, because an agent should read the
advice, not a failure.

`factory_advance` runs the same gates as `pippy step`: an untrusted trace, a
stopping scan finding, an uncleared proof and an unanswered intent check all
refuse the move and leave the saved state untouched, so an agent cannot skip a
gate by asking over MCP. Advisory findings never refuse the move.
