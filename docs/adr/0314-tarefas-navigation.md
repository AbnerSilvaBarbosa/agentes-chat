# 0314. Tarefas navigation: cards with their numbers, tools by level, and the last place

- Status: Accepted
- Date: 2026-12-05
- Extends: ADR 0304 (companies over boards), ADR 0305 (the path and levels), ADR 0309 (waiting for a person)

## Context

The companies' list and a company's boards were drawn with the toolbar of the task list (search, type, filter, board or
list), which means nothing there. A company could only be edited from a menu hidden inside that toolbar and only while the
display was grouped by stage. The cards said one number and no more, and Tarefas always opened on the companies, however
deep the person had been the time before.

## Decision

- **The level decides the tools.** `chromeFor` (`apps/web/src/pages/issues-level.ts`) has `tools`: the search, the filters
  and the display choice are drawn only at the levels that list tasks (a board, all the tasks, the member's own page).
- **A company is changed from its own page and card.** The page's header has a "…" beside "Novo board" with edit, archive
  and delete (`SpaceMenu`), and each company's card in the list has the same "…", always in view (a hover-only menu cannot
  be found or opened on touch). It shows to who may create tasks, as the board's does.
- **Cards say what is going on.** A company's and a board's card (`EntityCard`) has the mark and name on one line and the
  numbers under it: open tasks, with an agent, waiting for a person and late, each left out at zero ("Nada em aberto" when
  none), and for a company how many boards it has. The numbers come with the boards' list
  (`listIssueProjects`: `agents`, `waiting`, `late` on a board, summed on a company with its `boards`), in one grouped read
  that follows who sees each task and reuses the column and timezone rules of ADR 0309.
- **The last place is the browser's.** `packages/client/src/lib/last-place.ts` keeps `{ space | project | all, tab }` in
  `localStorage` under `tasks.place.<org>.<user>`, guarded for a blocked store. Opening Tarefas with no place in the address
  goes to the kept place once, with `replace`; an address with a place, an open task or a filter is left alone. Every later
  change of place is kept, and going up to the companies keeps nothing. A company or board that is gone, archived or no
  longer seen opens the companies and is forgotten. It is a convenience, so it is not on the server, not shared between
  devices and not on the phone.

## Consequences

- `listIssueProjects` does one more grouped read, read by menus and pickers that use only `open`; the new fields are
  additive.
- Someone who wants the companies while the last place is a board uses the path's "Tarefas" (or the sidebar while already
  in Tarefas): the page does not restore again once it is open.
- A person on two computers has a place on each.
