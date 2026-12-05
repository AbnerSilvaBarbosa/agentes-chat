import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@agenteschat/db";
import {
  applyColumnTemplate,
  createAgent,
  createIssueColumn,
  createIssueProject,
  createIssueSpace,
  createIssueToolSource,
  getIssue,
  grantScopes,
  listColumnTemplates,
  listIssueColumns,
  listIssues,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });

/** The tools an agent holding the issue scopes gets in the general channel: what it can do with the board. */
async function agentTools(fixture: Fixture) {
  const ctx = {
    db: fixture.db,
    orgId: fixture.org.id,
    agentId: fixture.agent.id,
    runId: crypto.randomUUID(),
    channelId: fixture.general.id,
    threadRootId: crypto.randomUUID(),
    triggerMessageId: crypto.randomUUID(),
  };
  await grantScopes(
    fixture.db,
    fixture.org.id,
    fixture.agent.id,
    ["issues:read", "issues:write"].map((scope) => ({ connectionId: null, scope })),
  );
  const tools = await createIssueToolSource(fixture.artifactDeps).tools(ctx);
  const run = async (name: string, input: Record<string, unknown> = {}) => {
    const out = await tools.find((t) => t.name === name)?.execute(input, ctx);
    return { content: String(out?.content ?? ""), isError: out?.isError === true, data: out?.data };
  };
  return { tools, run };
}

/** A company "Empresa A" with a board "CRM" on the seeded "Desenvolvimento" columns, and a plain board "Site". */
async function pipeline(fixture: Fixture) {
  const deps = { db: fixture.db, pubsub: fixture.pubsub };
  const company = await createIssueSpace(deps, fixture.owner.id, fixture.org.id, { name: "Empresa A" });
  const crm = await createIssueProject(deps, fixture.owner.id, fixture.org.id, {
    name: "CRM",
    spaceId: company.id,
  });
  const site = await createIssueProject(deps, fixture.owner.id, fixture.org.id, { name: "Site" });
  const sets = await listColumnTemplates(fixture.db, fixture.owner.id, fixture.org.id);
  const dev = sets.find((s) => s.name === "Desenvolvimento");
  if (!dev) throw new Error("missing seeded set");
  await applyColumnTemplate(deps, fixture.owner.id, fixture.org.id, crm.id, dev.id);
  return { deps, company, crm, site };
}

const issueOf = (data: unknown) => (data as { issue: { id: string } }).issue.id;

