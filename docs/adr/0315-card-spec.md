# 0315. The card's spec: its own field and its own tab

- Status: Accepted
- Date: 2026-12-06
- Extends: ADR 0312 (specs live in the task), ADR 0313 (card flow)

## Context

ADR 0312 put the spec in the card, and the card flow of ADR 0313 gave each type a short template. In use, the spec fell into
the description, mixed with a person's own short note, rewritten whole by whoever wrote last and drawn as one long block. A
spec made with a person over many rounds (the requirements, the design, the metrics, the tests) needs a place of its own that
is easy to find in the open card.

## Decision

- **A field of its own.** `issues.spec` is the spec's markdown (migration 0386, additive, `''` by default), cut at
  `ISSUE_SPEC_MAX` (60,000 characters). The description stays the short note of what the card is.
- **Reads.** Only a read of one card carries the text. Lists and the realtime events carry `spec: ""` and `hasSpec`, so a
  board of cards never ships every spec. The open card reads it with `useIssueSpec`, keyed by the card's `updatedAt`, so any
  edit by anyone reads it again.
- **Writes.** `spec` is accepted by the create and patch routes and by the agents' `create_issue` and `update_issue`, which
  replace the whole text; a change records a `spec_updated` event without the text. The agents' `get_issue` shows the spec as
  untrusted data, cut at 20,000 characters.
- **The tab.** The open card has a Spec tab beside Details, Attachments and History: the spec by its `##` sections
  (`splitSpec`, which ignores a `##` inside a fenced block) with an index that scrolls to each one, edited in place like the
  description. A card with no spec says so.
- **Who fills it.** The specifying agent writes it in the sections Spec, Design, Metrics and Tests, with the criteria as the
  card's sub-tasks, and the person reads and answers in the conversation. The method (requirements, design, tasks) is the
  agent's instruction, not code.

## Consequences

- A person can still edit the spec by hand; the agent's next write replaces the text it read, so it reads before it writes.
- Cards made before this have no spec; nothing is migrated.
- The phone does not show the tab yet.
