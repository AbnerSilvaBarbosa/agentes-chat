import type { IssueProjects } from "../api/types";
import { NO_PROJECT } from "./issue-projects";

/**
 * Where a person was in Tarefas (ADR 0314): a company, a board, "all the tasks" or the companies' list, kept by person
 * and workspace so the next visit opens there. The store is the browser's; it can be empty, full or blocked, and
 * Tarefas works the same without it (a read says "nowhere", a write does nothing).
 */
export interface TasksPlace {
  space?: string;
  project?: string;
  all?: true;
  /** A company's Painel; a board list is the default tab. */
  tab?: "painel";
}

/** The part of `Storage` this reads and writes, so a test (or a phone) brings its own. */
export interface PlaceStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const keyOf = (orgId: string, userId: string) => `tasks.place.${orgId}.${userId}`;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** What was saved, checked for shape: anything else reads as no place. */
export function readPlace(store: PlaceStore | null, orgId: string, userId: string): TasksPlace {
  try {
    const raw = store?.getItem(keyOf(orgId, userId));
    if (!raw) return {};
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return {};
    const place: TasksPlace = {};
    if (typeof v.project === "string" && ID.test(v.project)) place.project = v.project;
    else if (typeof v.space === "string" && ID.test(v.space)) {
      place.space = v.space;
      if (v.tab === "painel") place.tab = "painel";
    } else if (v.all === true) place.all = true;
    return place;
  } catch {
    return {};
  }
}

/** Keeps the place; the companies' list (nothing) removes it. */
export function writePlace(store: PlaceStore | null, orgId: string, userId: string, place: TasksPlace) {
  try {
    if (!store) return;
    const empty = !place.space && !place.project && !place.all;
    if (empty) store.removeItem(keyOf(orgId, userId));
    else store.setItem(keyOf(orgId, userId), JSON.stringify(place));
  } catch {
    // Blocked or full: the next visit opens on the companies.
  }
}

/** The search parameters a place opens at (`{}`: the companies' list). */
export function placeSearch(place: TasksPlace): { space?: string; project?: string; all?: "1"; tab?: "painel" } {
  if (place.project) return { project: place.project };
  if (place.space) return { space: place.space, ...(place.tab ? { tab: place.tab } : {}) };
  if (place.all) return { all: "1" };
  return {};
}

/**
 * Whether the place can still be opened against what the server lists now: a company or board that is gone (deleted,
 * or one the person no longer sees) or archived is not. "All the tasks" and the tasks with no board always can.
 */
export function placeStillValid(place: TasksPlace, data: IssueProjects): boolean {
  if (place.project === NO_PROJECT) return true;
  if (place.project) return data.projects.some((p) => p.id === place.project && !p.archived);
  if (place.space) return data.spaces.some((s) => s.id === place.space && !s.archived);
  return true;
}
