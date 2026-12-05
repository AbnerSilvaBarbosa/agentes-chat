import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { ApiError } from "@agenteschat/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ColumnEditor } from "@/pages/BoardColumns";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { pick } from "./new-agent-flow";
import { renderApp, renderPage, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));

/** A workspace whose Em revisão waits for a person, and a card in it. */
async function scene(
  card: Parameters<ReturnType<typeof createFakeApi>["issues"]["create"]>[1] = { title: "Tela de login" },
) {
  const state = seedState();
  const api = createFakeApi(state, { seed: false });
  await api.issues.updateColumn(ORG_ID, "col-in_review", { waitsForPerson: true });
  const issue = await api.issues.create(ORG_ID, card);
  watch(api);
  return { state, api, issue };
}
const open = async (api: ReturnType<typeof createFakeApi>, number: number) => {
  await renderApp(`/org/${ORG_ID}/issues/${number}`, { api });
  await settle(8);
};
const moveToReview = (api: ReturnType<typeof createFakeApi>, id: string) =>
  api.issues.update(ORG_ID, id, { columnId: "col-in_review" });
/** The issue calls the screens make: spied on from the start, read by name (`issues.update`, `issues.create`…). */
const spies = new WeakMap<object, Record<string, { mock: { calls: unknown[][] } }>>();
const watch = (api: ReturnType<typeof createFakeApi>) => {
  spies.set(api, {
    "issues.update": spyOn(api.issues, "update"),
    "issues.create": spyOn(api.issues, "create"),
    "issues.release": spyOn(api.issues, "release"),
  });
  return api;
};
const calls = (api: ReturnType<typeof createFakeApi>, method: string) =>
  (spies.get(api)?.[method]?.mock.calls ?? []).map((args) => ({ args }));

describe("the open card's type, screen and design", () => {
  test("the type select sends the chosen type, and Sem tipo clears it", async () => {
    const { api, issue } = await scene({ title: "Tela de login", type: "feature" });
    await open(api, issue.number);
    await pick(screen().getByRole("combobox", { name: "Tipo" }), "Bug");
    expect(calls(api, "issues.update").at(-1)?.args[2]).toMatchObject({ type: "bug" });
    await pick(screen().getByRole("combobox", { name: "Tipo" }), "Sem tipo");
    expect(calls(api, "issues.update").at(-1)?.args[2]).toMatchObject({ type: null });
  });

  test("Tem tela turns on the design section: the link is saved on leaving the field, a wrong one is refused", async () => {
    const { api, issue } = await scene();
    await open(api, issue.number);
    expect(screen().queryByLabelText("Link do design")).toBeNull();
    await click(screen().getByRole("button", { name: "Tem tela" }));
    await settle(4);
    expect(calls(api, "issues.update").at(-1)?.args[2]).toEqual({ hasScreen: true });
    const field = screen().getByLabelText("Link do design") as HTMLInputElement;
    // Without a link, sending to dev would be refused: the section says so.
    expect(screen().getByText(/enviar para dev precisa dele/)).toBeTruthy();
    await type(field, "figma.com/x");
    await act(async () => fireEvent.blur(field));
    expect(screen().getByText("Cole um link que começa com https://.")).toBeTruthy();
    expect(calls(api, "issues.update").filter((c) => "designUrl" in (c.args[2] as object))).toHaveLength(0);
    await type(field, "https://www.figma.com/file/abc");
    await act(async () => fireEvent.blur(field));
    await settle(4);
    expect(calls(api, "issues.update").at(-1)?.args[2]).toEqual({ designUrl: "https://www.figma.com/file/abc" });
    // With the link in, the section says that sending to dev approves it.
    expect(screen().getByText("Enviar para dev aprova este design.")).toBeTruthy();
  });

  test("an approved design says so with its date", async () => {
    const { api, issue } = await scene({ title: "Tela", hasScreen: true, designUrl: "https://figma.com/a" });
    await api.issues.update(ORG_ID, issue.id, {});
    await moveToReview(api, issue.id);
    await open(api, issue.number);
    await click(screen().getByRole("button", { name: "Enviar para dev" }));
    await settle(6);
    expect(screen().getByText(/Design aprovado em/)).toBeTruthy();
  });
});

