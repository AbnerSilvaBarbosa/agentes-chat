import type { Issue } from "@agenteschat/client";
import { useIssueAction, useIssueSpec } from "@agenteschat/client";
import { FIELD_LIMITS } from "@agenteschat/client/lib/field-limits";
import { splitSpec } from "@agenteschat/client/lib/spec-sections";
import { LimitLine, limitShown, overLimit, useAutoGrow } from "@agenteschat/ui";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { renderIdRef } from "@/chat/IdRef";
import { EditInPlace, useFocusAtEnd, useSent } from "@/components/EditInPlace";
import { useOrg } from "@/components/org-context";
import { useWikiLinkRenderer } from "@/components/WikiLinks";
import { useTextLimit } from "@/hooks/useTextLimit";
import { Markdown } from "@/lib/markdown";

const sectionId = (issueId: string, id: string) => `spec-${issueId}-${id}`;

/**
 * The card's Spec tab (ADR 0315): the spec the person and the specifying agent write together, in its sections, with
 * an index that scrolls to each one. Edited in place like the description: leaving the field, Esc or ⌘↵ saves it.
 */
export function IssueSpec({ issue: i, onSaved }: { issue: Issue; onSaved: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const action = useIssueAction(org.id);
  const wikiLink = useWikiLinkRenderer();
  const stored = useIssueSpec(org.id, i.number, i.updatedAt, i.hasSpec === true);
  const sent = useSent<string>(stored.data ?? "");
  const text = sent.pending ?? stored.data ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useFocusAtEnd<HTMLTextAreaElement>(draft !== null);
  useAutoGrow(ref, draft ?? "", draft !== null);
  const limit = useTextLimit(FIELD_LIMITS.issueSpec);
  const parts = useMemo(() => splitSpec(text), [text]);
  const save = () => {
    // Past its limit it stays open, the line under it saying so: nothing is saved cut.
    if (draft === null || overLimit(draft, limit)) return;
    const next = draft.trim();
    setDraft(null);
    if (next === text.trim()) return;
    sent.send(next);
    action.mutate({ type: "update", id: i.id, patch: { spec: next } }, { onSuccess: onSaved, onError: sent.clear });
  };
  if (draft !== null)
    return (
      <>
        <div className="issue-new__editor" data-inplace="">
          <textarea
            ref={ref}
            className="issue-new__text"
            rows={12}
            value={draft}
            aria-invalid={overLimit(draft, limit) || undefined}
            aria-describedby={limitShown(draft, limit) ? `issue-spec-${i.id}-limit` : undefined}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key !== "Escape" && !(e.key === "Enter" && (e.metaKey || e.ctrlKey))) return;
              e.preventDefault();
              e.currentTarget.blur();
            }}
            placeholder={t("issues.spec.placeholder")}
            aria-label={t("issues.tabs.spec")}
          />
        </div>
        <LimitLine id={`issue-spec-${i.id}-limit`} value={draft} limit={limit} />
        <p className="issue-new__hint small muted">{t("issues.edit.hint")}</p>
      </>
    );
  const jump = (id: string) => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(sectionId(i.id, id))
      ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };
  return (
    <EditInPlace label={t("issues.spec.edit")} onEdit={() => setDraft(text)}>
      {!text ? (
        <p className="small muted">{t("issues.spec.empty")}</p>
      ) : (
        <div className="issue-spec">
          {parts.sections.length > 1 && (
            <nav className="issue-spec__index" aria-label={t("issues.spec.index")}>
              {parts.sections.map((s) => (
                <button key={s.id} type="button" className="issue-spec__link" onClick={() => jump(s.id)}>
                  {s.title}
                </button>
              ))}
            </nav>
          )}
          {parts.intro && (
            <div className="issue-description">
              <Markdown source={parts.intro} variant="message" wikiLink={wikiLink} idRef={renderIdRef} />
            </div>
          )}
          {parts.sections.map((s) => (
            <section key={s.id} id={sectionId(i.id, s.id)} className="issue-spec__section">
              <h3 className="issue-spec__title">{s.title}</h3>
              {s.body && (
                <div className="issue-description">
                  <Markdown source={s.body} variant="message" wikiLink={wikiLink} idRef={renderIdRef} />
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </EditInPlace>
  );
}
