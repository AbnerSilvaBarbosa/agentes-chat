import type { Issue, IssueType } from "@agenteschat/client";
import { useIssueAction, useWikiTree } from "@agenteschat/client";
import { Button, DetailsSection, Field, Icon, Input, Locked, Select } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { ISSUE_TYPES, NO_TYPE, TYPE_ICON } from "@/lib/issue-type";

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
 * The design's link, edited in place and saved on leaving the field, and where the design stands: waiting for a link
 * (a card with a screen needs one to reach a column that asks for a design, ADR 0318) or, from an older approval, when
 * it was approved. Nothing asks a person to approve it any more.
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
      {(approved || !i.designUrl) && (
        <p className="issue-design__state small muted ac-iconline">
          <Icon name={approved ? "approve" : "info"} size={14} />
          <span>{approved ? t("issues.design.approved", { date: approved }) : t("issues.design.needsLink")}</span>
        </p>
      )}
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
