import { expect, test } from "bun:test";
import { WALLPAPER_LIFT } from "@agenteschat/ui/sky/wallpaper";
import { cardMaterial, incomingFill } from "../../src/features/chat/logic";
import { appColors } from "../../src/ui/palette";

// ADR 0259, addendum of 2026-12-14: one material for a turn, the bubbles' own.

test("a card in a message is someone else's bubble's gray, with no line, in both themes", () => {
  for (const scheme of ["light", "dark"] as const) {
    const colors = appColors(scheme);
    const card = cardMaterial(true, colors, scheme);
    expect([scheme, card.fill]).toEqual([scheme, incomingFill(colors, scheme)]);
    expect([scheme, card.line]).toEqual([scheme, false]);
    // What it holds stands on wells of the page's color, never on a second gray.
    expect([scheme, card.well]).toEqual([scheme, colors.bg]);
    expect([scheme, card.well === card.fill]).toEqual([scheme, false]);
  }
  expect(cardMaterial(true, appColors("light"), "light").fill).toBe("#f2f2f5");
  expect(cardMaterial(true, appColors("dark"), "dark").fill).toBe("#242423");
});

test("over a background a message's card is lifted as the bubbles are", () => {
  for (const scheme of ["light", "dark"] as const)
    expect(cardMaterial(true, appColors(scheme), scheme, true).fill).toBe(WALLPAPER_LIFT[scheme]);
});

test("away from a message a card stays the app's raised card, its wells the sunken gray", () => {
  for (const scheme of ["light", "dark"] as const) {
    const colors = appColors(scheme);
    expect(cardMaterial(false, colors, scheme)).toEqual({ fill: colors.raised, well: colors.sunken, line: true });
  }
});
