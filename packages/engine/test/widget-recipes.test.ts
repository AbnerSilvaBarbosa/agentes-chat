import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@agenteschat/db";
import { systemText } from "@agenteschat/providers";
import {
  createDashboard,
  createDashboardToolSource,
  createWebToolSource,
  type DashboardDeps,
  drainOutbox,
  getWidget,
  insertWidget,
  queueRoutineRun,
  type ToolSource,
  updateWidget,
} from "../src";
import type { WidgetRecipeRequest } from "../src/dashboards/recipe-field";
import { type Fixture, setup } from "./fixtures";
import { routineRow, routineRunRow } from "./routine-fixtures";

const url = "https://loja.example.com/pro";
const priceRead = { tool: "web_fetch", line: "Plano Pro mensal: R$ {value}", decimal: "," } as const;
const { dashboardWidgetRecipes: recipes, dashboardWidgetSamples: samples, dashboardWidgetUpdates: updates } = schema;
let f: Fixture;
afterEach(async () => {
  await f?.close();
});

interface Script {
  read: WidgetRecipeRequest;
  input: Record<string, unknown>;
  value: number;
  failed?: string;
}

async function fixture(source: ToolSource, script: Script) {
  const deps = {} as DashboardDeps;
  let turns = 0;
  f = await setup({
    toolSources: [source, createDashboardToolSource(deps)],
    reply(req) {
      if (!req.tools?.some((t) => t.name === "update_widget")) return { chunks: ["OK"] };
      if (++turns > 30) return new Error("widget did not finish");
      const seen = JSON.stringify(req.messages);
      if (seen.includes("Updated:") || seen.includes("Recorded:") || seen.includes("already updated"))
        return { chunks: ["OK"] };
      if (!seen.includes('"type":"tool_result"') && !script.failed)
        return { chunks: [], toolUses: [{ name: script.read.tool, input: script.input }] };
      const input = script.failed
        ? { failed: script.failed }
        : {
            data: { kind: "kpi", value: script.value, prefix: "R$" },
            summary: `R$ ${script.value}`,
            sources: ["Loja"],
            recipe: script.read,
          };
      return { chunks: [], toolUses: [{ name: "update_widget", input }] };
    },
  });
  Object.assign(deps, { db: f.db, pubsub: f.pubsub, context: f.context });
  const board = await createDashboard(deps, f.owner.id, f.org.id, {
    title: "Loja",
    audience: "private",
    editPolicy: "owner",
  });
  const w = await insertWidget(deps, {
    orgId: f.org.id,
    dashboardId: board.id,
    agentId: f.agent.id,
    title: "Mensalidade Pro",
    prompt: "Preço mensal do plano Pro em reais.",
    format: "kpi",
    schedule: "hour",
    spec: { kind: "kpi", value: 99, prefix: "R$" },
    createdByUserId: f.owner.id,
  });
  const routine = await routineRow(f, w.routineId ?? "");
  const run = async (trigger: "manual" | "schedule" = "schedule") => {
    const q = await queueRoutineRun({ db: f.db }, routine, new Date(), trigger);
    if (!q) throw new Error("slot taken");
    await drainOutbox(f.db, f.handlers);
    const [update] = await f.db.select().from(updates).where(eq(updates.routineRunId, q.id));
    return { run: await routineRunRow(f, q.id), update, view: await getWidget(deps, f.owner.id, f.org.id, w.id) };
  };
  return { w, deps, run, readings: () => f.db.select().from(samples), recipes: () => f.db.select().from(recipes) };
}

async function store() {
  const state = { body: "<p>Plano Pro mensal: R$ 100,00</p>", requests: 0 };
  const source = createWebToolSource({
    resolveHost: async () => ["93.184.216.34"],
    fetch: async (address) => {
      if (String(address) !== url) throw new Error("unexpected URL");
      state.requests++;
      return new Response(state.body, { headers: { "Content-Type": "text/html" } });
    },
  });
  const script: Script = { read: priceRead, input: { url }, value: 100 };
  return { ...(await fixture(source, script)), state, script };
}

test("a verified read stays private, a manual refresh reviews it, and a new question clears it", async () => {
  const s = await store();
  const { view, run } = await s.run("manual");
  expect(run.status).toBe("reported");
  expect(view.spec).toMatchObject({ value: 100 });
  const [recipe] = await s.recipes();
  expect(recipe?.field).toEqual({ kind: "text", line: priceRead.line, decimal: "," });
  expect(JSON.stringify(recipe)).not.toContain(url);
  expect(JSON.stringify(view)).not.toContain("fingerprint");
  expect(JSON.stringify(view)).not.toContain(priceRead.line);
  expect(await s.readings()).toMatchObject([{ value: 100 }]);
  const prompt = systemText(f.provider.calls[0]?.request.system ?? "");
  expect(prompt).toContain("recipe");
  expect(prompt).toContain("- kpi (one number)");
  expect(prompt).not.toContain("- funnel (");
  // Coincidence is insufficient. The number the agent reports must be the exact field it proposes.
  s.script.value = 101;
  expect((await s.run("manual")).view.spec).toMatchObject({ value: 101 });
  expect(await s.recipes()).toEqual([]);
  expect(await s.readings()).toEqual([]);
  s.script.value = 100;
  await s.run("manual");
  expect(await s.recipes()).toHaveLength(1);
  await updateWidget(s.deps, f.owner.id, f.org.id, s.w.id, { prompt: "Preço anual em reais." });
  expect(await s.recipes()).toEqual([]);
  expect(await s.readings()).toEqual([]);
});
