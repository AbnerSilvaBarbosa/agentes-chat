import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { chromeFor, isFlatRoot, levelOf, soleSpaceOf } from "@/pages/issues-level";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));

/** A company with a board, and one task in it, so no empty state takes the header's button. */
async function setup() {
  const api = createFakeApi(seedState());
  const clinic = await api.issues.createSpace(ORG_ID, { name: "Clínica Teo", color: "teal" });
  // Two companies: with one the layer is hidden (ADR 0316), and these tests are about the layer.
  await api.issues.createSpace(ORG_ID, { name: "Outra empresa", color: "rose" });
  const site = await api.issues.createProject(ORG_ID, { name: "Site novo", color: "amber", spaceId: clinic.id });
  await api.issues.create(ORG_ID, { title: "Revisar a home", projectId: site.id });
  return { api, clinic, site };
}
const visit = async (api: Awaited<ReturnType<typeof setup>>["api"], search: string) => {
  await renderApp(`/org/${ORG_ID}/issues${search}`, { api });
  await settle(8);
};
/** The names of the buttons at the end of the page title's line. */
const headerActions = () =>
  [...(document.querySelector(".ac-pagehead__actions")?.querySelectorAll("button") ?? [])].map(
    (b) => b.textContent?.replace(/N$/, "").trim() || (b.getAttribute("aria-label") ?? ""),
  );
const anywhere = (name: string) => screen().queryAllByRole("button", { name: new RegExp(`^${name}`) });

describe("the sole company rule (ADR 0316)", () => {
  const a = { id: "a", archived: false };
  const b = { id: "b", archived: false };
  test("a company is the only one when no other is live; archived ones don't count", () => {
    expect(soleSpaceOf(undefined)).toBeNull();
    expect(soleSpaceOf([])).toBeNull();
    expect(soleSpaceOf([a])).toBe(a);
    expect(soleSpaceOf([a, { id: "z", archived: true }])).toBe(a);
    expect(soleSpaceOf([a, b])).toBeNull();
    expect(soleSpaceOf([{ id: "z", archived: true }])).toBeNull();
  });
  test("the root and the company's own address are flat; a board, all tasks, columns and mine are not", () => {
    expect(isFlatRoot({ sole: a })).toBe(true);
    expect(isFlatRoot({ sole: a, space: "a" })).toBe(true);
    expect(isFlatRoot({ sole: null })).toBe(false);
    expect(isFlatRoot({ sole: a, space: "other" })).toBe(false);
    expect(isFlatRoot({ sole: a, project: "p" })).toBe(false);
    expect(isFlatRoot({ sole: a, all: true })).toBe(false);
    expect(isFlatRoot({ sole: a, space: "a", columns: true })).toBe(false);
    expect(isFlatRoot({ sole: a, mine: true })).toBe(false);
  });
});

describe("the level rule", () => {
  test("levelOf reads the address: a board wins over a company, a company over all", () => {
    expect(levelOf({})).toBe("root");
    expect(levelOf({ space: "s" })).toBe("company");
    expect(levelOf({ project: "p" })).toBe("board");
    expect(levelOf({ project: "p", space: "s" })).toBe("board");
    expect(levelOf({ all: true })).toBe("all");
    expect(levelOf({ project: "none", all: true })).toBe("board");
  });

  test("chromeFor gives each level its action and filters", () => {
    expect(chromeFor("root")).toEqual({ action: "company", tools: false, filters: { space: false, board: false } });
    expect(chromeFor("company")).toEqual({ action: "board", tools: false, filters: { space: false, board: false } });
    expect(chromeFor("board").action).toBe("task");
    expect(chromeFor("all")).toEqual({ action: "task", tools: true, filters: { space: true, board: true } });
  });

  test("the search, the filters and the display choice belong to the levels that list tasks (ADR 0314)", () => {
    expect(chromeFor("root").tools).toBe(false);
    expect(chromeFor("company").tools).toBe(false);
    for (const level of ["board", "all", "mine"] as const) expect(chromeFor(level).tools).toBe(true);
  });

  test("the member's own page is a level of its own: the task action, and no assignee choice", () => {
    expect(levelOf({ mine: true })).toBe("mine");
    expect(levelOf({ mine: true, all: true })).toBe("mine");
    expect(chromeFor("mine").action).toBe("task");
    expect(chromeFor("mine").assignee).toBe(false);
    // Every other level offers the assignee choice, as before.
    for (const level of ["root", "company", "board", "all"] as const) expect(chromeFor(level).assignee).toBeUndefined();
  });

  test("the member's own page shows the Empresa and Board filters", () => {
    expect(chromeFor("mine").filters).toEqual({ space: true, board: true });
  });
});

