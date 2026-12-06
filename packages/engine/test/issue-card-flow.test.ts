import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import {
  applyColumnTemplate,
  createColumnTemplate,
  createIssue,
  createIssueProject,
  ForbiddenError,
  type IssueView,
  listIssueColumns,
  listIssues,
  releaseIssue,
  saveColumnTemplate,
  setColumnNeedsDesign,
  updateIssue,
  ValidationError,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error("missing");
  return v;
};
const rejection = async (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );
const URL_OK = "https://design.example/cards/1";

/** A board with the development pipeline: a person's review, the queue that needs a design, QA and production. */
async function board() {
  const deps = { db: f.db, pubsub: f.pubsub };
  const set = await createColumnTemplate(deps, f.owner.id, f.org.id, {
    name: "Flow",
    columns: [
      { name: "Especificar", stage: "todo" },
      { name: "Especificado", stage: "todo", waitsForPerson: true },
      { name: "Ready for dev", stage: "todo", needsDesign: true },
      { name: "Em desenvolvimento", stage: "in_progress" },
      { name: "Revisao QA", stage: "in_review" },
      { name: "Concluído", stage: "done" },
      { name: "Produção", stage: "done" },
    ],
  });
  const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Dev" });
  const columns = (await applyColumnTemplate(deps, f.owner.id, f.org.id, project.id, set.id)).filter(
    (c) => c.projectId === project.id,
  );
  const col = (name: string) => must(columns.find((c) => c.name === name)).id;
  return { deps, project, col };
}

const person = () => ({ type: "person" as const, userId: f.owner.id });
const agent = () => ({ type: "agent" as const, agentId: f.agent.id, channelId: f.general.id });

async function card(deps: { db: Fixture["db"]; pubsub: Fixture["pubsub"] }, projectId: string, extra = {}) {
  return createIssue(deps, person(), f.org.id, { title: "Card", projectId, ...extra });
}

describe("type, screen and design on a card", () => {
  test("they are stored and shown; a bad kind or a link that is not https is refused", async () => {
    f = await setup();
    const { deps, project } = await board();
    const made = await card(deps, project.id, { type: "bug", hasScreen: true, designUrl: URL_OK });
    expect(made).toMatchObject({
      type: "bug",
      hasScreen: true,
      designUrl: URL_OK,
      designApprovedAt: null,
      docPageId: null,
    });
    const old = await card(deps, project.id);
    expect(old).toMatchObject({ type: null, hasScreen: false, designUrl: null });
    const changed = await updateIssue(deps, person(), f.org.id, old.id, { type: "feature", hasScreen: true });
    expect(changed).toMatchObject({ type: "feature", hasScreen: true });
    expect((await updateIssue(deps, person(), f.org.id, old.id, { type: null })).type).toBeNull();
    expect(await rejection(updateIssue(deps, person(), f.org.id, old.id, { type: "idea" as never }))).toBeInstanceOf(
      ValidationError,
    );
    expect(
      await rejection(updateIssue(deps, person(), f.org.id, old.id, { designUrl: "http://x.test" })),
    ).toBeInstanceOf(ValidationError);
  });

  test("a documentation page must be one of the workspace's", async () => {
    f = await setup();
    const { deps, project } = await board();
    const c = await card(deps, project.id);
    expect(
      await rejection(updateIssue(deps, person(), f.org.id, c.id, { docPageId: crypto.randomUUID() })),
    ).toBeInstanceOf(ValidationError);
    const [page] = await f.db
      .insert(schema.wikiPages)
      .values({
        orgId: f.org.id,
        slug: "doc",
        title: "Doc",
        createdByType: "person",
        createdById: f.owner.id,
        updatedByType: "person",
        updatedById: f.owner.id,
      })
      .returning();
    const linked = await updateIssue(deps, person(), f.org.id, c.id, { docPageId: must(page).id });
    expect(linked.docPageId).toBe(must(page).id);
  });
});

