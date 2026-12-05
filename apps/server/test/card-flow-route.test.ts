import { afterEach, beforeEach, expect, test } from "bun:test";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ reply: () => ({ chunks: ["ok"] }) });
});
afterEach(() => t.close());

type Column = { id: string; name: string | null; projectId: string | null; needsDesign: boolean };
type Card = {
  id: string;
  type: string | null;
  hasScreen: boolean;
  designUrl: string | null;
  designApprovedAt: string | null;
  designApprovedBy: string | null;
  docPageId: string | null;
  priority: string;
  columnId: string | null;
};

async function setup() {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  const board = (await (await api("/issue-projects", { json: { name: "Dev" } })).json()) as { id: string };
  const made = await api("/issue-columns", {
    json: { name: "Ready for dev", stage: "todo", projectId: board.id },
  });
  const ready = ((await made.json()) as { columns: Column[] }).columns.find(
    (c) => c.name === "Ready for dev" && c.projectId === board.id,
  );
  if (!ready) throw new Error("no column");
  const flagged = await api(`/issue-columns/${ready.id}`, {
    method: "PATCH",
    json: { needsDesign: true, projectId: board.id },
  });
  expect(flagged.status).toBe(200);
  return { api, board, ready };
}

test("a card is made and changed with its type, screen and design link, and read back with them", async () => {
  const { api, board } = await setup();
  const made = await api("/issues", {
    json: {
      title: "Login",
      type: "feature",
      hasScreen: true,
      designUrl: "https://design.example/login",
      projectId: board.id,
    },
  });
  expect(made.status).toBe(201);
  const card = (await made.json()) as Card;
  expect(card).toMatchObject({ type: "feature", hasScreen: true, designUrl: "https://design.example/login" });
  expect(card.designApprovedAt).toBeNull();

  const patched = await api(`/issues/${card.id}`, { method: "PATCH", json: { type: "bug", designUrl: "" } });
  expect(await patched.json()).toMatchObject({ type: "bug", designUrl: null });
  expect((await api(`/issues/${card.id}`, { method: "PATCH", json: { type: "idea" } })).status).toBe(400);

  const list = async (query: string) =>
    ((await (await api(`/issues${query}`)).json()) as { issues: Card[] }).issues.map((i) => i.id);
  expect(await list("?type=bug")).toEqual([card.id]);
  expect(await list("?type=feature")).toEqual([]);
  expect(await list("?type=none")).toEqual([]);
  expect(await list("?docPending=1")).toEqual([]);
});

test("the design gate answers 400 with what is missing, and release approves, prioritizes and moves", async () => {
  const { api, board, ready } = await setup();
  const made = await api("/issues", { json: { title: "Tela", type: "feature", hasScreen: true, projectId: board.id } });
  const card = (await made.json()) as Card;

  const gate = await api(`/issues/${card.id}`, { method: "PATCH", json: { columnId: ready.id } });
  expect(gate.status).toBe(400);
  expect(JSON.stringify(await gate.json())).toContain("design link");

  const noLink = await api(`/issues/${card.id}/release`, { json: { priority: "high" } });
  expect(noLink.status).toBe(400);
  expect((await api(`/issues/${card.id}/release`, { json: { priority: "normal" } })).status).toBe(400);

  await api(`/issues/${card.id}`, { method: "PATCH", json: { designUrl: "https://design.example/tela" } });
  const released = await api(`/issues/${card.id}/release`, { json: { priority: "high" } });
  expect(released.status).toBe(200);
  const out = (await released.json()) as Card;
  expect(out).toMatchObject({ priority: "high", columnId: ready.id });
  expect(out.designApprovedAt).not.toBeNull();
  expect(out.designApprovedBy).not.toBeNull();
});

test("a column carries needsDesign in its listing", async () => {
  const { api, board, ready } = await setup();
  const read = (await (await api(`/issue-columns?projectId=${board.id}`)).json()) as { columns: Column[] };
  expect(read.columns.filter((c) => c.needsDesign).map((c) => c.id)).toEqual([ready.id]);
});
