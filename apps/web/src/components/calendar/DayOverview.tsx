import { type CalendarRange, useCalendar } from "@agenteschat/client";
import { type CalItem, dayEntries, onDay, routinePreview, sameDay, viewDays } from "@agenteschat/client/lib/calendar";
import { formatTime, toYmd } from "@agenteschat/client/lib/format";
import {
  AvatarStack,
  Button,
  CountBadge,
  Disclosure,
  EmptyState,
  Icon,
  Popover,
  useElementWidth,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useActors } from "@/components/actors";
import { DetailsLink } from "@/components/details-link";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { routineDayRange } from "@/lib/calendar-search";
import { timeRange } from "./EventChip";
import "./day-overview.css";

/** Only commitments put a dot on a day. Forecasts have their own place below. */
export function AgendaWeek({
  focus,
  today,
  items,
  onPick,
}: {
  focus: Date;
  today: Date;
  items: CalItem[];
  onPick: (day: Date) => void;
}) {
  const { t, i18n } = useTranslation();
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: "short" });
  const full = new Intl.DateTimeFormat(i18n.language, { dateStyle: "full" });
  return (
    <nav className="cal-strip" aria-label={t("calendar.miniMonth")}>
      {viewDays("week", focus).map((day) => {
        const marks = items.filter((item) => onDay(item, day)).slice(0, 3);
        return (
          <Button
            variant="bare"
            key={toYmd(day)}
            className="cal-strip__day"
            aria-current={sameDay(day, today) ? "date" : undefined}
            aria-pressed={sameDay(day, focus)}
            aria-label={full.format(day)}
            onClick={() => onPick(day)}
          >
            <span className="cal-strip__weekday">{weekday.format(day).replace(/\.$/, "")}</span>
            <span className="cal-strip__num tabular">{day.getDate()}</span>
            <span className="cal-strip__marks" aria-hidden="true">
              {marks.map((item) => (
                <span key={item.key} />
              ))}
            </span>
          </Button>
        );
      })}
    </nav>
  );
}

