import type { IssueType } from "@agenteschat/client";
import type { IconName } from "@agenteschat/ui";

/** The kinds of card, in the order the screens offer them (ADR 0313). */
export const ISSUE_TYPES: readonly IssueType[] = ["feature", "bug", "optimization"];

/** Each kind's mark. */
export const TYPE_ICON: Record<IssueType, IconName> = { feature: "sparkle", bug: "alert", optimization: "bolt" };

/** What the type filter and a card's type picker send for "no type": the old cards. */
export const NO_TYPE = "none";
