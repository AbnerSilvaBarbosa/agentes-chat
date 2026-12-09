# 0317. The Desenvolvimento pipeline has no "Especificar" column

- Status: Accepted
- Date: 2026-12-08
- Extends: ADR 0302 (a board's own columns), ADR 0312 (specs live in the task)

## Context

The seeded "Desenvolvimento" template (ADR 0302) had Backlog, Especificar, then Ready for dev. Since the spec is written
in the card itself (ADR 0312, 0315), with the conversation, the screen and the alignment in the same place, a column
for the act of specifying only shows work that is a conversation in the card, not a stage of its own.

## Decision

1. The template's second column is **Especificado** (stage `todo`), not Especificar. A card stays in Backlog while it
   is being talked about and gets its spec; it goes to Especificado once it has the spec, the screen when there is
   one, and the alignment, all in the card.
2. Who moves it is not a person's chore: the agent that plays the PO in the workspace moves a card from Backlog to
   Especificado with `update_issue` (its `columnId`/`column`) when it judges the card ready. A person may too. The rule
   is the agent's instructions, which are data; the server enforces nothing here and moves no card by itself (ADR 0312).
3. Existing workspaces and boards are not touched: column names are data, each board has its own copy (ADR 0302), and a
   board that already has "Especificar" renames or removes it in its columns dialog. No migration.

## Consequences

New boards made from the template start with Backlog and Especificado. Tests that name the template's columns follow.
