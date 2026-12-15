import { addDays, type CalendarView } from "@agenteschat/client/lib/calendar";
import { dateOnly, toYmd } from "@agenteschat/client/lib/format";
import { isTimeZone } from "@agenteschat/client/lib/routines";
import { zonedInstant } from "@agenteschat/ui";
import { openSearch } from "./open-param";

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
): CalendarLocation & { open?: string | number; view?: CalendarView } {
  const { view } = search;
  return {
    ...openSearch(search),
    ...location(search),
    view: view === "week" || view === "month" || view === "day" || view === "agenda" ? view : undefined,
  };
}

export function routineSearch(
  search: Record<string, unknown>,
): CalendarLocation & { open?: string | number; scheduled?: boolean } {
  const spot = location(search);
  return { ...openSearch(search), ...spot, scheduled: spot.day && search.scheduled === true ? true : undefined };
}

/** A half-open range of calendar dates. Each midnight has its own UTC offset. */
export function calendarBounds(from: Date, to: Date, zone: string) {
  const midnight = (d: Date) => zonedInstant(toYmd(d), "00:00", zone).toISOString();
  return [midnight(from), midnight(to)] as const;
}

export function routineDayRange(day: string, zone: string) {
  const start = dateOnly(day);
  return calendarBounds(start, addDays(start, 1), zone);
}
