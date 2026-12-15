import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { addDays } from "@agenteschat/client/lib/calendar";
import { toYmd } from "@agenteschat/client/lib/format";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { routineDayRange } from "@/lib/calendar-search";
import { CALENDAR_NOW, pinFileClock } from "./clock";
import { ADA_ID, ATLAS_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

pinFileClock();
afterEach(() => cleanup());
const calendar = `/org/${ORG_ID}/calendar`;
const day = toYmd(CALENDAR_NOW);
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(6);
};

describe("the calendar's day", () => {
  test("the next three of eighty, every routine of the selected day, then the unfiltered list", async () => {
    const api = createFakeApi(seedState());
    const list = await api.routines.list(ORG_ID);
    const base = list.find((r) => r.trigger.type === "schedule" && r.active);
    if (!base) throw new Error("missing scheduled routine");
    const scheduled = Array.from({ length: 80 }, (_, i) => ({
      ...base,
      id: `day-${i}`,
      name: `Resumo regional ${i + 1}`,
      agentId: i % 2 ? ADA_ID : ATLAS_ID,
    }));
    api.routines.list = async () => [...list, ...scheduled];
    const range = api.calendar.range;
    api.calendar.range = async (org, from, to) => {
      const result = await range(org, from, to);
      const runs = scheduled.map(({ id, name, agentId, target }, i) => ({
        routineId: id,
        name,
        agentId,
        target,
        at: new Date(CALENDAR_NOW.getTime() + i * 60000).toISOString(),
      }));
      return { ...result, routines: [...runs, ...runs].filter((r) => r.at >= from && r.at < to) };
    };
    const { router } = await renderApp(calendar, { api });
    await settle(10);
    const preview = within(screen().getByRole("region", { name: "Rotinas de hoje" }));
    expect(preview.getAllByRole("link", { name: /Resumo regional/ })).toHaveLength(3);
    expect(preview.queryByText("Resumo regional 4")).toBeNull();
    await click(preview.getByRole("link", { name: "Ver as 80 do dia" }));
    expect(router.state.location.search).toMatchObject({ day, scheduled: true });
    expect(screen().getByRole("radio", { name: "Rotinas" }).getAttribute("aria-checked")).toBe("true");
    const forecast = within(screen().getByRole("region", { name: "Rotinas do dia" }));
    expect(forecast.getAllByRole("button", { name: /Resumo regional/ })).toHaveLength(80);
    expect(forecast.getAllByRole("button")[0]?.querySelector("time")?.dateTime).toBe(CALENDAR_NOW.toISOString());
    expect(screen().queryByRole("article", { name: "Revisar PR aberto" })).toBeNull();
    expect(screen().queryByRole("region", { name: "Próximas horas" })).toBeNull();
    const search = screen().getByPlaceholderText("Buscar rotinas");
    await act(async () => fireEvent.change(search, { target: { value: "regional 79" } }));
    await settle(3);
    expect(forecast.getAllByRole("button")).toHaveLength(1);
    await click(forecast.getByRole("button", { name: /Resumo regional 79/ }));
    expect(screen().getByRole("dialog", { name: /Resumo regional 79/ })).toBeTruthy();
    await act(async () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    await settle(4);
    await act(async () => fireEvent.change(search, { target: { value: "" } }));
    await click(screen().getByRole("button", { name: /^Remover qua/ }));
    expect(screen().getByRole("article", { name: "Revisar PR aberto" })).toBeTruthy();
    expect(screen().getByRole("article", { name: "Relatório mensal de reviews" })).toBeTruthy();
  }, 30000);

  test("a routine opens in place, a day picked in the month survives the trip through Routines", async () => {
    const api = createFakeApi(seedState());
    const { router } = await renderApp(calendar, { api });
    await settle(10);
    const routine = screen().getByRole("link", { name: /Erros do Sentry/ });
    expect(routine.getAttribute("href")).toContain("/routines?open=");
    await click(routine);
    expect(screen().getByRole("dialog", { name: /Erros do Sentry/ })).toBeTruthy();
    expect(router.state.location.pathname).toBe(calendar);
    await act(async () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    await settle(4);
    const next = addDays(CALENDAR_NOW, 1);
    const name = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full" }).format(next);
    await click(screen().getByRole("button", { name }));
    expect(screen().getByRole("region", { name: "Rotinas do dia" })).toBeTruthy();
    await click(screen().getByRole("radio", { name: "Rotinas" }));
    expect(router.state.location.search).toMatchObject({ day: toYmd(next) });
    expect(screen().getByRole("article", { name: "Revisar PR aberto" })).toBeTruthy();
    await click(screen().getByRole("radio", { name: "Agenda" }));
    expect(screen().getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
  });

  test("the two midnights of a selected day follow the calendar's chosen timezone", () => {
    expect(routineDayRange("2026-03-08", "America/New_York")).toEqual([
      "2026-03-08T05:00:00.000Z",
      "2026-03-09T04:00:00.000Z",
    ]);
    expect(routineDayRange("2026-11-01", "America/New_York")).toEqual([
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T05:00:00.000Z",
    ]);
  });

  test("create opens an event or a routine in place", async () => {
    await renderApp(calendar, { api: createFakeApi(seedState()) });
    await settle(8);
    for (const title of ["Novo evento", "Nova rotina"]) {
      const create = screen().getByRole("button", { name: "Criar" });
      await act(async () => fireEvent.keyDown(create, { key: "Enter" }));
      await settle(3);
      await click(screen().getByRole("menuitem", { name: new RegExp(title) }));
      expect(screen().getByRole("dialog", { name: title })).toBeTruthy();
      await act(async () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
      await settle(5);
    }
  });
});