function DayRoutines({
  day,
  zone,
  today,
  now,
  compact,
}: {
  day: string;
  zone: string;
  today: boolean;
  now: Date;
  compact: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const actors = useActors();
  const range = useCalendar(org.id, ...routineDayRange(day, zone));
  const { preview, total } = useMemo(() => routinePreview(range.data?.routines ?? [], now), [range.data, now]);
  if (range.isError && !range.data) return <ErrorState error={range.error} onRetry={() => void range.refetch()} />;
  if (range.isLoading || range.isPlaceholderData) return <LoadingList count={1} />;
  if (!total) return null;
  const label = t(today ? "calendar.todayRoutines" : "calendar.dayRoutines");
  const more = total > preview.length;
  const list = (
    <>
      {preview.map((slot) => {
        const agent = { type: "agent" as const, id: slot.agentId };
        const time = formatTime(i18n.language, slot.at, zone);
        return (
          <DetailsLink
            key={slot.routineId}
            item={{ kind: "routine", id: slot.routineId }}
            className="cal-forecast__link"
          >
            {actors.avatar(agent, "sm")}
            <span>
              <strong>{slot.name}</strong>
              <span className="small muted">{t("calendar.upcomingMeta", { day: actors.name(agent), time })}</span>
            </span>
          </DetailsLink>
        );
      })}
      <Link
        to="/org/$orgId/routines"
        params={{ orgId: org.id }}
        search={{ day, zone, scheduled: more || undefined }}
        className="cal-forecast__all"
      >
        {more ? t("calendar.seeDayRoutines", { total }) : t("calendar.allRoutines")}
        <Icon name="arrowRight" size={16} />
      </Link>
    </>
  );
  if (compact) {
    const agents = [...new Set(preview.map((slot) => slot.agentId))];
    return (
      <Disclosure
        className="cal-forecast"
        face={<AvatarStack>{agents.map((id) => actors.avatar({ type: "agent", id }))}</AvatarStack>}
        summary={label}
        end={<CountBadge>{total}</CountBadge>}
      >
        {list}
      </Disclosure>
    );
  }
  return (
    <aside className="cal-forecast cal-forecast--side" aria-label={label}>
      <h2 className="cal-forecast__title">
        {label}
        <CountBadge>{total}</CountBadge>
      </h2>
      {list}
    </aside>
  );
}

type Proposal = CalendarRange["proposals"][number];

export function DayOverview({
  focus,
  today,
  now,
  instant,
  zone,
  items,
  proposal,
  openKey,
  onOpenKey,
  details,
  onClearFilters,
}: {
  focus: Date;
  today: Date;
  /** The calendar's wall clock, and the instant for the forecast query. */
  now: Date;
  instant: Date;
  zone: string;
  items: CalItem[];
  proposal?: { value: Proposal; start: Date; end: Date; card: ReactNode };
  openKey: string | null;
  onOpenKey: (key: string | null) => void;
  details: (item: CalItem) => ReactNode;
  onClearFilters?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const actors = useActors();
  const [body, width] = useElementWidth<HTMLDivElement>();
  const compact = Boolean(width && width < 640);
  const current = sameDay(focus, today);
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: "long" }).format(focus);
  const at = (date: Date) => formatTime(i18n.language, date.toISOString());
  const rows: { key: string; start: Date; allDay: boolean; node: ReactNode }[] = [];
  for (const { key, item } of dayEntries(items, focus)) {
    const title =
      item.kind === "deadline" ? t("calendar.deadline", { number: item.issueNumber, title: item.title }) : item.title;
    const time = item.allDay ? t("calendar.allDay") : timeRange(i18n.language, item);
    const people = item.people.length ? item.people : item.owner ? [item.owner] : [];
    const meta = item.location || (item.owner ? actors.name(item.owner) : null);
    const icon =
      item.kind === "reminder" ? "bell" : item.kind === "deadline" ? "issues" : item.recurring ? "repeat" : "calendar";
    const past = item.kind === "reminder" ? item.start <= now : item.end <= now;
    rows.push({
      key,
      start: item.start,
      allDay: item.allDay,
      node: (
        <Popover
          key={key}
          open={openKey === key}
          onOpenChange={(open) => onOpenKey(open ? key : null)}
          label={title}
          side="right"
          align="start"
          className="cal-pop"
          trigger={
            <Button
              variant="bare"
              className="cal-entry"
              data-past={past || undefined}
              aria-label={item.allDay ? t("calendar.allDayAria", { title }) : t("calendar.eventAria", { title, time })}
            >
              <span className="cal-entry__when tabular">
                {item.allDay ? time : at(item.start)}
                {!item.allDay && item.kind === "event" && <span className="small muted">{at(item.end)}</span>}
              </span>
              <Icon name={icon} size={16} className="cal-entry__icon" />
              <span className="cal-entry__text">
                <strong>{title}</strong>
                {meta && <span className="muted">{meta}</span>}
              </span>
              {people.length > 0 && (
                <AvatarStack>{people.slice(0, 3).map((person) => actors.avatar(person))}</AvatarStack>
              )}
            </Button>
          }
        >
          {details(item)}
        </Popover>
      ),
    });
  }
  if (proposal) {
    const { value, start, end, card } = proposal;
    const agent = { type: "agent" as const, id: value.agentId };
    const key = `proposal-${value.id}`;
    const row = {
      key,
      start,
      allDay: false,
      node: (
        <Popover
          key={key}
          label={t("calendar.proposal")}
          side="right"
          align="start"
          trigger={
            <Button variant="bare" className="cal-entry">
              <span className="cal-entry__when tabular">
                {at(start)}
                <span className="small muted">{at(end)}</span>
              </span>
              <Icon name="calendar" size={16} className="cal-entry__icon" />
              <span className="cal-entry__text">
                <strong>{value.title}</strong>
                <span className="muted">{t("calendar.proposal")}</span>
              </span>
              {actors.avatar(agent)}
            </Button>
          }
        >
          {card}
        </Popover>
      ),
    };
    const after = rows.findIndex((r) => !r.allDay && r.start > start);
    rows.splice(after < 0 ? rows.length : after, 0, row);
  }
  const future = rows.findIndex((r) => !r.allDay && r.start > now);
  const showNow = current && rows.some((row) => !row.allDay);
  const line = (
    <time className="cal-overview__now tabular" dateTime={instant.toISOString()} title={t("calendar.now")}>
      {at(now)}
    </time>
  );
  return (
    <div className="cal-overview" ref={body} data-compact={compact || undefined}>
      <DayRoutines day={toYmd(focus)} zone={zone} today={current} now={instant} compact={compact} />
      <section className="cal-overview__events">
        <h2 className="cal-overview__title" aria-live="polite">
          {current ? (
            <>
              {t("calendar.today")}
              <span className="muted">{`, ${weekday}`}</span>
            </>
          ) : (
            weekday
          )}
        </h2>
        {!rows.length && (
          <EmptyState
            size="panel"
            actions={onClearFilters && <Button onClick={onClearFilters}>{t("filters.clearAll")}</Button>}
          >
            {t(onClearFilters ? "calendar.noResults" : "calendar.emptyDay")}
          </EmptyState>
        )}
        {rows.map((r, i) => (
          <div key={r.key}>
            {showNow && i === future && line}
            {r.node}
          </div>
        ))}
        {showNow && future === -1 && line}
      </section>
    </div>
  );
}