describe("what agents can do with cards", () => {
  test("create_issue places a card in a board column with an owner", async () => {
    f = await setup();
    const { crm } = await pipeline(f);
    const { run } = await agentTools(f);

    const made = await run("create_issue", {
      title: "Importar leads",
      project: "CRM",
      company: "Empresa A",
      column: "Ready for dev",
      assignees: ["me"],
    });
    expect(made.isError).toBe(false);
    const card = await getIssue(f.db, person(f.owner.id), f.org.id, { id: issueOf(made.data) });
    const columns = await listIssueColumns(f.db, f.owner.id, f.org.id, crm.id);
    const ready = columns.find((c) => c.name === "Ready for dev");
    if (!ready) throw new Error("the board lacks its column");
    expect(card.project?.id).toBe(crm.id);
    expect(card.columnId).toBe(ready.id);
    expect(card.status).toBe("in_progress");
    expect(card.assignees).toEqual([{ type: "agent", id: f.agent.id }]);
  });

  test("update_issue moves a card to a column of its board", async () => {
    f = await setup();
    await pipeline(f);
    const { run } = await agentTools(f);
    const made = await run("create_issue", { title: "Tela", project: "CRM", column: "Backlog" });
    const id = issueOf(made.data);

    const moved = await run("update_issue", { issue: id, column: "QA" });
    expect(moved.isError).toBe(false);
    expect(moved.content).toContain("CRM · QA");
    const card = await getIssue(f.db, person(f.owner.id), f.org.id, { id });
    expect(card.status).toBe("in_review");

    // A stage word takes that stage's first column.
    const done = await run("update_issue", { issue: id, column: "done" });
    expect(done.isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).status).toBe("done");

    // A bare stage sets the stage too.
    await run("update_issue", { issue: id, status: "in_progress" });
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).status).toBe("in_progress");
  });

  test("update_issue sets and clears the owner", async () => {
    f = await setup();
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const other = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "Other", handle: "other", credentialId: f.credential.id },
      { model: "claude-sonnet-5-5" },
    );
    expect(other.id).not.toBe(f.agent.id);
    const { run } = await agentTools(f);
    const id = issueOf((await run("create_issue", { title: "Contrato" })).data);
    const assigneesOf = async () => (await getIssue(f.db, person(f.owner.id), f.org.id, { id })).assignees;

    await run("update_issue", { issue: id, assignees: ["me"] });
    expect(await assigneesOf()).toEqual([{ type: "agent", id: f.agent.id }]);
    await run("update_issue", { issue: id, assignees: ["@dev"] });
    expect(await assigneesOf()).toEqual([{ type: "agent", id: f.agent.id }]);
    // Another agent's handle sets that agent, not the caller.
    const toOther = await run("update_issue", { issue: id, assignees: ["@other"] });
    expect(toOther.isError).toBe(false);
    expect(await assigneesOf()).toEqual([{ type: "agent", id: other.id }]);
    // The whole list, in order: a person beside an agent (ADR 0188).
    const together = await run("update_issue", { issue: id, assignees: ["me", "bia"] });
    expect(together.isError).toBe(false);
    expect(await assigneesOf()).toEqual([
      { type: "agent", id: f.agent.id },
      { type: "person", id: bia.id },
    ]);
    await run("update_issue", { issue: id, assignees: [] });
    expect(await assigneesOf()).toEqual([]);
  });

  test("update_issue places a card in a company and a board", async () => {
    f = await setup();
    const { crm } = await pipeline(f);
    const { run } = await agentTools(f);
    const id = issueOf((await run("create_issue", { title: "Solta" })).data);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).project).toBeNull();

    const placed = await run("update_issue", { issue: id, project: "CRM", company: "Empresa A" });
    expect(placed.isError).toBe(false);
    expect(placed.content).toContain("Empresa A · CRM");
    const card = await getIssue(f.db, person(f.owner.id), f.org.id, { id });
    expect(card.project).toMatchObject({ id: crm.id, name: "CRM" });
    expect(card.project?.spaceId).toBeTruthy();

    const out = await run("update_issue", { issue: id, project: "none" });
    expect(out.isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).project).toBeNull();
  });

  test("update_issue refuses a company alone and lists its boards", async () => {
    f = await setup();
    const { crm } = await pipeline(f);
    const { run } = await agentTools(f);
    const id = issueOf((await run("create_issue", { title: "Solta" })).data);

    const refused = await run("update_issue", { issue: id, company: "Empresa A" });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("Empresa A");
    expect(refused.content).toContain('"CRM"');
    expect(refused.content).not.toContain('"Site"');
    // Nothing moved.
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).project).toBeNull();
    // A company that does not exist is refused with the ones that do.
    const unknown = await run("update_issue", { issue: id, company: "Nenhuma" });
    expect(unknown.isError).toBe(true);
    expect(unknown.content).toContain('"Empresa A"');
    // Other fields alongside a company-only call change nothing either.
    expect((await run("update_issue", { issue: id, company: "Empresa A", priority: "high" })).isError).toBe(true);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).priority).not.toBe("high");
    expect(crm.name).toBe("CRM");
  });

  test("create_issue refuses a company alone, lists its boards and creates nothing", async () => {
    f = await setup();
    await pipeline(f);
    const { run } = await agentTools(f);
    const before = (await listIssues(f.db, person(f.owner.id), f.org.id, {})).length;

    const refused = await run("create_issue", { title: "Sem board", company: "Empresa A" });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("Empresa A");
    expect(refused.content).toContain('"CRM"');
    expect(refused.content).not.toContain('"Site"');
    expect((await listIssues(f.db, person(f.owner.id), f.org.id, {})).length).toBe(before);
    // With the board named, the same call creates the card there.
    const made = await run("create_issue", { title: "Com board", company: "Empresa A", project: "CRM" });
    expect(made.isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id: issueOf(made.data) })).project?.name).toBe("CRM");
  });

  test("update_issue picks the board by its company when two companies share a board name", async () => {
    f = await setup();
    const { deps, company, crm } = await pipeline(f);
    const second = await createIssueSpace(deps, f.owner.id, f.org.id, { name: "Empresa B" });
    const crmB = await createIssueProject(deps, f.owner.id, f.org.id, { name: "CRM", spaceId: second.id });
    const { run } = await agentTools(f);
    const id = issueOf((await run("create_issue", { title: "Lead" })).data);

    // Without the company the name is ambiguous, and nothing moves.
    const ambiguous = await run("update_issue", { issue: id, project: "CRM" });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content).toContain("Empresa B");
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).project).toBeNull();

    expect((await run("update_issue", { issue: id, project: "CRM", company: "Empresa B" })).isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).project?.id).toBe(crmB.id);
    expect((await run("update_issue", { issue: id, project: "CRM", company: "Empresa A" })).isError).toBe(false);
    const card = await getIssue(f.db, person(f.owner.id), f.org.id, { id });
    expect(card.project).toMatchObject({ id: crm.id, spaceId: company.id });
  });

  test("refuses a column the board lacks", async () => {
    f = await setup();
    const { deps, site } = await pipeline(f);
    await createIssueColumn(deps, f.owner.id, f.org.id, { name: "Triagem", stage: "todo", projectId: site.id });
    const { run } = await agentTools(f);

    const onCreate = await run("create_issue", { title: "X", project: "CRM", column: "Triagem" });
    expect(onCreate.isError).toBe(true);
    expect(onCreate.content).toContain('There is no column named "Triagem"');
    expect(onCreate.content).toContain('"Ready for dev"');
    expect(onCreate.content).toContain('"QA"');
    expect(onCreate.content.split("The columns are:")[1]).not.toContain("Triagem");

    const id = issueOf((await run("create_issue", { title: "Y", project: "CRM" })).data);
    const onMove = await run("update_issue", { issue: id, column: "Triagem" });
    expect(onMove.isError).toBe(true);
    expect(onMove.content).toContain("The columns are:");
    expect(onMove.content).toContain('"Backlog"');
  });

  test("list_boards returns each board with its company and columns", async () => {
    f = await setup();
    await pipeline(f);
    const { run } = await agentTools(f);

    const boards = await run("list_boards");
    expect(boards.isError).toBe(false);
    const lines = boards.content.split("\n");
    // The company stands over its board; a board with no company is listed apart.
    const company = lines.indexOf("Empresa A");
    expect(company).toBeGreaterThanOrEqual(0);
    expect(lines[company + 1]).toContain("· CRM (0 open)");
    const loose = lines.indexOf("No company");
    expect(loose).toBeGreaterThan(company);
    expect(lines[loose + 1]).toContain("· Site (0 open)");
    // Each board's own columns, by stage.
    const crmColumns = lines.find((l) => l.startsWith("  · CRM:")) ?? "";
    expect(crmColumns).toContain('todo: "Backlog", "Especificar"');
    expect(crmColumns).toContain('in_review: "PR / Develop", "QA"');
    expect(crmColumns).not.toContain("(the workspace's)");
    const siteColumns = lines.find((l) => l.startsWith("  · Site:")) ?? "";
    expect(siteColumns).toContain("(the workspace's)");
  });

  test("the tools keep every field agents need", async () => {
    f = await setup();
    const { tools } = await agentTools(f);
    const fields = (name: string) => {
      const schema = tools.find((t) => t.name === name)?.inputSchema as { properties?: Record<string, unknown> };
      return Object.keys(schema?.properties ?? {});
    };
    expect(fields("create_issue")).toEqual(expect.arrayContaining(["column", "assignees", "company", "project"]));
    expect(fields("update_issue")).toEqual(
      expect.arrayContaining(["column", "status", "assignees", "company", "project"]),
    );
    expect(fields("list_issues")).toEqual(expect.arrayContaining(["company", "project"]));
    expect(tools.map((t) => t.name)).toContain("list_boards");
    expect(fields("create_issue")).toEqual(expect.arrayContaining(["type", "has_screen"]));
    expect(fields("update_issue")).toEqual(
      expect.arrayContaining(["type", "has_screen", "design_url", "doc_page", "skip_reason"]),
    );
    expect(fields("list_issues")).toEqual(expect.arrayContaining(["type", "doc_pending"]));
    // Nothing an agent can call sets the approval of a design.
    for (const t of tools) expect(fields(t.name).some((k) => /approv/i.test(k))).toBe(false);
    // The create tool says what each type's spec holds.
    const create = tools.find((t) => t.name === "create_issue")?.description ?? "";
    expect(create).toContain("how to reproduce");
    expect(create).toContain("how to measure it before and after");
    expect(create).toContain("what is left out");
  });

  test("create_issue and update_issue carry the type, the screen, the design link and the documentation page", async () => {
    f = await setup();
    const { run } = await agentTools(f);
    const made = await run("create_issue", { title: "Tela de login", type: "feature", has_screen: true });
    expect(made.isError).toBe(false);
    const id = issueOf(made.data);
    const card = await getIssue(f.db, person(f.owner.id), f.org.id, { id });
    expect(card).toMatchObject({ type: "feature", hasScreen: true });
    const untyped = await run("create_issue", { title: "Sem tipo" });
    expect(untyped.content).toContain("No type yet");

    const designed = await run("update_issue", { issue: id, design_url: "https://design.example/login", type: "bug" });
    expect(designed.isError).toBe(false);
    expect(designed.content).toContain("design awaiting approval");
    expect(await getIssue(f.db, person(f.owner.id), f.org.id, { id })).toMatchObject({
      type: "bug",
      designUrl: "https://design.example/login",
      designApprovedAt: null,
    });

    const [page] = await f.db
      .insert(schema.wikiPages)
      .values({
        orgId: f.org.id,
        slug: "login",
        title: "Login",
        createdByType: "person",
        createdById: f.owner.id,
        updatedByType: "person",
        updatedById: f.owner.id,
      })
      .returning();
    const linked = await run("update_issue", { issue: id, doc_page: "[[login]]" });
    expect(linked.isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).docPageId).toBe(page?.id ?? "");
    const missing = await run("update_issue", { issue: id, doc_page: "nope" });
    expect(missing.isError).toBe(true);
    expect((await run("update_issue", { issue: id, doc_page: "" })).isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).docPageId).toBeNull();
  });

  test("update_issue stops a card with open criteria on its way to review unless skip_reason says why", async () => {
    f = await setup();
    await pipeline(f);
    const { run } = await agentTools(f);
    const made = await run("create_issue", {
      title: "Cobrança",
      type: "feature",
      project: "CRM",
      column: "Backlog",
      criteria: ["a", "b"],
    });
    const id = issueOf(made.data);
    const refused = await run("update_issue", { issue: id, column: "QA" });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("skip_reason");
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).status).toBe("todo");
    const sent = await run("update_issue", { issue: id, column: "QA", skip_reason: "b depends on staging" });
    expect(sent.isError).toBe(false);
    expect((await getIssue(f.db, person(f.owner.id), f.org.id, { id })).status).toBe("in_review");
  });

  test("list_issues filters by type and by documentation pending", async () => {
    f = await setup();
    await pipeline(f);
    const { run } = await agentTools(f);
    await run("create_issue", { title: "Um bug", type: "bug" });
    await run("create_issue", { title: "Uma feature", type: "feature" });
    const bugs = await run("list_issues", { type: "bug" });
    expect(bugs.content).toContain("Um bug");
    expect(bugs.content).not.toContain("Uma feature");
    expect((await run("list_issues", { doc_pending: true })).content).toBe("No issues.");
  });

  test("list_issues on one card shows its comments, with who wrote them", async () => {
    f = await setup();
    const { run } = await agentTools(f);
    const made = await run("create_issue", { title: "Cupom no ingresso" });
    const id = issueOf(made.data);
    await run("comment_issue", { issue: id, text: "Travado esperando a cobrança do Asaas." });

    const shown = await run("list_issues", { issue: id });
    expect(shown.isError).toBe(false);
    expect(shown.content).toContain("Comments");
    expect(shown.content).toContain("Travado esperando a cobrança do Asaas.");
    expect(shown.content).toContain(f.agent.name);
  });
});
