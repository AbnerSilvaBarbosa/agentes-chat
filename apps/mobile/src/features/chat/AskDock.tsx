import { browserHandoffOf, type Message } from "@agenteschat/client";
import { agentProposalOf } from "@agenteschat/client/lib/action-cards";
import { useMemo } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui";
import { COMPOSER_FIELD, fieldSurface } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { ProposalCard } from "../agents/ProposalCard";
import { HandoffCard } from "../browser/HandoffCard";
import { InDockContext, useDockState } from "./ask-dock-parts";
import { secretRequestOf } from "./ask-store";
import { useAskStore } from "./asks";
import { ApprovalInline, QuestionCard } from "./cards";
import { LocationCard } from "./LocationCard";
import { approvalIdOf, questionOf } from "./logic";
import { SecretCard } from "./SecretCard";
import { SecretItemsCard } from "./SecretItemsCard";

/** The dock's corner: the composer's capsule's, so the two read as one place to answer in. */
const DOCK_R = COMPOSER_FIELD / 2;
/** Each card stacked behind the front one shows this much of its top edge. */
const PEEK = 6;

/**
 * The requests waiting for the person here, docked over the composer (the web's `RequestDock`): the front one whole on
 * the field's surface, up to two edges of the others stacked behind its top, oldest first. Its card is the message's own
 * (the same component the row draws, `InDockContext` telling it where it is); the message keeps a stub that brings it
 * forward (`AskStub`). Answered, it leaves the dock and its message shows it as the record of how it ended. Its words
 * scroll inside past 45% of the window. Empty, it draws nothing.
 */
export function AskDock({ messages }: { messages: readonly Message[] }) {
  const store = useAskStore();
  const dock = useDockState(store);
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const { height } = useWindowDimensions();
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const front = dock.front ? byId.get(dock.front) : undefined;
  if (!store || !front) return null;
  const behind = Math.min(dock.entries.length - 1, 2);
  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(220)}
      exiting={reduced ? undefined : FadeOut.duration(160)}
      style={[styles.dock, { paddingTop: behind * PEEK }]}
    >
      {behind > 1 ? <View style={[styles.peek, styles.far, fieldSurface(colors)]} /> : null}
      {behind > 0 ? <View style={[styles.peek, { top: (behind - 1) * PEEK }, fieldSurface(colors)]} /> : null}
      <View style={[styles.box, fieldSurface(colors)]}>
        <ScrollView style={{ maxHeight: height * 0.45 }} bounces={false} keyboardShouldPersistTaps="handled">
          <InDockContext.Provider value>
            <DockedAsks key={front.id} message={front} />
          </InDockContext.Provider>
        </ScrollView>
      </View>
    </Animated.View>
  );
}

/** A message's waiting request, drawn by the card its row draws (`MessageRow`), here in the dock. */
function DockedAsks({ message: m }: { message: Message }) {
  const meta = m.meta;
  const approvalId = approvalIdOf(meta);
  const question = questionOf(meta);
  const secret = secretRequestOf(meta);
  const handoff = browserHandoffOf(meta);
  return (
    <>
      {agentProposalOf(meta) ? <ProposalCard message={m} /> : null}
      {approvalId ? <ApprovalInline approvalId={approvalId} messageId={m.id} /> : null}
      {handoff ? <HandoffCard handoff={handoff} /> : null}
      {question?.kind === "location" ? (
        <LocationCard key={`${question.id}:${question.status}`} question={question} />
      ) : question ? (
        <QuestionCard key={`${question.id}:${question.status}`} question={question} />
      ) : null}
      {secret?.items ? (
        <SecretItemsCard key={`${secret.id}:${secret.status}`} request={secret} />
      ) : secret ? (
        <SecretCard key={`${secret.id}:${secret.status}`} request={secret} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  dock: { marginBottom: SPACE[2] },
  box: { borderRadius: DOCK_R, borderCurve: "continuous", overflow: "hidden" },
  // An edge of a card behind: the field's surface, narrower the further back.
  peek: {
    position: "absolute",
    top: 0,
    left: SPACE[3],
    right: SPACE[3],
    height: SPACE[6],
    borderRadius: DOCK_R,
    borderCurve: "continuous",
  },
  far: { left: SPACE[6], right: SPACE[6], opacity: 0.7 },
});
