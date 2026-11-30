import type { DmTarget } from "@agenteschat/client";
import { addDm, useDms, useOpenPoChat, usePoOverview } from "@agenteschat/client";
import { audienceNotice, canTalk, othersPrivateAgent, seesDetails } from "@agenteschat/client/lib/audience";
import { greetingSuggestions } from "@agenteschat/client/lib/chat";
import { isGone } from "@agenteschat/client/lib/errors";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { isRightHand } from "@agenteschat/client/lib/right-hand";
import { badgeCount } from "@agenteschat/client/lib/unread";
import { Avatar, Button, CountBadge, EmptyState, Select } from "@agenteschat/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AgentSetupIntro, useSetupSettled, useSetupSteps } from "@/components/AgentSetup";
import { useAgentPanelShown, useOpenAgentPanel } from "@/components/agent-panel-context";
import { ModelPickerButton } from "@/components/ai/ModelPicker";
import { DmMoreMenu } from "@/components/ConversationMenu";
import { ComputerButton } from "@/components/computer/ComputerDialog";
import { ErrorState } from "@/components/Loading";
import { NavToggle } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { ProfileTrigger } from "@/components/ProfileCard";
import { PoProgressPanel } from "@/components/po/PoProgressPanel";
import { LetMeTalkButton, WorksForNote } from "@/components/ReachLines";
import { RightHandIntro } from "@/components/RightHandIntro";
import { HeaderSearch } from "@/components/search/HeaderSearch";
import { AgentTasksPill } from "@/components/tasks/AgentTasksPanel";
import { useDirectory } from "@/hooks/useDirectory";
import { ChannelPage, ChannelSkeleton, type DmSideControl } from "./ChannelPage";
import { SpaceMark } from "./IssueProjects";

/**
 * A direct message with an agent or a person: the channel layout with its own header and empty state. With `po`, the
 * person's chat with that agent about one company (ADR 0310): opened for the company, each company its own history.
 * With `poGeneral`, the PO's plain DM (where its routines and hand-offs write), reached from the PO view.
 */
