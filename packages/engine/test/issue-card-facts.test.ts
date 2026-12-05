import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import { listIssueProjects } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error("missing");
  return v;
};
let counter = 0;

async function task(projectId: string, values: Partial<typeof schema.issues.$inferInsert> = {}) {
  const [row] = await f.db
    .insert(schema.issues)
    .values({
      orgId: f.org.id,
      number: ++counter,
      title: `Task ${counter}`,
      projectId,
      createdByType: "person",
      createdById: f.owner.id,
      ...values,
    })
    .returning();
  return must(row);
}

describe("the numbers on the cards of Tarefas (ADR 0314)", () => {
  test("a board counts its open tasks with an agent, waiting for a person and late; a company adds its boards", async () => {
    f = await setup();
    const [space] = await f.db.insert(schema.issueSpaces).values({ orgId: f.org.id, name: "Livora" }).returning();
    const spaceId = must(space).id;
    const boards = await f.db
      .insert(schema.issueProjects)
      .values([
        { orgId: f.org.id, name: "Desenvolvimento TI", spaceId },
        { orgId: f.org.id, name: "Operações", spaceId },
        { orgId: f.org.id, name: "Sem tarefas", spaceId },
      ])
      .returning();
    const [dev, ops, empty] = boards.map(must);
    // The review stage of the first board waits for a person.
    await f.db.insert(schema.issueColumns).values([
      { orgId: f.org.id, projectId: must(dev).id, stage: "todo", position: 0 },
      { orgId: f.org.id, projectId: must(dev).id, stage: "in_progress", position: 1 },
      {
        orgId: f.org.id,
        projectId: must(dev).id,
        stage: "in_review",
        name: "Teste humano",
        position: 2,
        waitsForPerson: true,
      },
      { orgId: f.org.id, projectId: must(dev).id, stage: "done", position: 3 },
    ]);
    const withAgent = await task(must(dev).id, { status: "in_progress" });
    await f.db
      .insert(schema.issueAssignees)
      .values({ orgId: f.org.id, issueId: withAgent.id, assigneeType: "agent", assigneeId: f.agent.id });
    await task(must(dev).id, { status: "in_review" });
    await task(must(dev).id, { status: "todo", dueDate: "2020-01-01" });
    await task(must(dev).id, { status: "done" });
    await task(must(dev).id, { status: "canceled" });
    await task(must(ops).id, { status: "todo" });

    const { spaces, projects } = await listIssueProjects(f.db, f.owner.id, f.org.id);
    const byName = (name: string) => must(projects.find((p) => p.name === name));
    expect(byName("Desenvolvimento TI")).toMatchObject({ open: 3, agents: 1, waiting: 1, late: 1 });
    expect(byName("Operações")).toMatchObject({ open: 1, agents: 0, waiting: 0, late: 0 });
    expect(byName("Sem tarefas")).toMatchObject({ open: 0, agents: 0, waiting: 0, late: 0 });
    expect(must(empty).id).toBe(byName("Sem tarefas").id);
    expect(must(spaces.find((s) => s.id === spaceId))).toMatchObject({
      open: 4,
      agents: 1,
      waiting: 1,
      late: 1,
      boards: 3,
    });
  });

  test("an archived board is not counted among a company's boards,", async () => {
    f = await setup();
    const [space] = await f.db.insert(schema.issueSpaces).values({ orgId: f.org.id, name: "Central" }).returning();
    const spaceId = must(space).id;
    const [live, gone] = await f.db
      .insert(schema.issueProjects)
      .values([
        { orgId: f.org.id, name: "Ativo", spaceId },
        { orgId: f.org.id, name: "Antigo", spaceId, archivedAt: new Date() },
      ])
      .returning();
    await task(must(live).id);
    expect(must(gone).archivedAt).not.toBeNull();
    const { spaces } = await listIssueProjects(f.db, f.owner.id, f.org.id);
    expect(must(spaces.find((s) => s.id === spaceId))).toMatchObject({ boards: 1, open: 1 });
  });
});
