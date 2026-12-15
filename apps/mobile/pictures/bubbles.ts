import type { Approval } from "@agenteschat/client";
import { albumConversation, coverNotes, report, tallPhotoConversation, views } from "../../web/stories/chat/album";
import { lineOf } from "../../web/stories/chat/open-page";
import { ADA_ID, ENG_ID, type FakeState, withChatPrefs } from "../../web/test/fake-api";
import type { World } from "./worlds";

const ada = { type: "agent", id: ADA_ID } as const;
const me = { type: "person", id: "u-walter" } as const;
const member = { type: "person", id: "u-joao" } as const;

function channel(state: FakeState) {
  withChatPrefs(state, { channelStyle: "bubbles" });
  state.messages = state.messages.filter((m) => m.channelId !== ENG_ID);
  state.approvals = [];
  return state;
}

/** The whole request stays in the conversation, including when other people have the decision. */
export const bubbleRequests: World = {
  signedIn: true,
  state(state) {
    const base = state.approvals.find((a) => a.id === "ap-merge");
    if (!base) throw new Error("Missing sample approval");
    channel(state);
    const request = (minutes: number, summary: string, fields: Partial<Approval>) => {
      const id = `request-${minutes}`;
      const message = lineOf(`card-${minutes}`, ENG_ID, ada, "", minutes, { meta: { approvalId: id } });
      state.messages.push(message);
      state.approvals.push({
        ...base,
        id,
        messageId: message.id,
        createdAt: message.createdAt,
        title: summary,
        tool: "request_approval",
        scope: "",
        detail: summary,
        params: { summary, details: summary },
        canDecide: false,
        ...fields,
      });
    };
    request(12, "Send the weekly report to the support team", {
      approvers: { label: "Rui Almeida, Jo Castro and Marina Lima", requestedByUserId: null, requesterDecides: false },
    });
    request(8, "Publish the price list", {
      status: "refused",
      reason: "Please check the annual plan first.",
      decidedByUserId: me.id,
      decidedAt: base.createdAt,
    });
    request(4, "Update the annual plan", { status: "approved", decidedByUserId: me.id, decidedAt: base.createdAt });
    request(1, "Publish the revised price list", { canDecide: true });
    return state;
  },
};

/** A local image is enough to measure the caption without reaching a file server from the picture build. */
const chart = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="450" viewBox="0 0 240 150">
  <rect width="240" height="150" fill="#fafafa"/>
  <path d="M0 37H240M0 75H240M0 112H240" stroke="#ddd" fill="none"/>
  <path d="M0 120L30 112L60 116L90 96L120 100L150 60L180 70L210 38L240 44V150H0Z" fill="#0968cb" fill-opacity=".10"/>
  <path d="M0 120L30 112L60 116L90 96L120 100L150 60L180 70L210 38L240 44" stroke="#0968cb" stroke-width="2" fill="none"/>
</svg>`;

export const bubbleFiles: World = {
  signedIn: true,
  gallery: { pictures: { errors: chart } },
  state(state) {
    channel(state);
    const photo = { id: "errors", title: "errors.png", version: 1, width: 720, height: 450 };
    const report = {
      name: "incident-report.pdf",
      type: "application/pdf",
      size: 240 * 1024,
      uri: "file:///preview/incident-report.pdf",
    };
    const voice = {
      clipId: "preview-clip",
      durationMs: 12_000,
      peaks: [0.2, 0.6, 0.4, 0.8, 0.5, 0.3, 0.7, 0.9, 0.4, 0.2],
    };
    state.messages.push(
      lineOf("question", ENG_ID, me, "How many logins failed after the release?", 15),
      lineOf("photo", ENG_ID, member, "Errors per hour since 9 AM", 10, { meta: { artifacts: [photo] } }),
      lineOf("report", ENG_ID, member, "", 6, { meta: { localFiles: [report] } }),
      lineOf("voice", ENG_ID, me, "I’ll look at the report after lunch and let you know.", 2, { meta: { voice } }),
    );
    return state;
  },
};

export const bubbleAlbum: World = {
  signedIn: true,
  gallery: { pictures: views, note: coverNotes },
  state: albumConversation,
};

export const bubbleTallPhoto: World = {
  signedIn: true,
  gallery: { pictures: report },
  state: tallPhotoConversation,
};