describe("the design gate", () => {
  test("a card with a screen cannot reach the column that needs a design without an approved one, whoever moves it", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const c = await card(deps, project.id, { hasScreen: true });
    for (const actor of [person(), agent()]) {
      const e = await rejection(updateIssue(deps, actor, f.org.id, c.id, { columnId: col("Ready for dev") }));
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).message).toContain("design link");
      expect((e as ValidationError).message).toContain("approval");
    }
    // A link alone is not an approval: an agent's move is refused still.
    await updateIssue(deps, person(), f.org.id, c.id, { designUrl: URL_OK });
    const e = await rejection(updateIssue(deps, agent(), f.org.id, c.id, { columnId: col("Ready for dev") }));
    expect((e as ValidationError).message).toContain("approval");
    expect((e as ValidationError).message).not.toContain("design link");
  });

  test("a person who moves a card with a design link there approves it, and the move records who", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const c = await card(deps, project.id, { hasScreen: true, designUrl: URL_OK });
    expect(c.designApprovedAt).toBeNull();
    const moved = await updateIssue(deps, person(), f.org.id, c.id, { columnId: col("Ready for dev") });
    expect(moved.columnId).toBe(col("Ready for dev"));
    expect(moved.designApprovedAt).not.toBeNull();
    expect(moved.designApprovedBy).toBe(f.owner.id);
    const events = await f.db.select().from(schema.issueActivity).where(eq(schema.issueActivity.issueId, c.id));
    expect(events.filter((x) => x.event === "design_approved")).toHaveLength(1);
  });

  test("an agent's move is never the approval, and a person's with no link is refused", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const withLink = await card(deps, project.id, { hasScreen: true, designUrl: URL_OK });
    const e = await rejection(updateIssue(deps, agent(), f.org.id, withLink.id, { columnId: col("Ready for dev") }));
    expect(e).toBeInstanceOf(ValidationError);
    const noLink = await card(deps, project.id, { hasScreen: true });
    const e2 = await rejection(updateIssue(deps, person(), f.org.id, noLink.id, { columnId: col("Ready for dev") }));
    expect((e2 as ValidationError).message).toContain("design link");
  });

  test("a card with no screen passes, and so does any other column", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const plain = await card(deps, project.id);
    expect((await updateIssue(deps, agent(), f.org.id, plain.id, { columnId: col("Ready for dev") })).columnId).toBe(
      col("Ready for dev"),
    );
    const screen = await card(deps, project.id, { hasScreen: true });
    expect((await updateIssue(deps, agent(), f.org.id, screen.id, { columnId: col("Especificado") })).columnId).toBe(
      col("Especificado"),
    );
  });

  test("a card born in that column is held to it too", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const e = await rejection(card(deps, project.id, { hasScreen: true, columnId: col("Ready for dev") }));
    expect(e).toBeInstanceOf(ValidationError);
  });

  test("no tool path approves: a patch has no way to set the approval, and a new link takes it back", async () => {
    f = await setup();
    const { deps, project } = await board();
    const c = await card(deps, project.id, { hasScreen: true, designUrl: URL_OK });
    const approved = await releaseIssue(deps, person(), f.org.id, c.id, { priority: "high" });
    expect(approved.designApprovedAt).not.toBeNull();
    const again = await updateIssue(deps, person(), f.org.id, c.id, { designUrl: "https://design.example/v2" });
    expect(again.designApprovedAt).toBeNull();
    expect(again.designApprovedBy).toBeNull();
  });
});

describe("a column that needs a design", () => {
  test("it is set and cleared per board without touching the workspace's set, and a set carries it", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Site" });
    const base = await listIssueColumns(f.db, f.owner.id, f.org.id, null);
    expect(base.every((c) => !c.needsDesign)).toBe(true);
    const first = must(base[0]);
    const on = await setColumnNeedsDesign(deps, f.owner.id, f.org.id, first.id, true, project.id);
    expect(on.filter((c) => c.needsDesign).map((c) => c.projectId)).toEqual([project.id]);
    // The workspace's own column stays as it was.
    expect(on.find((c) => c.id === first.id)?.needsDesign).toBe(false);
    const saved = await saveColumnTemplate(deps, f.owner.id, f.org.id, { name: "Mine", projectId: project.id });
    expect(saved.columns.filter((c) => c.needsDesign)).toHaveLength(1);
    const other = await createIssueProject(deps, f.owner.id, f.org.id, { name: "Other" });
    const applied = await applyColumnTemplate(deps, f.owner.id, f.org.id, other.id, saved.id);
    expect(applied.filter((c) => c.projectId === other.id && c.needsDesign)).toHaveLength(1);
    const off = await setColumnNeedsDesign(
      deps,
      f.owner.id,
      f.org.id,
      must(on.find((c) => c.projectId === project.id && c.needsDesign)).id,
      false,
      project.id,
    );
    expect(off.filter((c) => c.projectId === project.id).every((c) => !c.needsDesign)).toBe(true);
  });
});

