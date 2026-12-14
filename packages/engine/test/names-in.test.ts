import { describe, expect, test } from "bun:test";
import { type Nameable, namedAt, namesIn } from "../src/names-in";

const uma: Nameable = { id: "uma", label: "@uma", agent: true, keys: ["uma", "uma"] };
const theo: Nameable = { id: "theo", label: "@theo", agent: true, keys: ["theo", "theo"] };
const bruna: Nameable = { id: "bruna", label: "Bruna", agent: false, keys: ["bruna", ""] };
const all = [uma, theo, bruna];
const ids = (body: string) => namesIn(body, all, null).map((n) => n.id);

describe("namesIn: a name that is also an everyday word", () => {
  test("the article names nobody", () => {
    expect(ids("mano, faz uma coisa pra mim")).toEqual([]);
    expect(ids("Uma coisa: o deploy caiu")).toEqual([]);
    expect(ids("me manda uma planilha?")).toEqual([]);
    expect(ids("quero uma!")).toEqual([]);
    expect(ids("FAZ UMA COISA AI")).toEqual([]);
  });

  test("written as a name, it names the agent", () => {
    expect(ids("@uma olha isso")).toEqual(["uma"]);
    expect(ids("uma, faz isso")).toEqual(["uma"]);
    expect(ids("Uma, me ajuda aqui")).toEqual(["uma"]);
    expect(ids("oi uma!")).toEqual(["uma"]);
    expect(ids("valeu, uma")).toEqual(["uma"]);
    expect(ids("fala com a Uma sobre o relatório")).toEqual(["uma"]);
    expect(ids("uma?")).toEqual(["uma"]);
  });

  test("other names still count anywhere, any case", () => {
    expect(ids("boa noite BRÚNA")).toEqual(["bruna"]);
    expect(ids("mano, pede pro theo fazer uma coisa")).toEqual(["theo"]);
  });

  test("names in a row read the same way", () => {
    const row = (body: string) => namedAt(body, [uma, theo]).flatMap((w) => (w.id ? [w.id] : []));
    expect(row("theo faz uma")).toEqual(["theo"]);
    expect(row("Theo e Uma, vejam isso")).toEqual(["theo", "uma"]);
  });
});