describe("the header's action follows the level", () => {
  test("root header offers Nova empresa and no Nova tarefa", async () => {
    const { api } = await setup();
    await visit(api, "");
    expect(headerActions()).toEqual(["Nova empresa"]);
    expect(anywhere("Nova tarefa")).toHaveLength(0);
    // The button does what it says.
    await click(within(document.querySelector(".ac-pagehead__actions") as HTMLElement).getByRole("button"));
    await settle(3);
    expect(screen().getByRole("dialog", { name: "Nova empresa" })).toBeTruthy();
  });

  test("company page header offers Novo board and no Nova tarefa", async () => {
    const { api, clinic } = await setup();
    await visit(api, `?space=${clinic.id}`);
    // The company's own "…" sits beside it (ADR 0314).
    expect(headerActions()).toEqual(["Novo board", "Opções da empresa Clínica Teo"]);
    expect(anywhere("Nova tarefa")).toHaveLength(0);
    await click(
      within(document.querySelector(".ac-pagehead__actions") as HTMLElement).getByRole("button", {
        name: "Novo board",
      }),
    );
    await settle(3);
    expect(screen().getByRole("dialog", { name: "Novo board" })).toBeTruthy();
  });

  test("board header offers Nova tarefa", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    expect(headerActions()).toEqual(["Nova tarefa"]);
    await click(within(document.querySelector(".ac-pagehead__actions") as HTMLElement).getByRole("button"));
    await settle(3);
    expect(screen().getByRole("dialog", { name: "Nova tarefa" })).toBeTruthy();
  });

  test("all tasks header offers Nova tarefa", async () => {
    const { api } = await setup();
    await visit(api, "?all=1");
    expect(headerActions()).toEqual(["Nova tarefa"]);
  });

  test("the N shortcut makes a task only where tasks are shown", async () => {
    const { api } = await setup();
    await visit(api, "");
    await act(async () => fireEvent.keyDown(window, { key: "n" }));
    await settle(3);
    expect(screen().queryByRole("dialog", { name: "Nova tarefa" })).toBeNull();
  });
});

describe("an archived company", () => {
  test("an archived company's page offers no Novo board", async () => {
    const { api, clinic } = await setup();
    await api.issues.updateSpace(ORG_ID, clinic.id, { archived: true });
    await visit(api, `?space=${clinic.id}`);
    expect(headerActions()).toEqual(["Opções da empresa Clínica Teo"]);
    expect(anywhere("Novo board")).toHaveLength(0);
    // Its boards are still listed.
    expect(screen().getByText("Site novo")).toBeTruthy();
  });
});

