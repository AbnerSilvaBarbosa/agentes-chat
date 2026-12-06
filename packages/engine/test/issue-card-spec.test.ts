import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { createIssue, getIssue, ISSUE_SPEC_MAX, listIssues, updateIssue } from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const person = () => ({ type: "person" as const, userId: f.owner.id });
const agent = () => ({ type: "agent" as const, agentId: f.agent.id, channelId: f.general.id });
const SPEC = "## Spec\n\nO que muda.\n\n## Design\n\nLink.\n\n## Métricas\n\nTempo.\n\n## Testes\n\nUm por requisito.";

describe("the card's spec (ADR 0315)", () => {
  test("it is kept apart from the description, and only the card itself carries its text", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const made = await createIssue(deps, person(), f.org.id, { title: "Faturas", description: "Resumo.", spec: SPEC });
    expect(made.description).toBe("Resumo.");
    expect(made.hasSpec).toBe(true);
    const full = await getIssue(f.db, person(), f.org.id, { id: made.id });
    expect(full.spec).toBe(SPEC);
    // A list says there is one and leaves the text out: a board of cards would otherwise carry every spec.
    const listed = (await listIssues(f.db, person(), f.org.id, {})).find((i) => i.id === made.id);
    expect(listed?.hasSpec).toBe(true);
    expect(listed?.spec).toBe("");
  });

  test("a card with no spec says so", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const made = await createIssue(deps, person(), f.org.id, { title: "Sem spec" });
    expect(made.hasSpec).toBe(false);
    expect(made.spec).toBe("");
  });

  test("a person or an agent replaces the spec, the history says so without the text, and the same text records nothing", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const made = await createIssue(deps, person(), f.org.id, { title: "Faturas" });
    const byAgent = await updateIssue(deps, agent(), f.org.id, made.id, { spec: SPEC });
    expect(byAgent.spec).toBe(SPEC);
    const edited = await updateIssue(deps, person(), f.org.id, made.id, { spec: `${SPEC}\n\n## Tasks\n\nUma.` });
    expect(edited.spec).toContain("## Tasks");
    await updateIssue(deps, person(), f.org.id, made.id, { spec: edited.spec });
    const events = (
      await f.db.select().from(schema.issueActivity).where(eq(schema.issueActivity.issueId, made.id))
    ).filter((e) => e.event === "spec_updated");
    expect(events).toHaveLength(2);
    expect(events.every((e) => !e.text.includes("Tasks"))).toBe(true);
    // Emptying it is a change too.
    const cleared = await updateIssue(deps, person(), f.org.id, made.id, { spec: "" });
    expect(cleared.hasSpec).toBe(false);
  });

  test("what is past the limit is cut, on creating and on editing", async () => {
    f = await setup();
    const deps = { db: f.db, pubsub: f.pubsub };
    const long = "x".repeat(ISSUE_SPEC_MAX + 500);
    const made = await createIssue(deps, person(), f.org.id, { title: "Longa", spec: long });
    expect((await getIssue(f.db, person(), f.org.id, { id: made.id })).spec).toHaveLength(ISSUE_SPEC_MAX);
    const edited = await updateIssue(deps, person(), f.org.id, made.id, { spec: `${long}y` });
    expect(edited.spec).toHaveLength(ISSUE_SPEC_MAX);
  });
});
