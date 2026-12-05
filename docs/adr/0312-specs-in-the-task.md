# 0312. Specs live in the task: the PO feature is removed

- Status: Accepted
- Date: 2026-12-05
- Supersedes: ADR 0310 (the PO chat)
- Extends: ADR 0300 (Tarefas), ADR 0145 (task conversations), ADR 0309 (the factory on Início)

## Context

ADR 0310 built a product-owner path around one designated agent: a chat per person and company with its own routes,
sidebar tile and progress panel, a `propose_card` tool whose card a person confirmed before anything existed, up to
three spec runs at once per company that wrote each spec in the wiki and linked it to the card (`attach_spec`,
`issues.spec_page_id`), a `Specs/<company>` folder, a setting that named the PO, and rules that kept that agent from
moving a card or creating one. Using it showed that it was a second way of working beside the task itself: the agent
that specifies is the same one that could comment on the card and edit it, and the extra surfaces (a chat per company,
a proposal row, a queue, a panel) had to be kept in step with the cards and with the conversation each card already has.

## Decision

The PO feature is removed. The agent that plays the PO is a normal agent: an ordinary DM (its sidebar row opens
`/dm/agent/<id>` again), no tile of its own, no `/po` routes, no chat per company, no card proposals, no spec runs
started by the system and no progress panel.

A spec is written in the task. The agent puts it in the card's description or in a comment with the tools every agent
already has (`update_issue`, `comment_issue`), in the card's own conversation (ADR 0145), where people and other agents
read it and answer. Nothing links a wiki page to a card any more.

Removed with it:

- the engine's `po-chat`, `po-chat-context`, `po-proposals`, `po-specs`, `po-spec-brief`, `po-progress` and
  `po-columns`, the routes `routes/app/po.ts`, the tools `propose_card` and `attach_spec`, the refusal of `create_issue`
  in a PO chat, the wiki tools' company-folder scope, the release-to-development guard and the rule that the PO's work
  leaves a card's status alone;
- the `specs` worker tick, the spec hook on a finished consultation, `card.proposal.updated`, the PO lines in the
  agent's context, `poRoutineChat` (a routine that reports to a DM writes in the agent's DM), `listDms` leaving PO chats
  out, and the PO's place in notifications (`poSpaceId`) and search;
- the client's overview, progress, chat and proposal queries and keys, the proposal card, the activity words, the
  sidebar tile and row, the company page's and panels' "Conversar com o PO", the Settings › Tarefas PO setting and the
  storage keys of the progress panel.

Kept: the `waits_for_person` column flag and the factory on Início (ADR 0309), several assignees (ADR 0188), Minhas
tarefas, the company Painel, card mentions in chat and board alerts.

Migration 0384 drops `po_card_proposals`, `organization_settings.po_agent_id` and `issues.spec_page_id`, and archives
the DMs that a PO chat had made (a DM key with a company part), so they do not appear beside the agent's own DM. Their
messages stay. A spec page that an old card linked stays in the wiki; only the link is gone. Old messages that carry
`meta.cardProposal` simply draw no card.

## Consequences

- One way to work on a card: the card and its conversation. Fewer tables, tools, ticks and screens to keep consistent.
- A workspace that relied on the PO chat loses its proposal step: an agent that creates a card does it with
  `create_issue`, as any agent, and the person sees it with Undo.
- Columns named Especificar or Priorizado are ordinary columns now; the system no longer creates them or moves a card
  between them.
