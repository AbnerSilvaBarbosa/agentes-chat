# 0318. No "Enviar para dev" button and no person's approval of a design

- Status: Accepted
- Date: 2026-12-09
- Extends: ADR 0313 (card flow), ADR 0317

## Context

ADR 0313 made a person's go-ahead the only way past a column that needs a design: the card's review bar ("Enviar para
dev", "Priorizar depois") recorded the approval, and an agent's move never counted. With the spec, the screen and the
alignment living in the card (ADR 0312, 0315), the PO agent decides when a card is ready, and a refusal that told her
only a person's click could move it blocked the flow.

## Decision

1. The review bar is gone from the card. A column flagged "Espera uma pessoa" still feeds the factory on Início
   (ADR 0309); it just offers no button.
2. The design gate keeps one condition: a card with a screen reaches a column that needs a design only with its design
   link (`issue.design_required`, "missing design link"). No approval by a person is asked, and a person's move no longer
   records one. `design_approved_at/by` stay in the schema; a link change still clears them, and an older approval is
   still shown with its date.
3. `releaseIssue` and `POST …/issues/{id}/release` stay in the API, unused by the web app.

## Consequences

Agents move cards between columns freely, with the link as the only gate on a column that needs a design. A workspace
that wants no gate at all clears "Precisa de design" on the column in its columns dialog. The "Sending to dev approves
this design" hint is no longer shown; its translations stay until a locale pass.
