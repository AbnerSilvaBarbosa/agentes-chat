import { addDays, type CalendarView } from "@agenteschat/client/lib/calendar";
import { dateOnly, toYmd } from "@agenteschat/client/lib/format";
import { isTimeZone } from "@agenteschat/client/lib/routines";
import { zonedInstant } from "@agenteschat/ui";
import { openSearch } from "./open-param";

export type CalendarMode = CalendarView | "overview";
export type CalendarLocation = { day?: string; zone?: string };

/** Only an existing day. Explicit undefined drops an invalid value the router would otherwise keep. */
function location(search: Record<string, unknown>): CalendarLocation {
  return {
    day: typeof search.day === "string" && toYmd(dateOnly(search.day)) === search.day ? search.day : undefined,
    zone: typeof search.zone === "string" && isTimeZone(search.zone) ? search.zone : undefined,
  };
}

export function calendarSearch(
  search: Record<string, unknown>,
): CalendarLocation & { open?: string | number; view?: CalendarMode } {
  const { view } = search;
  return {
    ...openSearch(search),
    ...location(search),
    view:
      view === "week" || view === "month" || view === "day" || view === "agenda" || view === "overview"
        ? view
        : undefined,
  };
}

export function routineSearch(
  search: Record<string, unknown>,
): CalendarLocation & { open?: string | number; scheduled?: boolean } {
  const spot = location(search);
  return { ...openSearch(search), ...spot, scheduled: spot.day && search.scheduled === true ? true : undefined };
}

/** The two midnights can have different UTC offsets. Both screens need the very same day. */
export function routineDayRange(day: string, zone: string) {
  const next = toYmd(addDays(dateOnly(day), 1));
  return [zonedInstant(day, "00:00", zone).toISOString(), zonedInstant(next, "00:00", zone).toISOString()] as const;
}
