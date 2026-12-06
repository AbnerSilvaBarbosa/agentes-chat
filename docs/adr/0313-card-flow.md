# 0313. Card flow: type, screen and design, review, and documentation

- Status: Accepted
- Date: 2026-12-05
- Extends: ADR 0300 (Tarefas), ADR 0301 (board alerts), ADR 0309 (the factory on Início), ADR 0312 (specs live in the task)

## Context

A card had no kind: a bug, a feature and an optimization looked the same, so nothing could ask for the right spec or
decide what a card needs before work starts. A card with a screen went to development with no design, a person's review
(the columns that wait for them) had no way to say "send it now" or "later", an agent could move a card to review with
its criteria still open, and nothing tied a finished card to its documentation.

## Decision

- **Type.** `issues.type` is `feature`, `bug` or `optimization`, null for older cards. `create_issue` describes the spec
  each type wants (bug: how to reproduce, expected result, criteria; feature: goal, what is out, criteria, whether it has a
  screen; optimization: goal and how to measure before and after). The template guides, it never blocks saving.
- **Screen and design.** `issues.has_screen` marks a card that needs a design, `design_url` holds the link the designer
  agent returns. A column flagged `issue_columns.needs_design` (the queue for development, copy-on-write and carried by
  status sets like `waits_for_person`) refuses a card with a screen that has no design link and approval, whoever moves it
  (`issue.design_required`).
- **Review.** `releaseIssue` (`POST …/issues/{id}/release`, `{ priority: "high" | "low" }`) is the person's decision after
  reading the card: it records the design approval (`design_approved_at`, `design_approved_by`) when the card has a
  screen and a link, sets the priority and moves the card to the queue column. It is for people only (403 for an agent) and
  no tool or patch field sets the approval, so a design is always approved by a person.
- **Criteria are the sub-tasks.** The card's acceptance criteria are what the developer checks off. An agent moving a card
  into a review-stage column with criteria open must pass `skipReason`, which is posted as a comment
  (`issue.criteria_open`). People are never held.
- **Documentation.** `issues.doc_page_id` links the wiki page that documents the card. A card in the done-stage column
  named Produção with no page is "doc pending" (`list_issues` `doc_pending`, a mark on the card). It is a reminder, never a
  gate. Which agent documents, and when, is configuration: a board alert on that column and a routine, not code.
- **Who wakes whom.** The designer and the documenter are woken by board alerts (ADR 0301) on the Design and Produção
  columns, not by new engine code.
- **Migration 0385** is additive: the `issue_type` enum, the six `issues` columns and `issue_columns.needs_design`.

## Consequences

The flow lives in the card: type and spec, design when it has a screen, the person's review, development, then the
documentation, with every gate readable on the card. Older cards stay without a type and are filtered with "Sem tipo". The
design gate only holds where a column carries the flag, so a board needs that data step (the flag on its queue column)
after the deploy. Sub-issues (`parent_issue_id`) already exist for a large plan and are unchanged.

## Addendum (2026-12-06): a person's move to the queue is the design approval

The design gate also let a person approve only through the review bar. People move cards by hand (a drag, the status
menu), so a screen card with a design link that a person moved into the column that needs a design was refused, with no
button to say yes. Now, in `updateIssue`, a person who moves a card with a screen and a design link into that column
records the approval (`design_approved_at/by`, a `design_approved` event) in the same write. An agent's move is never an
approval, a card with no link is still refused whoever moves it, and a new link still takes the approval back. The
review bar stays as the way to set the priority at the same time.
