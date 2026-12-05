import { describe, expect, test } from "bun:test";
import { createHttpApi } from "../src/api/http-client";
import { keys } from "../src/api/keys";

const org = "/api/app/organizations/o1";

function apiAnswering(body: unknown) {
  const seen: { method: string; url: string; body: unknown }[] = [];
  const api = createHttpApi({
    fetch: async (url: string, init: RequestInit) => {
      seen.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  return { api, seen };
}

describe("the card flow through the client", () => {
  test("release posts the priority to the card's release route", async () => {
    const { api, seen } = apiAnswering({ id: "i1" });
    await api.issues.release("o1", "i1", "low");
    expect(seen).toEqual([{ method: "POST", url: `${org}/issues/i1/release`, body: { priority: "low" } }]);
  });

  test("the list sends the type and the documentation filters only when set", async () => {
    const { api, seen } = apiAnswering({ issues: [] });
    await api.issues.list("o1", { type: "bug", docPending: true });
    await api.issues.list("o1", {});
    expect(seen[0]?.url).toContain("type=bug");
    expect(seen[0]?.url).toContain("docPending=1");
    expect(seen[1]?.url).not.toContain("type=");
    expect(seen[1]?.url).not.toContain("docPending");
  });

  test("updateColumn sends needsDesign with the board's id", async () => {
    const { api, seen } = apiAnswering({ columns: [] });
    await api.issues.updateColumn("o1", "c1", { needsDesign: true, projectId: "b1" });
    expect(seen[0]?.body).toEqual({ needsDesign: true, projectId: "b1" });
  });

  test("a list key gains the type and the documentation filter only when they are set, and each is its own list", () => {
    expect(keys.issueList("o1", "")).toEqual(["org", "o1", "issues", "list", "", "", ""]);
    const bugs = keys.issueList("o1", "", "", "", "", "", "", "bug");
    const pending = keys.issueList("o1", "", "", "", "", "", "", "", "1");
    expect(bugs).not.toEqual(keys.issueList("o1", ""));
    expect(pending).not.toEqual(bugs);
    expect(keys.issueList("o1", "", "", "", "", "", "", "feature")).not.toEqual(bugs);
    // Still under the issues prefix, as a `list` key.
    expect(bugs.slice(0, 4)).toEqual(["org", "o1", "issues", "list"]);
  });
});
