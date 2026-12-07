import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const click = (el: Element) => act(async () => fireEvent.click(el));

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
  await renderApp(`/org/${ORG_ID}/issues${search}`, { api, reload: true });
  await settle(10);
};
const title = () => document.querySelector(".ac-pagehead__title")?.textContent?.trim();
const kept = () => {
  const key = Object.keys(window.localStorage).find((k) => k.startsWith("tasks.place."));
  return key ? JSON.parse(window.localStorage.getItem(key) as string) : null;
};
/** Leaves the page and comes back the way the sidebar does: no place in the address. */
const reopen = async (api: Awaited<ReturnType<typeof setup>>["api"]) => {
  cleanup();
  await visit(api, "");
};

describe("Tarefas opens where the person was (ADR 0314)", () => {
  test("a board comes back after leaving, and so does a company", async () => {
    const { api, clinic, site } = await setup();
    await visit(api, `?project=${site.id}`);
    expect(kept()).toEqual({ project: site.id });
    await reopen(api);
    expect(title()).toContain("Site novo");
    expect(document.querySelector(".issues-board, .ac-table, [data-card]")).toBeTruthy();
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    await reopen(api);
    expect(title()).toContain("Clínica Teo");
    expect(screen().getByRole("tab", { name: "Boards" })).toBeTruthy();
  });

  test("a company's Painel tab comes back too", async () => {
    const { api, clinic } = await setup();
    await visit(api, `?space=${clinic.id}&tab=painel`);
    expect(kept()).toEqual({ space: clinic.id, tab: "painel" });
    await reopen(api);
    expect(screen().getByRole("tab", { name: "Painel", selected: true })).toBeTruthy();
  });

  test("with nothing kept it opens on the companies, as before", async () => {
    const { api } = await setup();
    await visit(api, "");
    expect(title()).toBe("Tarefas");
    expect(screen().getByRole("button", { name: /^Clínica Teo/ })).toBeTruthy();
    expect(kept()).toBeNull();
  });

  test("a link with its own address is never replaced, and a task link on the companies keeps the place", async () => {
    const { api, clinic, site } = await setup();
    await visit(api, `?project=${site.id}`);
    cleanup();
    await visit(api, `?space=${clinic.id}`);
    expect(title()).toContain("Clínica Teo");
    expect(kept()).toEqual({ space: clinic.id });
    cleanup();
    await visit(api, `?project=${site.id}`);
    cleanup();
    await visit(api, "?open=1");
    expect(kept()).toEqual({ project: site.id });
  });

  test("the path's Tarefas goes up to the companies and stays there until the person goes elsewhere", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    const path = screen().getByRole("navigation", { name: "Caminho" });
    await click(within(path).getByRole("link", { name: "Tarefas" }));
    await settle(8);
    expect(title()).toBe("Tarefas");
    expect(kept()).toBeNull();
    await reopen(api);
    expect(title()).toBe("Tarefas");
  });

  test("a board that is gone opens the companies, without an error, and is forgotten", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    cleanup();
    await api.issues.deleteProject(ORG_ID, site.id);
    await visit(api, "");
    expect(title()).toBe("Tarefas");
    expect(screen().queryByRole("alert")).toBeNull();
    expect(kept()).toBeNull();
  });

  test("an archived board opens the companies too", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    cleanup();
    await api.issues.updateProject(ORG_ID, site.id, { archived: true });
    await visit(api, "");
    expect(title()).toBe("Tarefas");
  });

  test("a store that is blocked leaves Tarefas working on the companies", async () => {
    const { api } = await setup();
    const real = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      await visit(api, "");
      expect(title()).toBe("Tarefas");
      expect(screen().getByRole("button", { name: /^Clínica Teo/ })).toBeTruthy();
    } finally {
      if (real) Object.defineProperty(window, "localStorage", real);
    }
  });

  test("the member's own page does not take part", async () => {
    const { api, site } = await setup();
    await visit(api, `?project=${site.id}`);
    cleanup();
    await renderApp(`/org/${ORG_ID}/my-tasks`, { api, reload: true });
    await settle(8);
    expect(title()).not.toContain("Site novo");
    expect(kept()).toEqual({ project: site.id });
  });
});
