# 0307. Reuse a verified read on scheduled widget updates

- Status: Proposed
- Date: 2026-12-14
- Amends ADR 0135 (widgets) and builds on ADR 0053 (routines) and ADR 0074 (the small model).

## Context

A widget may ask its agent for a single number every half hour. Giving the agent its instructions, tools and
previous results again can cost several model turns per reading. With a computer brain it can also wake a
sleeping machine. Many of these updates repeat the same read and put one field in the same place.

## Decision

1. On a normal refresh the agent can identify a repeatable read for a simple numeric widget. The server binds
   it to a successful tool call in that very run and checks that extracting the field reproduces the displayed
   value. Store a bounded, private description of the read and the field. Keep credentials in their existing
   stores. No generated code, browser interactions, arbitrary tool chains or writes in a recipe.
2. Only a scheduled refresh may use it. Keep the routine, its checks, the agent run and its ledger. Try the
   read before starting the agent's model or computer. Go through the Tool Gateway each time with the current
   authority and the same tool and connection. A database query still runs under its database policy, a public
   page through the web reader, and an MCP read under its current grant. A source reached through a computer
   may still need that computer. A person asking for a refresh or a change always gets the agent.
3. Accept only an unambiguous reading with the expected shape. A missing field, a changed page or a failed
   read is never a measurement of zero. Hand uncertain work back to the agent. Keep the last good value on
   failure. Save through the same widget update and notification path as an ordinary refresh.
4. Keep a bounded numeric series separate from the short history shown to people. Evaluate explicit numeric
   rules directly. For a contextual decision, give the existing judge the condition and a small set of facts.
   Its answers are fixed choices. It cannot invent a number, call a tool or approve an action. Uncertainty
   gives the work back to the agent. Recheck periodically with the agent even when the read keeps working.
5. The boundary is the widget routine. A scheduled report may depend on new evidence, and a routine that
   takes an action still needs its instructions, the run policy and any approvals. Neither inherits a replay
   right from having used the same read before. Simple reminders already have their own delivery path.

## Consequences

A successful routine read can avoid a model turn and a computer wake. A check that needs the judge can still
spend tokens. General analysis and source repair still use the full agent. A number alone cannot reveal every
change in meaning on a page, so the agent should only propose stable fields. A periodic review and a manual
refresh provide opportunities to replace or drop the recipe. Existing widgets can learn on their next full
refresh. No extra scheduler or required service is introduced.