describe("the header and the N shortcut by who may post", () => {
  const pressN = async () => {
    await act(async () => fireEvent.keyDown(window, { key: "n" }));
    await settle(3);
  };
  /** The same workspace, seen by a member who may read but not create tasks. */
  const readOnly = async () => {
    const state = seedState();
    const org = state.me?.organizations[0];
    if (org) {
      org.role = "member";
      org.permissions = ["read"];
    }
    const api = createFakeApi(state);
    const clinic = await api.issues.createSpace(ORG_ID, { name: "Clínica Teo", color: "teal" });
    const site = await api.issues.createProject(ORG_ID, { name: "Site novo", color: "amber", spaceId: clinic.id });
    await api.issues.create(ORG_ID, { title: "Revisar a home", projectId: site.id });
    return { api, clinic, site };
  };

  test("the N shortcut makes a task in a board and in all tasks", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    await pressN();
    expect(screen().getByRole("dialog", { name: "Nova tarefa" })).toBeTruthy();
    cleanup();
    await visit(api, "?all=1");
    await pressN();
    expect(screen().getByRole("dialog", { name: "Nova tarefa" })).toBeTruthy();
  });

  test("a member without permission to create tasks is offered no Nova empresa, Novo board or N", async () => {
    const { api, clinic, site } = await readOnly();
    await visit(api, "");
    expect(headerActions()).toEqual([]);
    expect(anywhere("Nova empresa")).toHaveLength(0);
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    expect(headerActions()).toEqual([]);
    expect(anywhere("Novo board")).toHaveLength(0);
    cleanup();
    await visit(api, `?project=${site.id}`);
    expect(anywhere("Nova tarefa")).toHaveLength(0);
    await pressN();
    expect(screen().queryByRole("dialog", { name: "Nova tarefa" })).toBeNull();
  });
});

/** The toolbar's select triggers, by their words. */
const triggers = () =>
  [...document.querySelectorAll<HTMLElement>(".ac-toolbar .ac-filter__trigger")].map((t) => t.textContent ?? "");
const has = (word: string) => triggers().some((t) => t.startsWith(word));

describe("the filters follow the level", () => {
  test("root and company page show no Empresa or Board filter", async () => {
    const { api, clinic } = await setup();
    await visit(api, "");
    expect(has("Empresa")).toBe(false);
    expect(has("Board")).toBe(false);
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    expect(has("Empresa")).toBe(false);
    expect(has("Board")).toBe(false);
  });

  test("inside a board no Empresa or Board filter", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    // The toolbar is there, with the filters that read the board's own tasks.
    expect(screen().getByRole("button", { name: /^Filtro/ })).toBeTruthy();
    expect(has("Empresa")).toBe(false);
    expect(has("Board")).toBe(false);
  });

  test("all tasks shows the Empresa and Board filters", async () => {
    const { api } = await setup();
    await visit(api, "?all=1");
    expect(has("Empresa")).toBe(true);
    expect(has("Board")).toBe(true);
    // And they work: picking the company narrows the page to it.
    const chip = [...document.querySelectorAll<HTMLElement>(".ac-toolbar .ac-filter__trigger")].find((t) =>
      t.textContent?.startsWith("Empresa"),
    ) as HTMLElement;
    await click(chip);
    await settle(3);
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) =>
      o.textContent?.includes("Clínica Teo"),
    ) as HTMLElement;
    await click(option);
    await settle(6);
    // Picking the company opens its page: its boards, with the path and no select left in the toolbar.
    expect(screen().getByRole("navigation", { name: "Caminho" }).textContent).toContain("Clínica Teo");
    expect(has("Empresa")).toBe(false);
  });
});

