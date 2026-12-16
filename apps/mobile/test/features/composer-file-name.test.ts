import { describe, expect, test } from "bun:test";
import { cutShape, nameShape } from "@agenteschat/ui/file-name";
import { cutGuess, nameLetters, nameText } from "../../src/features/files/logic";

/** The break the eye doesn't see, the space and the hyphen that never part, as `nameText` writes them. */
const BREAK = "\u200b";
const NBSP = "\u00a0";
const NB_HYPHEN = "\u2011";

describe("a waiting file's name, as the field's card draws it", () => {
  test("whole: its head may part after a _ or a ., its last word never leaves the extension", () => {
    expect(nameText(nameShape("A era dos agentes de IA começou_1080p_leve.mp4"))).toBe(
      `A era dos agentes de IA começou_${BREAK}1080p_${BREAK}leve.mp4`,
    );
    expect(nameText(nameShape("relatório final-v2.pdf"))).toBe(`relatório final-${BREAK}v2.pdf`);
    expect(nameText(nameShape("v1.2.zip"))).toBe("v1.2.zip");
    expect(nameText(nameShape("notas.txt"))).toBe("notas.txt");
  });

  test("cut: its start may part, its end with the extension stays in one piece, its spaces and hyphens included", () => {
    expect(nameText(cutShape("Proposta comercial final draft.pdf", 20))).toBe(
      `Proposta come${BREAK}…l${NBSP}draft.pdf`,
    );
    expect(nameText(cutShape("contrato-de-prestacao-de-servicos.pdf", 28))).toBe(
      `contrato-de-presta${BREAK}…e${NB_HYPHEN}servicos.pdf`,
    );
    // Only the "…" and the extension left.
    expect(nameText(cutShape("Proposta.pdf", 0))).toBe("….pdf");
  });

  test("a line's letters are counted without the breaks nobody sees", () => {
    expect(nameLetters(`começou_${BREAK}1080p_${BREAK}`)).toBe(14);
    expect(nameLetters("🎬🎬.mov")).toBe(6);
  });

  test("a cut is first sized from the letters the whole name held in its lines, leaving room for … and the extension", () => {
    const name = "A era dos agentes de IA começou_1080p_leve.mp4";
    // 40 letters held: 40 less ".mp4" and two more (the "…", a line broken elsewhere).
    expect(cutGuess(name, 40)).toBe(34);
    // Never more than a cut can keep (one letter fewer than the name has before its extension).
    expect(cutGuess(name, 100)).toBe(41);
    expect(cutGuess("a.pdf", 3)).toBe(0);
  });
});
