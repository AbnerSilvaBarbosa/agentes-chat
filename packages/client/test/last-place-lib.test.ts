import { describe, expect, test } from "bun:test";
import type { IssueProjects } from "../src/api/types";
import { type PlaceStore, placeSearch, placeStillValid, readPlace, writePlace } from "../src/lib/last-place";

const memory = (): PlaceStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};
const blocked: PlaceStore = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};
const facts = { agents: 0, waiting: 0, late: 0 };
const data = {
  spaces: [
    { id: "s1", name: "MBS", color: "teal", image: null, archived: false, open: 0, boards: 1, ...facts },
    { id: "s2", name: "Velha", color: "teal", image: null, archived: true, open: 0, boards: 0, ...facts },
  ],
  projects: [
    { id: "p1", name: "TI", color: "teal", archived: false, spaceId: "s1", open: 0, ...facts },
    { id: "p2", name: "Antigo", color: "teal", archived: true, spaceId: "s1", open: 0, ...facts },
  ],
  unfiled: 0,
} satisfies IssueProjects;

describe("the last place in Tarefas", () => {
  test("a board is kept and read back per person and workspace", () => {
    const store = memory();
    writePlace(store, "org1", "ana", { project: "p1" });
    expect(readPlace(store, "org1", "ana")).toEqual({ project: "p1" });
    expect(readPlace(store, "org1", "bia")).toEqual({});
    expect(readPlace(store, "org2", "ana")).toEqual({});
  });

  test("a company keeps its Painel tab, and the companies' list clears what was kept", () => {
    const store = memory();
    writePlace(store, "org1", "ana", { space: "s1", tab: "painel" });
    expect(readPlace(store, "org1", "ana")).toEqual({ space: "s1", tab: "painel" });
    writePlace(store, "org1", "ana", {});
    expect(readPlace(store, "org1", "ana")).toEqual({});
    expect(store.data.size).toBe(0);
  });

  test("all the tasks is a place too", () => {
    const store = memory();
    writePlace(store, "org1", "ana", { all: true });
    expect(readPlace(store, "org1", "ana")).toEqual({ all: true });
  });

  test("a blocked, missing or garbled store reads as nowhere and never throws", () => {
    expect(readPlace(blocked, "o", "u")).toEqual({});
    expect(readPlace(null, "o", "u")).toEqual({});
    expect(() => writePlace(blocked, "o", "u", { project: "p1" })).not.toThrow();
    expect(() => writePlace(null, "o", "u", { project: "p1" })).not.toThrow();
    const store = memory();
    store.setItem("tasks.place.o.u", "{not json");
    expect(readPlace(store, "o", "u")).toEqual({});
    store.setItem("tasks.place.o.u", JSON.stringify({ project: "x y/../z" }));
    expect(readPlace(store, "o", "u")).toEqual({});
  });

  test("the address a place opens at", () => {
    expect(placeSearch({ project: "p1" })).toEqual({ project: "p1" });
    expect(placeSearch({ space: "s1", tab: "painel" })).toEqual({ space: "s1", tab: "painel" });
    expect(placeSearch({ space: "s1" })).toEqual({ space: "s1" });
    expect(placeSearch({ all: true })).toEqual({ all: "1" });
    expect(placeSearch({})).toEqual({});
  });

  test("a company or board that is gone or archived can't be opened again", () => {
    expect(placeStillValid({ project: "p1" }, data)).toBe(true);
    expect(placeStillValid({ project: "p2" }, data)).toBe(false);
    expect(placeStillValid({ project: "nope" }, data)).toBe(false);
    expect(placeStillValid({ space: "s1" }, data)).toBe(true);
    expect(placeStillValid({ space: "s2" }, data)).toBe(false);
    expect(placeStillValid({ all: true }, data)).toBe(true);
    expect(placeStillValid({ project: "none" }, data)).toBe(true);
    expect(placeStillValid({}, data)).toBe(true);
  });
});