export function DmPage({
  target,
  focusMessageId,
  po,
  poGeneral,
}: {
  target: DmTarget;
  focusMessageId?: string;
  po?: { spaceId: string };
  poGeneral?: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const dir = useDirectory(org.id);
  const kind = "agentId" in target ? "agent" : "person";
  const id = "agentId" in target ? target.agentId : target.userId;
  const openPo = useOpenPoChat(org.id);
  const dm = useQuery({
    queryKey: po ? ["org", org.id, "dm", kind, id, po.spaceId] : ["org", org.id, "dm", kind, id],
    queryFn: async () => {
      // A PO chat is no row of the DM list: it opens through the company's own route.
      if (po) return { channelId: (await openPo.mutateAsync(po.spaceId)).channelId };
      const res = await api.dms.open(org.id, target);
      // A DM opened for the first time is in the DM list from its own answer: its search holds to it.
      if (res.dm) addDm(qc, org.id, res.dm);
      return res;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

  const agent = "agentId" in target ? dir.agentById.get(target.agentId) : undefined;
  const person = "userId" in target ? dir.memberById.get(target.userId) : undefined;
  const name = agent?.name ?? person?.name ?? "";
  const rightHand = isRightHand(agent);
  // A new agent's setup checklist (ADR 0155 §2) for whoever sets it up: its greeting and the checklist on top.
  const setup = useSetupSteps(agent).length > 0;
  const setupSettled = useSetupSettled(agent);
  // An agent's DM waits for its agent, then for its checklist's data when it has one: its rows show once, under the
  // intro they keep, never before an intro that pushes them away.
  const introPending = "agentId" in target && (agent ? setup && !setupSettled : dir.loading);

  if (dm.isError) {
    // An old link to an archived agent, or to someone who left: gone, said as the agent's and channel's pages say it.
    const toAgent = "agentId" in target;
    return (
      <main className="shell__main">
        <div className="page page--mid">
          {isGone(dm.error) ? (
            <EmptyState icon={toAgent ? "agent" : "person"}>
              {toAgent ? t("agent.notFound") : t("errors.said.notInWorkspace")}
            </EmptyState>
          ) : (
            <ErrorState error={dm.error} onRetry={() => void dm.refetch()} />
          )}
        </div>
      </main>
    );
  }
  if (!dm.data || dir.loading) return <ChannelSkeleton dm={kind} />;

  // A person's name or, when a role answers for it, the role's (ADR 0085, addendum of 2026-11-21).
  const owner = agent ? dir.ownerName(agent) : undefined;
  // A teammate's private agent, here because it wrote me: the way to its owner in place of the composer.
  const ownerToReach =
    agent && othersPrivateAgent(agent) && !agent.ownerRoleId && agent.ownerUserId
      ? dir.memberById.get(agent.ownerUserId)
      : undefined;
  const role = agent ? agent.role || `@${agent.handle}` : "";
  // The right hand (ADR 0137) says what it is and whose permissions it acts with, never an owner, nor a model: each
  // person's DM with it thinks with their own AI, shown with its maker's logo in the side panel's Como pensa.
  const agentLine = agent
    ? rightHand
      ? `${t("rightHand.label")} · ${t("rightHand.actsAsYou")}`
      : owner
        ? t("dm.subtitle", { role, owner })
        : t("dm.subtitleNoOwner", { role })
    : undefined;
  const header = ({
    onSearch,
    side,
    searching,
  }: {
    onSearch: () => void;
    side: DmSideControl | null;
    searching: boolean;
  }) => (
    <header className="channel__header">
      <NavToggle />
      {/* Who it is with and the header's glyphs: the glyphs go under a name that can't keep its line beside them. */}
      <div className="ac-actline channel__line">
        <DmWho agentId={agent?.id} userId={person?.userId} label={t("profile.of", { name })} tip={agentLine}>
          <div className="dm-who__text">
            {agent ? (
              <AgentAvatar agentId={agent.id} name={agent.name} />
            ) : (
              <Avatar name={name} imageUrl={person?.image} />
            )}
            <h1 className={agent || person ? "channel__title ac-captop" : "channel__title"}>
              <span className="channel__name">{name}</span>
            </h1>
            {agent && po && (
              <span className="channel__topic">
                <PoTopic spaceId={po.spaceId} />
              </span>
            )}
            {agent && poGeneral && <span className="channel__topic">{t("dm.poGeneralTopic")}</span>}
            {agent && !po && !poGeneral && (
              <span className="channel__topic channel__topic--line" data-right-hand={rightHand || undefined}>
                {agentLine}
              </span>
            )}
            {person && <span className="channel__topic">{person.email}</span>}
          </div>
        </DmWho>
        <div className="channel__acts">
          {/* Its tasks (ADR 0128), while it has any: they open in the side panel. */}
          {agent && <AgentTasksPill />}
          {/* The sidebar has the computer: only a line of turns waiting for it still shows here. A viewer of its public
              card gets the sidebar's head alone, so the way in stays for one who may still watch the computer. The
              right hand's AI is each person's own ("Sua IA" in the sidebar), so its header has no model button. */}
          {agent && !rightHand && !po && <ModelPickerButton agent={agent} className="channel__brain" />}
          {agent && <ComputerButton agent={agent} queueOnly={side?.docked && seesDetails(agent)} />}
          {/* The PO chat's company (ADR 0310): another company opens that company's own chat. */}
          {po && <PoCompanySwitch spaceId={po.spaceId} />}
          {/* …and the PO's plain DM beside it, lit while it holds unread messages (ADR 0310 addendum). */}
          {po && agent && <PoGeneralLink agentId={agent.id} />}
          {poGeneral && <PoBackLink />}
          {/* The same field as a channel's, held to this DM. */}
          <HeaderSearch channelId={dm.data.channelId} onOpen={onSearch} searching={searching} dm />
          {/* Its own list, as its right click elsewhere, with this conversation's background. */}
          <DmMoreMenu channelId={dm.data.channelId} name={name} agent={agent} person={person} />
          {side && (
            <Button
              size="sm"
              variant="ghost"
              iconOnly
              icon="sidebar"
              className="channel__icon dm-side-toggle"
              aria-label={t(po ? "poProgress.label" : "agentSide.label")}
              aria-pressed={side.open}
              title={po ? t("poProgress.label") : t(side.open ? "agentSide.hide" : "agentSide.show")}
              onClick={side.toggle}
            />
          )}
        </div>
      </div>
    </header>
  );
  return (
    <ChannelPage
      channelId={dm.data.channelId}
      focusMessageId={focusMessageId}
      fallback={{
        id: dm.data.channelId,
        name,
        topic: "",
        visibility: "private",
        isMember: true,
        createdAt: "",
      }}
      chrome={{
        header,
        composerTarget: name,
        ...(rightHand && agent
          ? {
              composerLabel: `${t("channel.composerDm", { name })} · ${t("rightHand.composerHint")}`,
              intro: <RightHandIntro agent={agent} channelId={dm.data.channelId} />,
            }
          : setup && agent
            ? { intro: <AgentSetupIntro agent={agent} /> }
            : {}),
        // The PO chat's right column is the company's progress, where an agent's own sidebar would be.
        ...(po
          ? {
              sidePanel: ({ onClose }: { onClose?: () => void }) => (
                <PoProgressPanel spaceId={po.spaceId} onClose={onClose} />
              ),
            }
          : {}),
        introPending,
        dmAgentId: agent?.id,
        dmPersonId: person?.userId,
        locked:
          agent && !canTalk(agent)
            ? audienceNotice(t, agent, (uid) => dir.memberById.get(uid)?.name, dir.roleName)
            : undefined,
        lockedAction: agent ? <LetMeTalkButton agent={agent} /> : undefined,
        composerReplacement: agent && ownerToReach ? <WorksForNote agent={agent} owner={ownerToReach} /> : undefined,
        emptyText: agent ? t("dm.emptyAgent", agentGrammar(agent.name)) : undefined,
        emptyTitle: agent ? t("chat.sayHiAgent", agentGrammar(agent.name)) : t("chat.sayHiPerson", { name }),
        suggestions: agent ? greetingSuggestions(t, agent.role) : [],
      }}
    />
  );
}

/** The line under the PO's name: which company this chat is about, whole, wrapping where it must. */
function PoTopic({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const company = usePoOverview(org.id).data?.companies.find((c) => c.id === spaceId);
  return <>{t("dm.poTopic", { company: company?.name ?? "" })}</>;
}

/** The live companies, the chat's own among them: picking one goes to that company's chat with the PO. */
function PoCompanySwitch({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const companies = usePoOverview(org.id).data?.companies ?? [];
  return (
    <Select
      size="sm"
      className="po-switch"
      aria-label={t("dm.poCompany")}
      value={spaceId}
      onValueChange={(next) => {
        if (next !== spaceId)
          void navigate({ to: "/org/$orgId/po/$spaceId", params: { orgId: org.id, spaceId: next } });
      }}
      options={companies.map((c) => ({ value: c.id, label: c.name, leading: <SpaceMark space={c} /> }))}
    />
  );
}

/**
 * Who the DM is with, as one button: an agent's page in the panel beside the conversation, a person's profile card
 * (as their name in a message opens). The button lies over the face and lines so the name stays the page's heading.
 */
function DmWho({
  agentId,
  userId,
  label,
  tip,
  children,
}: {
  agentId?: string;
  userId?: string;
  label: string;
  /** The agent's line whole: under the name it keeps one line and may end in "…". */
  tip?: string;
  children: ReactNode;
}) {
  const openPanel = useOpenAgentPanel();
  const shown = useAgentPanelShown();
  return (
    <div className="dm-who">
      {children}
      {agentId ? (
        <button
          type="button"
          className="profile-trigger dm-who__hit"
          aria-label={label}
          aria-expanded={shown === agentId}
          title={tip}
          onClick={() => openPanel?.(agentId)}
        />
      ) : userId ? (
        <ProfileTrigger actor={{ type: "person", id: userId }} label={label} className="dm-who__hit">
          {null}
        </ProfileTrigger>
      ) : null}
    </div>
  );
}

/** "Avisos e rotinas": the PO's plain DM, where its routines and hand-offs write; its unread count rides on it. */
function PoGeneralLink({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  // `listDms` shows a DM from its first message: no entry means no old history and no fallback message, so no button.
  const plain = useDms(org.id).data?.find((d) => d.with.id === agentId);
  if (!plain) return null;
  const unread = plain.unread;
  return (
    <Button
      size="sm"
      variant="ghost"
      className="po-general"
      data-unread={unread > 0 || undefined}
      onClick={() => void navigate({ to: "/org/$orgId/po/general", params: { orgId: org.id } })}
    >
      {t("dm.poGeneral")}
      {unread > 0 && (
        <CountBadge role="img" aria-label={t("shell.unread", { count: unread })}>
          {badgeCount(unread)}
        </CountBadge>
      )}
    </Button>
  );
}

/** From the plain DM back to the PO's chat by company (the one opened last). */
function PoBackLink() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="po-general"
      onClick={() => void navigate({ to: "/org/$orgId/po", params: { orgId: org.id } })}
    >
      {t("dm.poBack")}
    </Button>
  );
}