describe("the toolbar belongs to the levels that list tasks (ADR 0314)", () => {
  const toolbar = () => document.querySelector(".ac-toolbar");
  const searchBox = () => screen().queryAllByPlaceholderText("Buscar tarefas");

  test("the companies' list and a company's boards have no search, filter or display choice", async () => {
    const { api, clinic } = await setup();
    await visit(api, "");
    expect(searchBox()).toHaveLength(0);
    expect(anywhere("Filtro")).toHaveLength(0);
    expect(anywhere("Quadro")).toHaveLength(0);
    expect(toolbar()).toBeNull();
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    expect(searchBox()).toHaveLength(0);
    expect(anywhere("Filtro")).toHaveLength(0);
    expect(toolbar()).toBeNull();
  });

  test("a board and all the tasks keep them", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    expect(searchBox()).toHaveLength(1);
    expect(anywhere("Filtro")).toHaveLength(1);
    cleanup();
    await visit(api, "?all=1");
    expect(searchBox()).toHaveLength(1);
  });

  const openMenu = async (name: string) => {
    const trigger = screen().getByRole("button", { name });
    trigger.focus();
    await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
    await settle(3);
  };

  test("a company is changed from its page header and from its card", async () => {
    const { api, clinic } = await setup();
    await visit(api, "");
    await openMenu("Opções da empresa Clínica Teo");
    await click(screen().getByRole("menuitem", { name: "Editar empresa" }));
    await settle(3);
    expect(screen().getByRole("dialog", { name: "Editar empresa" })).toBeTruthy();
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    await openMenu("Opções da empresa Clínica Teo");
    await click(screen().getByRole("menuitem", { name: "Editar empresa" }));
    await settle(3);
    expect(screen().getByRole("dialog", { name: "Editar empresa" })).toBeTruthy();
  });
});

describe("a workspace with one company hides the layer (ADR 0316)", () => {
  /** One company with a board, and a board in no company. */
  async function one() {
    const api = createFakeApi(seedState());
    const mbs = await api.issues.createSpace(ORG_ID, { name: "MBS", color: "teal" });
    const dev = await api.issues.createProject(ORG_ID, { name: "Desenvolvimento TI", color: "amber", spaceId: mbs.id });
    await api.issues.createProject(ORG_ID, { name: "Entregas", color: "rose" });
    await api.issues.create(ORG_ID, { title: "Revisar a home", projectId: dev.id });
    return { api, mbs, dev };
  }
  const cards = () =>
    [...document.querySelectorAll(".space-boards__grid .space-board")].map((c) => c.textContent ?? "");

  test("Tarefas opens on the boards, the company's and the loose ones, with no company card", async () => {
    const { api } = await one();
    await visit(api, "");
    expect(document.querySelector(".ac-pagehead__title")?.textContent).toContain("Tarefas");
    expect(document.querySelector(".ac-pagehead__title")?.textContent).not.toContain("MBS");
    const names = cards().join("|");
    expect(names).toContain("Desenvolvimento TI");
    expect(names).toContain("Entregas");
    expect(cards().some((c) => c.startsWith("MBS"))).toBe(false);
    // No path above the boards, and the header makes boards, not companies.
    expect(screen().queryByRole("navigation", { name: "Caminho" })).toBeNull();
    expect(headerActions()).toContain("Novo board");
    expect(headerActions()).not.toContain("Nova empresa");
    // The company's Painel stays one click away.
    expect(screen().getByRole("tab", { name: /Painel/ })).toBeTruthy();
  });

  test("a board opened from there has Tarefas and the board in its path, never the company", async () => {
    const { api, dev } = await one();
    await visit(api, `?project=${dev.id}`);
    const path = screen().getByRole("navigation", { name: "Caminho" }).textContent ?? "";
    expect(path).toContain("Tarefas");
    expect(path).toContain("Desenvolvimento TI");
    expect(path).not.toContain("MBS");
  });

  test("the company's old address opens the same page", async () => {
    const { api, mbs } = await one();
    await visit(api, `?space=${mbs.id}`);
    expect(document.querySelector(".ac-pagehead__title")?.textContent).not.toContain("MBS");
    expect(screen().queryByRole("navigation", { name: "Caminho" })).toBeNull();
    expect(cards().join("|")).toContain("Entregas");
  });

  test("a second company brings the layer back; an archived one does not count", async () => {
    const { api } = await one();
    const other = await api.issues.createSpace(ORG_ID, { name: "Outra", color: "rose" });
    await visit(api, "");
    expect(headerActions()).toContain("Nova empresa");
    expect(cards().some((c) => c.startsWith("MBS"))).toBe(true);
    cleanup();
    await api.issues.updateSpace(ORG_ID, other.id, { archived: true });
    await visit(api, "");
    expect(headerActions()).not.toContain("Nova empresa");
  });
});
