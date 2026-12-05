import type { Issue } from "@agenteschat/client";
import { useIssueColumns } from "@agenteschat/client";
import { docPending, screenState } from "@agenteschat/client/lib/card-flow";
import { Icon, type IconName, type LineFact } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { TYPE_ICON } from "@/lib/issue-type";

/**
 * A card's flow marks (ADR 0313), as the facts of its line: its kind, "tela" with where its design stands (no design,
 * design, approved) and, in a Produção column, "doc pendente" or "Doc" once its page exists. The columns are read
 * only for a finished card without a page, the one case that needs them.
 */
export function useFlowFacts(i: Issue): LineFact[] {
  const { t } = useTranslation();
  const { org } = useOrg();
  const asksColumns = i.status === "done" && !i.docPageId;
  const columns = useIssueColumns(org.id, i.project?.id ?? null, asksColumns).data ?? [];
  const facts: LineFact[] = [];
  if (i.type) facts.push({ key: "type", icon: TYPE_ICON[i.type], text: t(`issues.type.${i.type}`), tone: i.type });
  const screen = screenState(i);
  if (screen) {
    facts.push({
      key: "screen",
      icon: "frame",
      text: t(`issues.screenState.${screen}`),
      tone: screen === "approved" ? "ok" : screen === "none" ? "warn-icon" : undefined,
      title: t("issues.hasScreen"),
    });
  }
  if (i.docPageId) facts.push({ key: "doc", icon: "book", text: t("issues.doc.label"), tone: "ok" });
  else if (docPending(i, columns))
    facts.push({ key: "doc", icon: "book", text: t("issues.doc.pending"), tone: "warn-icon" });
  return facts;
}

/** The marks in a list row's title cell, icons alone (the table has no column for them), each saying what it is. */
export function FlowMarks({ issue: i }: { issue: Issue }) {
  const facts = useFlowFacts(i);
  if (facts.length === 0) return null;
  return (
    <span className="issue-list__flow">
      {facts.map((f) => (
        <span
          key={f.key}
          className="issue-list__mark ac-factline__fact"
          data-fact={f.key}
          data-tone={f.tone}
          role="img"
          aria-label={String(f.text)}
          title={String(f.text)}
        >
          <Icon name={f.icon as IconName} size={14} />
        </span>
      ))}
    </span>
  );
}
