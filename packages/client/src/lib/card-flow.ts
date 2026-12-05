import type { Issue, IssueColumn } from "../api/types";

/** Without accents or capitals, for a column's name to be told by (Produção, producao, PRODUÇÃO). */
const plain = (name: string | null) => (name ?? "").normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/** The finished column where work is released: a done-stage column named Produção (ADR 0313). */
export const isProductionColumn = (column: Pick<IssueColumn, "name" | "stage">) =>
  column.stage === "done" && ["producao", "production"].includes(plain(column.name));

/**
 * Whether a card waits for documentation: it sits in a Produção column and has no documentation page yet. `columns`
 * are its board's.
 */
export function docPending(
  issue: Pick<Issue, "columnId" | "status" | "docPageId">,
  columns: readonly IssueColumn[],
): boolean {
  if (issue.docPageId || issue.status !== "done") return false;
  // Its own column when it is one of its stage, else the first column of that stage (as the boards place it).
  const own = columns.find((c) => c.id === issue.columnId && c.stage === issue.status);
  const here = own ?? columns.find((c) => c.stage === issue.status);
  return here !== undefined && isProductionColumn(here);
}

/** Where a card's screen stands: no link to a design yet, a design waiting for a go-ahead, or approved. */
export type ScreenState = "none" | "design" | "approved";

/** `null` for a card with no screen. */
export function screenState(issue: Pick<Issue, "hasScreen" | "designUrl" | "designApprovedAt">): ScreenState | null {
  if (!issue.hasScreen) return null;
  if (issue.designApprovedAt) return "approved";
  return issue.designUrl ? "design" : "none";
}