describe("Novo card: type and screen", () => {
  const dialog = async () => {
    const api = watch(createFakeApi(seedState()));
    await renderApp(`/org/${ORG_ID}/issues?all=1`, { api });
    await settle(8);
    return { api };
  };
  const openNew = async () => {
    const [button] = screen().getAllByRole("button", { name: /Nova tarefa/ });
    await click(button as Element);
    await settle(3);
    return screen().getByRole("dialog", { name: "Nova tarefa" });
  };

  test("a new card is a Feature without a screen unless said otherwise", async () => {
    const { api } = await dialog();
    const form = await openNew();
    await type(within(form).getByLabelText("Título"), "Ajustar o login");
    await click(within(form).getByRole("button", { name: /Criar tarefa/ }));
    await settle(6);
    expect(calls(api, "issues.create").at(-1)?.args[1]).toMatchObject({ type: "feature", hasScreen: false });
  });

  test("the chosen type and Tem tela go with the card", async () => {
    const { api } = await dialog();
    const form = await openNew();
    await type(within(form).getByLabelText("Título"), "Erro no checkout");
    await act(async () =>
      fireEvent.keyDown(within(form).getByRole("button", { name: /Tipo: Feature/ }), { key: "Enter" }),
    );
    await click(screen().getByRole("menuitemcheckbox", { name: "Bug" }));
    const screenButton = within(form).getByRole("button", { name: "Tem tela" });
    await click(screenButton);
    expect(screenButton.getAttribute("aria-pressed")).toBe("true");
    await click(within(form).getByRole("button", { name: /Criar tarefa/ }));
    await settle(6);
    expect(calls(api, "issues.create").at(-1)?.args[1]).toMatchObject({ type: "bug", hasScreen: true });
  });
});

describe("the review bar", () => {
  test("shows only on a card in a column that waits for a person", async () => {
    const { api, issue } = await scene();
    await open(api, issue.number);
    expect(screen().queryByRole("button", { name: "Enviar para dev" })).toBeNull();
    cleanup();
    await moveToReview(api, issue.id);
    await open(api, issue.number);
    expect(screen().getByRole("button", { name: "Enviar para dev" })).toBeTruthy();
    expect(screen().getByRole("button", { name: "Priorizar depois" })).toBeTruthy();
  });

  test("Enviar para dev releases with high priority and Priorizar depois with low", async () => {
    const { api, issue } = await scene();
    await moveToReview(api, issue.id);
    await open(api, issue.number);
    await click(screen().getByRole("button", { name: "Enviar para dev" }));
    await settle(6);
    expect(calls(api, "issues.release").at(-1)?.args).toEqual([ORG_ID, issue.id, "high"]);
    // It left the column that waits: the bar is gone with it.
    expect(screen().queryByRole("button", { name: "Priorizar depois" })).toBeNull();
    cleanup();
    await moveToReview(api, issue.id);
    await open(api, issue.number);
    await click(screen().getByRole("button", { name: "Priorizar depois" }));
    await settle(6);
    expect(calls(api, "issues.release").at(-1)?.args).toEqual([ORG_ID, issue.id, "low"]);
  });

  test("a refusal is said under the buttons in words", async () => {
    const { api, issue } = await scene({ title: "Tela", hasScreen: true });
    await moveToReview(api, issue.id);
    spyOn(api.issues, "release").mockRejectedValue(new ApiError(400, "issue.design_required", "Design link missing"));
    await open(api, issue.number);
    await click(screen().getByRole("button", { name: "Enviar para dev" }));
    await settle(4);
    const alert = screen().getByRole("alert");
    expect(alert.textContent).toContain("ainda não tem o link do design");
    // Still on the card, the buttons ready for another try.
    expect(screen().getByRole("button", { name: "Enviar para dev" }).hasAttribute("disabled")).toBe(false);
  });

  test("a board with no queue column says it", async () => {
    const { api, issue } = await scene();
    await moveToReview(api, issue.id);
    spyOn(api.issues, "release").mockRejectedValue(new ApiError(400, "issue.no_queue_column", "No queue column"));
    await open(api, issue.number);
    await click(screen().getByRole("button", { name: "Priorizar depois" }));
    await settle(4);
    expect(screen().getByRole("alert").textContent).toContain("não tem coluna para receber o card");
  });
});

