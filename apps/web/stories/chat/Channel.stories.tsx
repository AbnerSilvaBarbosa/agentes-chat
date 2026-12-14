import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import type { FakeState } from "../../test/fake-api";
import { ENG_ID, ORG_ID, screen } from "../app";
import { groupedMessages } from "./grouped";

const meta = {
  title: "Web/Chat/Channel",
  parameters: { covers: { route: "/org/$orgId/c/$channelId", files: ["pages/ChannelPage.tsx"] } },
} satisfies Meta;
export default meta;

/**
 * Ada's merge as a real one comes: the pull request and its repository in the tool's values, and her reason (an
 * approval card's title, where it acts and its why).
 */
function realMerge(state: FakeState) {
  const merge = state.approvals.find((a) => a.id === "ap-merge");
  if (merge) {
    merge.params = { owner: "agentes-chat", repo: "app", pullNumber: 42, merge_method: "squash" };
    merge.why = "Fixes the magic link sign-in. All 214 tests passed.";
  }
  return state;
}

/** #eng as Walter sees it: João asks Ada, Ada answers and asks to merge the fix. Also at the tablet widths. */
export const Messages: StoryObj = {
  ...screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
    state: realMerge,
    play: async () => {
      const [answer] = await within(document.body).findAllByText(/^Found it:/);
      await expect(answer).toBeVisible();
    },
  }),
  tags: ["mid-width"],
};

/**
 * The same, for someone who turned on every agent's work (Settings, your account): what Ada did comes before her words,
 * never between them and the merge she asks for.
 */
export const MessagesWithTheWork: StoryObj = {
  ...screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
    state: (state) => {
      for (const org of state.me?.organizations ?? []) org.showActivity = true;
      return realMerge(state);
    },
    play: async () => {
      const [answer] = await within(document.body).findAllByText(/^Found it:/);
      const row = answer.closest("article");
      const tools = row?.querySelector(".ac-tools");
      if (!tools) throw new Error("Missing what Ada did");
      await expect(tools.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    },
  }),
};

/** Compact keeps an agent's words on its name's line: what it did comes after them. */
export const MessagesWithTheWorkCompact: StoryObj = {
  ...screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
    state: (state) => {
      for (const org of state.me?.organizations ?? []) {
        org.showActivity = true;
        org.chatPrefs = { channelStyle: "compact", dmStyle: "compact" };
      }
      return realMerge(state);
    },
    play: async () => {
      const [answer] = await within(document.body).findAllByText(/^Found it:/);
      const tools = answer.closest("article")?.querySelector(".ac-tools");
      if (!tools) throw new Error("Missing what Ada did");
      await expect(tools.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    },
  }),
};

export const GroupedMessages: StoryObj = {
  ...screen(`/org/${ORG_ID}/c/${ENG_ID}`, {
    state: groupedMessages,
    play: async () => {
      const first = await within(document.body).findByText("How did the invitation turn out?");
      const head = first.closest("article")?.querySelector(".ac-msg__bubble-head");
      const name = head?.querySelector(".ac-msg__name");
      const time = head?.querySelector(".ac-msg__time");
      if (!name || !time) throw new Error("Missing the speaker or the time");
      const box = name.getBoundingClientRect();
      await expect(box.height).toBeLessThanOrEqual(Math.ceil(parseFloat(getComputedStyle(name).lineHeight)));
      await expect(box.right).toBeLessThan(time.getBoundingClientRect().left);
      // The two facing corners tighten. A change of speaker restores the full curve.
      const bubble = (id: string) => {
        const el = document.querySelector(`[data-message-id="${id}"] .ac-msg__text`);
        if (!el) throw new Error(`Missing message ${id}`);
        return el;
      };
      const ready = getComputedStyle(bubble("ready"));
      const share = getComputedStyle(bubble("share"));
      await expect(ready.borderBottomRightRadius).toBe(share.borderTopRightRadius);
      await expect(parseFloat(ready.borderBottomRightRadius)).toBeLessThan(parseFloat(share.borderBottomRightRadius));
      // Two read messages stay as close together as two without receipts.
      const gap = (a: string, b: string) =>
        bubble(b).getBoundingClientRect().top - bubble(a).getBoundingClientRect().bottom;
      await expect(gap("ready", "share")).toBeCloseTo(gap("invite", "blue"), 0);
      // One face per incoming turn, aligned to the last bubble even when reactions follow.
      for (const [start, end] of [
        ["invite", "blue"],
        ["date", "details"],
      ] as const) {
        const last = bubble(end);
        const face = last.querySelector(".ac-msg__bubble-face");
        if (!face) throw new Error("Missing the speaker on the last bubble");
        await expect(bubble(start).querySelector(".ac-msg__bubble-face")).toBeNull();
        const edge = last.getBoundingClientRect();
        await expect(bubble(start).getBoundingClientRect().left).toBeCloseTo(edge.left, 0);
        await expect(face.getBoundingClientRect().right).toBeLessThan(edge.left);
        await expect(face.getBoundingClientRect().bottom).toBeCloseTo(edge.bottom, 0);
      }
      // My receipts wait for the pointer, each left of its own bubble, so the words keep the same room on both sides.
      const overlaps = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      for (const id of ["ready", "share", "done"]) {
        const box = bubble(id);
        const check = box.querySelector(":scope > .ac-msg__bubble-check .ac-receipt__check");
        const words = box.querySelector("p");
        if (!check || !words) throw new Error(`Missing the receipt of ${id}`);
        await expect(check).not.toBeVisible();
        const edge = box.getBoundingClientRect();
        const line = words.getBoundingClientRect();
        await expect(edge.right - line.right).toBeCloseTo(line.left - edge.left, 0);
        const mark = check.getBoundingClientRect();
        await expect(mark.right).toBeLessThanOrEqual(edge.left);
        await expect(mark.top).toBeGreaterThanOrEqual(edge.top);
        await expect(mark.bottom).toBeLessThanOrEqual(edge.bottom);
        const bar = box.closest("article")?.querySelector(".ac-msg__actions")?.getBoundingClientRect();
        if (bar) await expect(overlaps(bar, mark)).toBe(false);
      }
    },
  }),
  tags: ["mid-width", "long-text"],
};
