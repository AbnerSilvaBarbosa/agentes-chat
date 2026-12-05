import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { cleanup, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

/** A company with two boards: one busy (an agent's task, a late one, a plain one), one with nothing open. */
async function setup() {
  const api = createFakeApi(seedState());
  const clinic = await api.issues.createSpace(ORG_ID, { name: "Clínica Teo", color: "teal" });
  const site = await api.issues.createProject(ORG_ID, { name: "Site novo", color: "amber", spaceId: clinic.id });
  await api.issues.createProject(ORG_ID, { name: "Quieto", color: "teal", spaceId: clinic.id });
  await api.issues.create(ORG_ID, {
    title: "Com agente",
    projectId: site.id,
    assignees: [{ type: "agent", id: "agent-1" }],
  });
  await api.issues.create(ORG_ID, { title: "Atrasada", projectId: site.id, dueDate: "2020-01-01" });
  await api.issues.create(ORG_ID, { title: "Simples", projectId: site.id });
  await api.issues.createSpace(ORG_ID, { name: "Padaria Lia", color: "amber" });
  return { api, clinic, site };
}
const visit = async (api: Awaited<ReturnType<typeof setup>>["api"], search: string) => {
  await renderApp(`/org/${ORG_ID}/issues${search}`, { api });
  await settle(8);
};
const card = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".space-board")].find((c) =>
    c.querySelector(".space-board__name")?.textContent?.startsWith(name),
  ) as HTMLElement;
const facts = (el: HTMLElement) => [...el.querySelectorAll(".space-board__facts li")].map((li) => li.textContent);

describe("the cards of companies and boards (ADR 0314)", () => {
  test("a company's card says its numbers, leaves out the zeros and tells how many boards it has", async () => {
    const { api } = await setup();
    await visit(api, "");
    expect(facts(card("Clínica Teo"))).toEqual(["3 tarefas abertas", "1 com agente", "1 atrasada"]);
    expect(card("Clínica Teo").querySelector(".space-board__boards")?.textContent).toBe("2 boards");
    expect(card("Clínica Teo").querySelector(".space-board__late")?.textContent).toBe("1 atrasada");
  });

  test("a company with nothing open says so", async () => {
    const { api } = await setup();
    await visit(api, "");
    expect(facts(card("Padaria Lia"))).toEqual(["Nada em aberto"]);
  });

  test("a board's card says the same numbers, without a count of boards", async () => {
    const { api, clinic } = await setup();
    await visit(api, `?space=${clinic.id}`);
    expect(facts(card("Site novo"))).toEqual(["3 tarefas abertas", "1 com agente", "1 atrasada"]);
    expect(card("Site novo").querySelector(".space-board__boards")).toBeNull();
    expect(facts(card("Quieto"))).toEqual(["Nada em aberto"]);
  });

  test("every card has its own options button, in view without hovering", async () => {
    const { api } = await setup();
    await visit(api, "");
    for (const name of ["Clínica Teo", "Padaria Lia"]) {
      expect(screen().getByRole("button", { name: `Opções da empresa ${name}` })).toBeTruthy();
    }
    // The options sit beside the card's button, never inside it (a button holds no button).
    const wrap = card("Clínica Teo").closest(".space-board-wrap") as HTMLElement;
    expect(within(card("Clínica Teo")).queryByRole("button")).toBeNull();
    expect(wrap.querySelector(":scope > button[aria-label^='Opções']")).toBeTruthy();
  });
});