describe("marks on the board, and the type filter", () => {
  const board = async (api: ReturnType<typeof createFakeApi>) => {
    await renderApp(`/org/${ORG_ID}/issues?all=1`, { api });
    await settle(10);
  };
  const factsOf = (title: string) => {
    const card = [...document.querySelectorAll<HTMLElement>(".issue-card")].find((c) => c.textContent?.includes(title));
    return [...(card?.querySelectorAll(".issue-card__facts > .ac-factline__fact") ?? [])].map((f) => f.textContent);
  };

  test("a card shows its type and where its screen's design stands", async () => {
    const { api } = await scene({ title: "Erro no login", type: "bug" });
    await api.issues.create(ORG_ID, { title: "Tela nova", type: "feature", hasScreen: true });
    await api.issues.create(ORG_ID, {
      title: "Tela com link",
      type: "optimization",
      hasScreen: true,
      designUrl: "https://figma.com/a",
    });
    await api.issues.create(ORG_ID, { title: "Sem tipo nenhum" });
    await board(api);
    expect(factsOf("Erro no login")).toContain("Bug");
    expect(factsOf("Tela nova")).toEqual(expect.arrayContaining(["Feature", "Tela sem design"]));
    expect(factsOf("Tela com link")).toEqual(expect.arrayContaining(["Otimização", "Tela com design"]));
    expect(factsOf("Sem tipo nenhum")).not.toContain("Bug");
    expect(factsOf("Sem tipo nenhum")).toHaveLength(1);
  });

  test("a card in Produção waits for documentation until its page exists", async () => {
    const { api } = await scene();
    await api.issues.updateColumn(ORG_ID, "col-done", { name: "Produção" });
    const pending = await api.issues.create(ORG_ID, { title: "Entregue sem doc" });
    const documented = await api.issues.create(ORG_ID, { title: "Entregue com doc" });
    await api.issues.update(ORG_ID, pending.id, { columnId: "col-done" });
    await api.issues.update(ORG_ID, documented.id, { columnId: "col-done", docPageId: "page-1" });
    await board(api);
    expect(factsOf("Entregue sem doc")).toContain("Doc pendente");
    expect(factsOf("Entregue com doc")).toContain("Doc");
    expect(factsOf("Entregue com doc")).not.toContain("Doc pendente");
  });

  test("the Tipo filter asks the list for that kind, and its × goes back to all", async () => {
    const { api } = await scene({ title: "Erro no login", type: "bug" });
    await api.issues.create(ORG_ID, { title: "Recurso novo", type: "feature" });
    const asked = spyOn(api.issues, "list");
    await board(api);
    const chip = [...document.querySelectorAll<HTMLElement>(".ac-toolbar .ac-filter__trigger")].find(
      (t) => t.textContent === "Tipo",
    ) as HTMLElement;
    await click(chip);
    await click(screen().getByRole("option", { name: "Bug" }));
    await settle(6);
    expect(asked.mock.calls.at(-1)?.[1]).toMatchObject({ type: "bug" });
    expect(document.querySelectorAll(".issue-card")).toHaveLength(1);
    await click(document.querySelector(".ac-filter--active .ac-filter__clear") as Element);
    await settle(6);
    expect(asked.mock.calls.at(-1)?.[1]).not.toHaveProperty("type");
    expect(document.querySelectorAll(".issue-card").length).toBeGreaterThan(1);
  });

  test("Sem tipo asks for the cards with none yet", async () => {
    const { api } = await scene({ title: "Erro no login", type: "bug" });
    await api.issues.create(ORG_ID, { title: "Antigo" });
    const asked = spyOn(api.issues, "list");
    await board(api);
    const chip = [...document.querySelectorAll<HTMLElement>(".ac-toolbar .ac-filter__trigger")].find(
      (t) => t.textContent === "Tipo",
    ) as HTMLElement;
    await click(chip);
    await click(screen().getByRole("option", { name: "Sem tipo" }));
    await settle(6);
    expect(asked.mock.calls.at(-1)?.[1]).toMatchObject({ type: "none" });
  });
});

describe("Precisa de design in the column editor", () => {
  test("the switch reports its column and the new value, and shows a flagged column on", async () => {
    const seen: unknown[][] = [];
    await renderPage(
      <ColumnEditor
        columns={[
          { id: "a", name: "Especificar", stage: "todo" },
          { id: "b", name: "Ready for dev", stage: "in_progress", needsDesign: true },
        ]}
        onRename={() => {}}
        onStage={() => {}}
        onMove={() => {}}
        onAdd={() => {}}
        onDelete={() => {}}
        onNeedsDesign={(id, on) => {
          seen.push([id, on]);
        }}
      />,
      { api: createFakeApi(seedState()) },
    );
    const sw = (stage: string) =>
      within(screen().getByRole("region", { name: stage })).getByRole("switch", { name: "Precisa de design" });
    expect(sw("A fazer").getAttribute("aria-checked")).toBe("false");
    expect(sw("Em andamento").getAttribute("aria-checked")).toBe("true");
    await click(sw("A fazer"));
    await click(sw("Em andamento"));
    expect(seen).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });
});
