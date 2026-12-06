import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const SPEC = "Resumo.\n\n## Spec\n\nO que muda.\n\n## Design\n\nLink do Doop.\n\n## Testes\n\nUm por requisito.";

async function open(card: Parameters<ReturnType<typeof createFakeApi>["issues"]["create"]>[1]) {
  const api = createFakeApi(seedState(), { seed: false });
  const issue = await api.issues.create(ORG_ID, card);
  await renderApp(`/org/${ORG_ID}/issues/${issue.number}`, { api });
  await settle(8);
  await act(async () => fireEvent.mouseDown(screen().getByRole("tab", { name: "Spec" }), { button: 0 }));
  await settle(4);
  return { api, issue };
}

describe("the card's Spec tab (ADR 0315)", () => {
  test("a card with no spec says so", async () => {
    await open({ title: "Sem spec" });
    expect(screen().getByText("Ainda sem spec. Quem especifica o card escreve aqui.")).toBeTruthy();
    expect(screen().queryByRole("navigation", { name: "Seções da spec" })).toBeNull();
  });

  test("the spec shows by sections, with an index that has one button for each", async () => {
    await open({ title: "Com spec", spec: SPEC });
    const index = screen().getByRole("navigation", { name: "Seções da spec" });
    expect([...index.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Spec", "Design", "Testes"]);
    expect(screen().getByText("Resumo.")).toBeTruthy();
    expect(screen().getByText("O que muda.")).toBeTruthy();
    expect(screen().getByRole("heading", { name: "Design" })).toBeTruthy();
    expect(screen().getByText("Link do Doop.")).toBeTruthy();
  });

  test("an index button scrolls to its section", async () => {
    const { issue } = await open({ title: "Com spec", spec: SPEC });
    const target = document.getElementById(`spec-${issue.id}-design`) as HTMLElement;
    expect(target).toBeTruthy();
    let scrolled = 0;
    target.scrollIntoView = () => {
      scrolled += 1;
    };
    const index = screen().getByRole("navigation", { name: "Seções da spec" });
    await click([...index.querySelectorAll("button")].find((b) => b.textContent === "Design") as Element);
    expect(scrolled).toBe(1);
  });

  test("a spec with a single section has no index", async () => {
    await open({ title: "Curta", spec: "## Spec\n\nSó isto." });
    expect(screen().queryByRole("navigation", { name: "Seções da spec" })).toBeNull();
    expect(screen().getByText("Só isto.")).toBeTruthy();
  });

  test("editing it in place saves the whole text and shows it", async () => {
    const { api, issue } = await open({ title: "Sem spec" });
    await click(screen().getByRole("button", { name: "Editar a spec" }));
    const field = screen().getByRole("textbox", { name: "Spec" });
    await act(async () => fireEvent.change(field, { target: { value: "## Spec\n\nNova.\n\n## Testes\n\nUm." } }));
    await act(async () => fireEvent.blur(field));
    await settle(8);
    const saved = await api.issues.get(ORG_ID, issue.number);
    expect(saved.spec).toBe("## Spec\n\nNova.\n\n## Testes\n\nUm.");
    expect(saved.hasSpec).toBe(true);
    expect(screen().getByText("Nova.")).toBeTruthy();
  });

  test("a list carries the marker, not the text", async () => {
    const api = createFakeApi(seedState(), { seed: false });
    await api.issues.create(ORG_ID, { title: "Com spec", spec: SPEC });
    const [listed] = await api.issues.list(ORG_ID);
    expect(listed?.hasSpec).toBe(true);
    expect(listed?.spec).toBe("");
  });
});
