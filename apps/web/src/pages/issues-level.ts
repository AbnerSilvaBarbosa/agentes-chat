/**
 * Which level of Tarefas a page shows, and the chrome that belongs to it (ADR 0305): the companies' root, one
 * company's boards, one board's kanban, or every task of the workspace, or the tasks assigned to the member (ADR 0306). Pure, so the rule is read in one place and
 * tested without drawing the page.
 */
export type IssuesLevel = "root" | "company" | "board" | "all" | "mine";

/** What the address says: `?project=` (a board, also "none"), `?space=` (a company), `?all=1`, `?columns=`. */
export interface IssuesAddress {
  project?: string;
  space?: string;
  all?: boolean;
  /** `?columns=` beside a company (ADR 0310 addendum): its tasks in those columns, read as the whole list of tasks. */
  columns?: boolean;
  /** The page of the member's own tasks (`/my-tasks`), which no address parameter reaches. */
  mine?: boolean;
}

export function levelOf({ project, space, all, columns, mine }: IssuesAddress): IssuesLevel {
  if (mine) return "mine";
  if (project) return "board";
  if (space) return columns ? "all" : "company";
  return all ? "all" : "root";
}

export interface IssuesChrome {
  /** What the header's main button makes: a company, a board in the company shown, or a task. */
  action: "company" | "board" | "task";
  /** The toolbar's Empresa and Board selects: only where the page shows tasks of more than one place. */
  filters: { space: boolean; board: boolean };
  /** The search, the filters and the Quadro/Lista choice (ADR 0314): only where the page lists tasks. */
  tools: boolean;
  /** `false`: "Filtro" offers no assignee choice, the page being that filter. Unset: it does. */
  assignee?: false;
}

export function chromeFor(level: IssuesLevel): IssuesChrome {
  switch (level) {
    case "root":
      return { action: "company", tools: false, filters: { space: false, board: false } };
    case "company":
      return { action: "board", tools: false, filters: { space: false, board: false } };
    case "board":
      return { action: "task", tools: true, filters: { space: false, board: false } };
    case "all":
      return { action: "task", tools: true, filters: { space: true, board: true } };
    case "mine":
      return { action: "task", tools: true, filters: { space: true, board: true }, assignee: false };
  }
}

/**
 * The only company a workspace has (archived ones don't count), or null when there are none or several. With one,
 * the companies' layer says nothing: Tarefas opens on its boards (ADR 0316).
 */
export function soleSpaceOf<S extends { archived: boolean }>(spaces: S[] | undefined): S | null {
  const live = (spaces ?? []).filter((s) => !s.archived);
  return live.length === 1 ? (live[0] as S) : null;
}

/**
 * Whether the page is the one company's boards shown as the root: a sole company, and an address that names no board,
 * no "all tasks", no columns and no other company. The company's own address (`?space=` its id) reads the same, so a
 * saved place or an old link opens the same page.
 */
export function isFlatRoot(a: IssuesAddress & { sole: { id: string } | null }): boolean {
  if (!a.sole || a.mine || a.project || a.all || a.columns) return false;
  return !a.space || a.space === a.sole.id;
}
