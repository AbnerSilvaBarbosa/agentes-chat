import type { ApiClient } from "@agenteschat/client";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { waitFor } from "storybook/test";
import { fakeBrowserOf, fakeMachinesOf } from "../../test/fake-api";
import { ADA_ID, ATLAS_ID, ORG_ID, screen } from "../app";
import { dialogOpen, press } from "../plays";

const meta = {
  title: "Web/Files/Computer full screen",
  parameters: {
    covers: {
      route: "/org/$orgId/dm/agent/$agentId",
      files: ["components/computer/ComputerDialog.tsx", "components/computer/dock.tsx"],
    },
  },
} satisfies Meta;
export default meta;

const dm = `/org/${ORG_ID}/dm/agent/${ADA_ID}`;

/** Ada and Atlas work on a Linux server Walter connected, their screens on. */
const onServer = async (api: ApiClient) => {
  const server = fakeMachinesOf.get(api)?.pair({ name: "Home server", os: "linux", mode: "system" });
  if (server) {
    await api.sandbox.setTarget(ORG_ID, ADA_ID, server.id);
    await api.sandbox.setTarget(ORG_ID, ATLAS_ID, server.id);
  }
  const screens = fakeBrowserOf.get(api)?.desktops;
  for (const id of [ADA_ID, ATLAS_ID])
    screens?.set(id, { available: true, reason: null, running: true, canControl: true });
};

/**
 * From the conversation's details, as a person finds it there: Watch, in its Computer section. The window comes with
 * the dialogs' entrance, so it is visible a moment after it is there.
 */
const openComputer = async () => {
  await press("Watch");
  await waitFor(() => dialogOpen("Ada's computer"), { timeout: 5000 });
};

const goFull = async () => {
  await openComputer();
  await press("Full screen");
  await waitFor(() => document.querySelector(".cmp-dock") ?? Promise.reject(new Error("no dock")), { timeout: 5000 });
};

/** Ada's computer in its window, over her conversation. */
export const InTheWindow: StoryObj = screen(dm, { prepare: onServer, agentScreen: true, play: openComputer });

/**
 * Full screen: the screen fills the app's window, never the display, and its head is a dock under it: Ada and what
 * she does, Atlas a press away, a line to her, Take control and the ways out.
 */
export const FullScreen: StoryObj = screen(dm, { prepare: onServer, agentScreen: true, play: goFull });

/** In control in full screen: the hand-back bar takes the dock's middle. */
export const FullScreenInControl: StoryObj = screen(dm, {
  prepare: onServer,
  agentScreen: true,
  play: async () => {
    await goFull();
    await press("Take control");
    await waitFor(
      () => document.querySelector(".cmp-dock .brw-ac__back") ?? Promise.reject(new Error("no hand-back bar")),
      { timeout: 5000 },
    );
  },
});

/** The same, in the desktop app: under its title bar, the window's buttons still there. */
export const FullScreenInTheDesktopApp: StoryObj = screen(dm, {
  prepare: onServer,
  agentScreen: true,
  desktop: {},
  play: goFull,
});
