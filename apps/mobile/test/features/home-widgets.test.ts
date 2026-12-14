import { describe, expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import type { HomeCard } from "../../src/features/home-widgets/card";
import { createHomeStore, onWidgetError, openedWidget, readChoices } from "../../src/features/home-widgets/logic";

const here = { place: "https://space.example.com", userId: "reader", orgId: "studio" };
const other = { ...here, orgId: "another" };
const server = { ...here, place: "https://other.example.com" };
const user = { ...here, userId: "someone_else" };
const one = { id: "tickets", dashboardId: "board", draft: false };
const two = { ...one, id: "sales" };
const make = (key: string): HomeCard => ({
  key,
  title: "Open tickets",
  value: "12",
  lines: [],
  status: "",
  stamp: "",
  light: "#222222",
  dark: "#fefefe",
});

function phone() {
  let picks = "";
  let json = "[]";
  let count = 0;
  let key = 0;
  let fail = false;
  const pins: string[] = [];
  const start = () =>
    createHomeStore({
      read: () => picks,
      save: (next) => {
        picks = next;
      },
      makeKey: () => `local-${++key}`,
      display: {
        read: () => json,
        replace: (next) => {
          if (fail) return false;
          count++;
          json = next;
          return true;
        },
        requestPin: (key) => {
          pins.push(key);
          return true;
        },
      },
    });
  const store = start();
  store.activate(here);
  return {
    store,
    start,
    pins,
    cards: () => JSON.parse(json) as HomeCard[],
    writes: () => count,
    reject() {
      fail = true;
    },
  };
}

describe("Home Screen choices on this device", () => {
  test("survive a launch, keep the placement on a rename, and let the system pin the requested card", () => {
    const { store, cards, start, writes, pins } = phone();
    const key = store.choose(here, one, make);
    expect(key).toBe("local-1");
    expect(store.choose(here, two, make)).toBe("local-2");
    expect(store.choose(here, one, make)).toBe(key);
    expect(cards().map((c) => c.key)).toEqual(["local-1", "local-2"]);
    const reopened = start();
    reopened.activate(here);
    expect(reopened.requestPin("local-2")).toBe(true);
    expect(pins).toEqual(["local-2"]);
    expect(openedWidget(reopened.choices(), here, key)).toBe(one.id);
    expect(writes()).toBe(3);
    const move = { key: "local-1", dashboardId: "new", card: { ...make("local-1"), title: "New title" } };
    reopened.update(here, [move]);
    reopened.update(here, [move]);
    expect(writes()).toBe(4);
    expect(cards()[0]?.title).toBe("New title");
    expect(reopened.choices()[0]?.dashboardId).toBe("new");
  });

  test("a workspace, place or account switch drops content and rejects a late result or stale tap", () => {
    for (const there of [other, server, user]) {
      const { store, cards } = phone();
      store.choose(here, one, make);
      store.activate(there);
      expect(cards()).toBeEmpty();
      expect(store.choose(here, two, make)).toBeNull();
      expect(store.requestPin("local-1")).toBe(false);
      expect(store.update(here, [{ key: "local-1", dashboardId: "board", card: make("local-1") }])).toBe(false);
      expect(openedWidget(store.choices(), there, "local-1")).toBeNull();
      expect(store.choose(there, one, make)).toBe("local-2");
      expect(cards()).toEqual([make("local-2")]);
      store.signOut(here.place);
      expect(cards()).toEqual(there === server ? [make("local-2")] : []);
      expect(store.choices().some((c) => c.place === here.place)).toBe(false);
    }
  });

  test("withdrawal removes only that card, and re-adding it never reuses the old link", () => {
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.choose(here, two, make);
    expect(store.withdraw(other, "local-1")).toBe(false);
    expect(store.withdraw(here, "local-1")).toBe(true);
    store.update(here, [{ key: "local-1", dashboardId: "board", card: make("local-1") }]);
    expect(cards()).toEqual([make("local-2")]);
    expect(store.choose(here, one, make)).toBe("local-3");
    expect(openedWidget(store.choices(), here, "local-1")).toBeNull();
    expect(openedWidget(store.choices(), here, "local-3")).toBe(one.id);
    expect(openedWidget(store.choices(), here, "../other")).toBeNull();
    store.activate(null);
    expect(cards()).toBeEmpty();
  });

  test("a network problem keeps the reading, an authentication failure hides it, and lost access forgets it", () => {
    expect(onWidgetError(new Error("offline"))).toBe("keep");
    expect(onWidgetError(new ApiError(503, "busy", ""))).toBe("keep");
    expect(onWidgetError(new ApiError(401, "session", ""))).toBe("hide");
    for (const status of [403, 404, 410]) expect(onWidgetError(new ApiError(status, "gone", ""))).toBe("forget");
    const { store, cards } = phone();
    store.choose(here, one, make);
    store.update(here, [{ key: "local-1", action: "hide" }]);
    expect(cards()).toBeEmpty();
    expect(store.choices()).toHaveLength(1);
    store.update(here, [{ key: "local-1", dashboardId: "board", card: make("local-1") }]);
    expect(cards()).toHaveLength(1);
    store.signOut(here.place);
    expect(cards()).toBeEmpty();
    expect(store.choices()).toBeEmpty();
  });

  test("a rejected write leaves the setting available for retry, but never blocks a sign-out", () => {
    const { store, reject } = phone();
    store.choose(here, one, make);
    reject();
    expect(store.withdraw(here, "local-1")).toBe(false);
    expect(store.choices()).toHaveLength(1);
    expect(store.choose(here, two, make)).toBeNull();
    expect(store.choices()).toHaveLength(1);
    store.signOut(here.place);
    expect(store.choices()).toBeEmpty();
  });

  test("invalid, draft or unsaved choices do not reach the gallery", () => {
    const { store, cards, reject } = phone();
    expect(readChoices("broken")).toEqual([]);
    expect(readChoices(JSON.stringify([1, null, { ...here, key: "one", widgetId: "../" }]))).toEqual([]);
    expect(store.choose(here, { ...one, draft: true }, make)).toBeNull();
    reject();
    expect(store.choose(here, one, make)).toBeNull();
    expect(store.choices()).toEqual([]);
    expect(cards()).toBeEmpty();
  });
});
