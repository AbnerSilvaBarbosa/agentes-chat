import type { Agent, LiveRun } from "@agenteschat/client";
import { sendHelpers, useMachines, usePostMessage, useSendDm } from "@agenteschat/client";
import { mayAsk, startsDm } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { Button, CloseButton, cx, Input } from "@agenteschat/ui";
import { type CSSProperties, type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useDirectory } from "@/hooks/useDirectory";
import { useOrg } from "../org-context";
import { useOpensComputer } from "./facts";
import { FullScreenButton, useSayFailed } from "./head";
import { morph } from "./morph";
import { useOpenComputer } from "./open";

/** As many other agents' faces as the dock shows: past them it would push the screen's own controls off. */
const RAIL_MAX = 5;

/**
 * The computer's full screen dock (ADR 0058 §19): a glass bar in its own band under the agent's screen, never over it
 * (the agent's desktop keeps its own dock along its bottom). The agent and what it does now, the other agents whose
 * computers this person may watch (one press goes to theirs, still full screen), a line to the agent where it works,
 * the screen's own actions, and the ways out: back to the window, or closed. In control the hand-back bar's buttons
 * take the middle (`foot`). One row: every control of one height, the small buttons' (32), the agent's name and its
 * line on one line beside its face, so every word in the dock stands on one baseline. Its parts land here through the
 * dialog's head slots (`line`, `acts`, `foot`), so each view says them once, in the window's head or here.
 */
export function ComputerDock({
  agent,
  name,
  mine,
  line,
  kept,
  setActs,
  setFoot,
  run,
  onShrink,
  onClose,
}: {
  agent: Agent;
  /** How the dialog names the agent (its shared place says so). */
  name: string;
  /** This person is in control: the hand-back bar takes the middle, no other agent nor line to it. */
  mine: boolean;
  /** The line under the name: what the agent does now, or what just failed (the dialog's sub-line). */
  line: ReactNode;
  /** What the agent keeps running there (ADR 0176). */
  kept: ReactNode;
  setActs: Ref<HTMLSpanElement>;
  setFoot: Ref<HTMLDivElement>;
  /** The run at work on the computer, in a conversation this tab listens to: the line to the agent goes there. */
  run: LiveRun | undefined;
  onShrink: () => void;
  /** Absent: the way out is `onShrink` alone (a full screen grown out of a card goes back into it). */
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="cmp-dock-band">
      {/* The dark look whatever the app's, as the notice island's: a black island over the screen's dark room. */}
      <div className={cx("cmp-dock ac-glass", mine && "is-control")} data-theme="dark">
        <span className="cmp-dock__who">
          <span className="cmp-face cmp-dock__face" style={{ "--cmp-vt": `cmp-a-${agent.id}` } as CSSProperties}>
            <AgentAvatar agentId={agent.id} name={agent.name} size="fill" />
          </span>
          <span className="cmp-dock__t">
            <b>{name}</b>
            {line}
          </span>
        </span>
        {!mine && <DockAgents current={agent.id} />}
        {!mine && <DockMessage agent={agent} run={run} />}
        <div ref={setFoot} className="cmp-dock__foot" />
        <span className="cmp-dock__acts">
          {kept}
          <span ref={setActs} className="cmp-acts ac-acts" />
          <FullScreenButton full onToggle={onShrink} />
          {onClose && <CloseButton label={t("common.close")} onClick={onClose} />}
        </span>
      </div>
    </div>
  );
}

/**
 * The other agents with a computer this person may watch, each its face: one press shows that computer instead, still
 * full screen, the two faces trading places (`morph("swap")`).
 */
function DockAgents({ current }: { current: string }) {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const machines = useMachines(org.id).data ?? [];
  const seen = new Set<string>([current]);
  const others: Agent[] = [];
  for (const m of machines) {
    for (const a of m.agents) {
      const agent = dir.agentById.get(a.id);
      if (seen.has(a.id) || !agent) continue;
      seen.add(a.id);
      others.push(agent);
    }
  }
  if (others.length === 0) return null;
  return (
    <span className="cmp-dock__agents">
      {others.slice(0, RAIL_MAX).map((a) => (
        <DockAgent key={a.id} agent={a} />
      ))}
    </span>
  );
}

function DockAgent({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const opens = useOpensComputer(agent);
  const openComputer = useOpenComputer();
  if (!opens) return null;
  // "do Atlas", "da Ada": the name says which, as the profile card's own button does.
  const label = t("agentComputer.openOf", agentGrammar(agent.name));
  return (
    <Button
      size="sm"
      iconOnly
      className="cmp-dock__agent"
      aria-label={label}
      title={label}
      style={{ "--cmp-vt": `cmp-a-${agent.id}` } as CSSProperties}
      onClick={() => morph("swap", () => openComputer(agent.id, undefined, { full: true }))}
    >
      <AgentAvatar agentId={agent.id} name={agent.name} size="sm" />
    </Button>
  );
}

/**
 * A line to the agent without leaving its screen, as the chat's composer would send it: where it works now (it joins
 * the run, the phone's screen has the same, ADR 0098), else in its DM, for whoever writes there.
 */
function DockMessage({ agent, run }: { agent: Agent; run: LiveRun | undefined }) {
  const { org } = useOrg();
  if (!mayAsk(org, agent)) return null;
  if (run) return <RunMessage key={`${run.channelId}:${run.threadId ?? ""}`} run={run} name={agent.name} />;
  return startsDm(org, agent) ? <DmMessage agentId={agent.id} name={agent.name} /> : null;
}

function RunMessage({ run, name }: { run: LiveRun; name: string }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const sayFailed = useSayFailed();
  const post = usePostMessage(org.id, run.channelId, {
    me: { id: me.user.id },
    mentioned: () => [run.agentId],
    onFailed: () => sayFailed(t("browser.live.actionFailed")),
  });
  const { send } = sendHelpers(post);
  return <MessageField name={name} onSend={(body) => send(body, run.threadId)} />;
}

function DmMessage({ agentId, name }: { agentId: string; name: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const sayFailed = useSayFailed();
  const dm = useSendDm(org.id);
  return (
    <MessageField
      name={name}
      onSend={(body) => dm.mutate({ agentId, body }, { onError: () => sayFailed(t("browser.live.actionFailed")) })}
    />
  );
}

/** The field and its send: Enter sends, the field empties for the next line. */
function MessageField({ name, onSend }: { name: string; onSend: (body: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const label = t("channel.composerDm", { name });
  const body = text.trim();
  return (
    <form
      className="cmp-dock__say"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body) return;
        onSend(body);
        setText("");
      }}
    >
      <Input
        size="sm"
        className="cmp-dock__field"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
      />
      <Button
        type="submit"
        size="sm"
        variant={body ? "primary" : "ghost"}
        iconOnly
        icon="send"
        aria-label={t("channel.send")}
        disabled={!body}
      />
    </form>
  );
}
