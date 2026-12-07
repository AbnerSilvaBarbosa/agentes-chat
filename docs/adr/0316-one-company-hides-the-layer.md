# 0316. A workspace with one company hides the companies' layer

- Status: Accepted
- Date: 2026-12-07
- Extends: ADR 0300 (companies over boards over cards), ADR 0305 (levels), ADR 0314 (navigation)

## Context

Tarefas opens on the companies, then a company's boards, then a board. A workspace that works for one company only
(the others archived) opened on a page with a single card, and every board sat one click below it, with the company in
the path above each board and the header offering "Nova empresa" where only "Novo board" made sense.

## Decision

1. **The rule.** The one company is the only one not archived (`soleSpaceOf` in `apps/web/src/pages/issues-level.ts`).
   With none or several, nothing changes.
2. **The page.** With a sole company, the root address, and the company's own address (`?space=` its id, so a saved
   place or an old link reads the same), is that company's page shown as the root (`isFlatRoot`): the title is
   "Tarefas", its Quadros and Painel tabs stay (the Painel of ADR 0307 has no other door), the header offers "Novo
   board" (made in that company) and the company's "…", and the boards in no company are listed with its own
   (`SpaceBoards` `withLoose`), so none is lost from view. A board's path is Tarefas, then the board: the company is
   no step of it. A board, "all tasks", the columns' view and Minhas tarefas are as before.
3. **Nothing in the data changes.** Companies, boards and the API are untouched; no migration. A second company
   brings the layer back at once, and so does bringing an archived one back. With the layer hidden a company is made
   from the company's "…" no longer, so the way to a second company is the address `?space=` of an archived one, or
   the API; a button for it is left for when someone asks.

## Consequences

The one-company workspace opens on its boards. The tests that are about the layer make two companies
(`apps/web/test/issues-levels.test.tsx`, `tasks-place.test.tsx`); the rule and the page for one are tested beside them.

## Amendment 2026-12-07: an archived board never makes a bare name ambiguous

An agent names a board by its bare name (`projectByName`); two companies may each have a "Desenvolvimento TI", so a
bare name that matches more than one is refused. The match counted archived boards, so archiving the companies that
were set aside left their "Desenvolvimento TI" in the way of the live company's, and every card the agents made by
that name was refused as ambiguous. Archived boards now count only when no live one has the name: a bare name is the
live board, two live ones still ask which company, and a name only archived boards have still answers that it is
archived (or ambiguous, with several).
