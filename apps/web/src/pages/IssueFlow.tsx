import type { Issue, IssueType } from "@agenteschat/client";
import { useIssueAction, useIssueColumns, useReleaseIssue, useWikiTree } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { Alert, Button, DetailsSection, Field, Icon, Input, Locked, Select } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { ISSUE_TYPES, NO_TYPE, TYPE_ICON } from "@/lib/issue-type";
import { columnIdOf } from "@/lib/issues";

/** The card's kind in its fields strip: one of the three, or none on a card made before they existed (ADR 0313). */
export function TypeSelect({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const action = useIssueAction(org.id);
  return (
    <Select
      size="sm"
      aria-label={t("issues.type.label")}
      value={i.type ?? NO_TYPE}
      onValueChange={(v) =>
        action.mutate({ type: "update", id: i.id, patch: { type: v === NO_TYPE ? null : (v as IssueType) } })
      }
      options={[
        ...ISSUE_TYPES.map((k) => ({
          value: k,
          label: t(`issues.type.${k}`),
          leading: <Icon name={TYPE_ICON[k]} size={16} />,
        })),
        { value: NO_TYPE, label: t("issues.type.none") },
      ]}
    />
  );
}

/** "Tem tela": on, the card's design needs a link and a person's go-ahead before it reaches a column that asks for one. */
export function ScreenToggle({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const action = useIssueAction(org.id);
  const on = i.hasScreen === true;
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={on ? "check" : "frame"}
      aria-pressed={on}
      onClick={() => action.mutate({ type: "update", id: i.id, patch: { hasScreen: !on } })}
    >
      {t("issues.hasScreen")}
    </Button>
  );
}

const HTTPS = /^https:\/\/\S+$/i;

/**
 * The design's link, edited in place and saved on leaving the field (another link takes the earlier approval back),
 * and where the design stands: waiting for a link, ready to be approved by sending the card to dev, or approved. There
 * is no approve button of its own: only the review bar's "Enviar para dev" records it.
 */
export function IssueDesign({ issue: i }: { issue: Issue }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const action = useIssueAction(org.id);
  const [text, setText] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  if (i.hasScreen !== true) return null;
  const saved = i.designUrl ?? "";
  const save = () => {
    if (text === null) return;
    const next = text.trim();
    if (next === saved) return setText(null);
    if (next && !HTTPS.test(next)) return setInvalid(true);
    action.mutate({ type: "update", id: i.id, patch: { designUrl: next || null } }, { onSuccess: () => setText(null) });
  };
  const approved = i.designApprovedAt
    ? new Date(i.designApprovedAt).toLocaleDateString(i18n.language, { day: "numeric", month: "short" })
    : null;
  return (
    <DetailsSection title={t("issues.design.title")}>
      <Locked when={action.isPending}>
        <Field
          label={t("issues.design.link")}
          id={`is-design-${i.id}`}
          error={invalid ? t("issues.design.invalid") : undefined}
        >
          <Input
            type="url"
            inputMode="url"
            spellCheck={false}
            value={text ?? saved}
            placeholder="https://"
            onChange={(e) => {
              setText(e.target.value);
              setInvalid(false);
            }}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              save();
            }}
          />
        </Field>
      </Locked>
      <p className="issue-design__state small muted ac-iconline">
        <Icon name={approved ? "approve" : "info"} size={14} />
        <span>
          {approved
            ? t("issues.design.approved", { date: approved })
            : t(i.designUrl ? "issues.design.readyHint" : "issues.design.needsLink")}
        </span>
      </p>
    </DetailsSection>
  );
}

/** The documentation page's link in the fields strip, when the card has one and the page is still there. */
export function DocLink({ issue: i }: { issue: Issue }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const tree = useWikiTree(org.id, Boolean(i.docPageId));
  const page = i.docPageId ? tree.data?.find((p) => p.id === i.docPageId) : undefined;
  if (!page) return null;
  return (
    <Link
      to="/org/$orgId/wiki/$slug"
      params={{ orgId: org.id, slug: page.slug }}
      className="issue-link"
      title={t("issues.doc.open")}
    >
      <Icon name="book" size={14} />
      {t("issues.doc.label")}
    </Link>
  );
}

/**
 * "Enviar para dev" and "Priorizar depois" on a card that sits in a column waiting for a person (ADR 0313): the server
 * approves the design when the card has a screen, sets the priority (high or low) and moves it to the queue. A refusal
 * (no design link yet, no queue column) is said right under the buttons.
 */
export function ReviewBar({ issue: i }: { issue: Issue }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const columns = useIssueColumns(org.id, i.project?.id ?? null).data ?? [];
  const release = useReleaseIssue(org.id);
  const [error, setError] = useState<string | null>(null);
  const here = columns.find((c) => c.id === columnIdOf(i, columns));
  if (!here?.waitsForPerson) return null;
  const send = (priority: "high" | "low") => {
    setError(null);
    release.mutate({ id: i.id, priority }, { onError: (e) => setError(errorText(t, e, i18n.language)) });
  };
  return (
    <div className="issue-review">
      {/* biome-ignore lint/a11y/useSemanticElements: a labelled pair of actions, not a form's fieldset */}
      <div className="issue-review__acts ac-acts" role="group" aria-label={t("issues.release.label")}>
        <Button
          size="sm"
          variant="primary"
          icon="arrowUp"
          loading={release.isPending && release.variables?.priority === "high"}
          disabled={release.isPending}
          onClick={() => send("high")}
        >
          {t("issues.release.toDev")}
        </Button>
        <Button
          size="sm"
          icon="arrowDown"
          loading={release.isPending && release.variables?.priority === "low"}
          disabled={release.isPending}
          onClick={() => send("low")}
        >
          {t("issues.release.later")}
        </Button>
      </div>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