describe("releasing a card", () => {
  test("an agent is refused", async () => {
    f = await setup();
    const { deps, project } = await board();
    const c = await card(deps, project.id);
    expect(await rejection(releaseIssue(deps, agent(), f.org.id, c.id, { priority: "high" }))).toBeInstanceOf(
      ForbiddenError,
    );
  });

  test("a card with a screen and no design link is refused and stays where it was", async () => {
    f = await setup();
    const { deps, project } = await board();
    const c = await card(deps, project.id, { hasScreen: true });
    const e = await rejection(releaseIssue(deps, person(), f.org.id, c.id, { priority: "high" }));
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).message).toContain("design link");
    const [row] = await f.db.select().from(schema.issues).where(eq(schema.issues.id, c.id));
    expect(row?.designApprovedAt).toBeNull();
    expect(row?.priority).toBe("normal");
  });

  test("with a screen it records the approval, sets the priority and moves to the queue", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const c = await card(deps, project.id, { hasScreen: true, designUrl: URL_OK });
    const out = await releaseIssue(deps, person(), f.org.id, c.id, { priority: "high" });
    expect(out).toMatchObject({ priority: "high", columnId: col("Ready for dev"), designApprovedBy: f.owner.id });
    expect(out.designApprovedAt).not.toBeNull();
  });

  test("with no screen it only prioritizes and moves; low priority too", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const c = await card(deps, project.id);
    const out = await releaseIssue(deps, person(), f.org.id, c.id, { priority: "low" });
    expect(out).toMatchObject({ priority: "low", columnId: col("Ready for dev"), designApprovedAt: null });
  });

  test("with no column that needs a design it goes to the first column after the one that waits", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const set = await createColumnTemplate(deps, f.owner.id, f.org.id, {
      name: "Plain",
      columns: [
        { name: "Spec", stage: "todo", waitsForPerson: true },
        { name: "Queue", stage: "todo" },
        { name: "Doing", stage: "in_progress" },
      ],
    });
    const project = await createIssueProject(deps, f.owner.id, f.org.id, { name: "P" });
    const cols = (await applyColumnTemplate(deps, f.owner.id, f.org.id, project.id, set.id)).filter(
      (c) => c.projectId === project.id,
    );
    const c = await card(deps, project.id);
    const out = await releaseIssue(deps, person(), f.org.id, c.id, { priority: "high" });
    expect(out.columnId).toBe(must(cols.find((x) => x.name === "Queue")).id);
  });
});

describe("criteria before review", () => {
  async function withCriteria() {
    const b = await board();
    const c = await card(b.deps, b.project.id, { criteria: ["one", "two"] });
    return { ...b, c };
  }

  test("an agent moving a card with open criteria to review is refused", async () => {
    f = await setup();
    const { deps, c, col } = await withCriteria();
    const e = await rejection(updateIssue(deps, agent(), f.org.id, c.id, { columnId: col("Revisao QA") }));
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).code).toBe("issue.criteria_open");
    expect(
      (await updateIssue(deps, agent(), f.org.id, c.id, { status: "in_review" }).catch((x) => x)) as unknown,
    ).toBeInstanceOf(ValidationError);
  });

  test("with a reason it goes, and the reason is posted as a comment", async () => {
    f = await setup();
    const { deps, c, col } = await withCriteria();
    const out = await updateIssue(deps, agent(), f.org.id, c.id, {
      columnId: col("Revisao QA"),
      skipReason: "needs the staging data",
    });
    expect(out.columnId).toBe(col("Revisao QA"));
    const [conversation] = await f.db.select().from(schema.issues).where(eq(schema.issues.id, c.id));
    const messages = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.channelId, must(conversation?.conversationChannelId ?? undefined)));
    expect(messages.some((m) => m.body.includes("needs the staging data"))).toBe(true);
  });

  test("checked criteria let it through, and a person is never stopped", async () => {
    f = await setup();
    const { deps, c, col, project } = await withCriteria();
    const other = await card(deps, project.id, { criteria: ["x"] });
    expect((await updateIssue(deps, person(), f.org.id, other.id, { columnId: col("Revisao QA") })).columnId).toBe(
      col("Revisao QA"),
    );
    await f.db
      .update(schema.issues)
      .set({ criteria: c.criteria.map((x) => ({ ...x, done: true })) })
      .where(eq(schema.issues.id, c.id));
    expect((await updateIssue(deps, agent(), f.org.id, c.id, { columnId: col("Revisao QA") })).columnId).toBe(
      col("Revisao QA"),
    );
  });
});

describe("list filters", () => {
  test("by type, and the cards whose documentation is pending", async () => {
    f = await setup();
    const { deps, project, col } = await board();
    const doc = await card(deps, project.id, { type: "feature" });
    const bug = await card(deps, project.id, { type: "bug" });
    const none = await card(deps, project.id);
    expect((await listIssues(f.db, person(), f.org.id, { type: "bug" })).map((i: IssueView) => i.id)).toEqual([bug.id]);
    expect((await listIssues(f.db, person(), f.org.id, { type: "none" })).map((i: IssueView) => i.id)).toEqual([
      none.id,
    ]);

    await updateIssue(deps, person(), f.org.id, doc.id, { columnId: col("Produção") });
    await updateIssue(deps, person(), f.org.id, bug.id, { columnId: col("Produção") });
    await updateIssue(deps, person(), f.org.id, none.id, { columnId: col("Concluído") });
    const pending = await listIssues(f.db, person(), f.org.id, { docPending: true });
    expect(pending.map((i) => i.id).sort()).toEqual([doc.id, bug.id].sort());
    const [page] = await f.db
      .insert(schema.wikiPages)
      .values({
        orgId: f.org.id,
        slug: "d",
        title: "D",
        createdByType: "person",
        createdById: f.owner.id,
        updatedByType: "person",
        updatedById: f.owner.id,
      })
      .returning();
    await updateIssue(deps, person(), f.org.id, bug.id, { docPageId: must(page).id });
    expect((await listIssues(f.db, person(), f.org.id, { docPending: true })).map((i) => i.id)).toEqual([doc.id]);
  });
});
