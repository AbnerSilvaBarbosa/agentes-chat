import { type Widget, type WidgetSpec, widgetWaiting } from "@agenteschat/client";
import { clipText, kpiText } from "@agenteschat/ui/widgets/spec";
import { parseDay, shareParts } from "../dashboards/kinds";
import { formatWidgetNumber, formatWithUnit, goalShare, shownWidgetTitle, widgetTones } from "../dashboards/logic";
import { type AgentColor, previewOf } from "../shared/logic";

/**
 * All the widget extension and the launcher get (ADR 0307). The key is local to this choice on this phone.
 * Keep this an allowlist: even a card with no data must never fall back to the prompt, failure detail or history.
 */
export interface HomeCard {
  key: string;
  title: string;
  value: string;
  lines: string[];
  stamp: string;
  status: string;
  light: string;
  dark: string;
  chart?: Chart;
}

/** Fractions in drawing order. Both native views can draw at their own size, in the agent's own ink. */
interface Chart {
  style: "line" | "bars" | "goal" | "share";
  points: number[];
  /** Height of zero for bars that go below it. */
  zero?: number;
}

const line = (s: string) => clipText(previewOf(s), 128);
const pair = (a: string, b?: string) => [a, b].filter(Boolean).join(" · ");

/** Include zero on a bar chart and use all the height for a trend, even below zero. */
function series(style: "line" | "bars", values?: number[]): Chart | undefined {
  if (!values?.length || (style === "line" && values.length < 2)) return;
  const low = style === "bars" ? Math.min(0, ...values) : Math.min(...values);
  const high = style === "bars" ? Math.max(0, ...values) : Math.max(...values);
  const points = values.map((n) => (low === high ? (style === "line" ? 0.5 : 0) : (n - low) / (high - low)));
  return { style, points, ...(style === "bars" && low < 0 ? { zero: -low / (high - low) } : {}) };
}

type Content = Pick<HomeCard, "value" | "lines" | "chart">;

/** A single reading with its context, or the first few rows for a list. The whole card opens on tap. */
function content(spec: WidgetSpec, locale: string): Content {
  const number = (v: number) => formatWidgetNumber(v, locale);
  const rows = (lines: string[]): Content => ({ value: "", lines: lines.slice(0, 4) });
  switch (spec.kind) {
    case "kpi":
      return {
        value: kpiText(spec, number(spec.value)),
        lines: [pair(spec.delta?.text ?? "", spec.note)],
        chart: series("line", spec.spark),
      };
    case "goal":
      return {
        value: `${number(spec.pct)}%`,
        lines: [spec.line],
        chart: { style: "goal", points: [goalShare(spec.pct)] },
      };
    case "line":
    case "bars": {
      const i = (spec.kind === "bars" ? spec.alertIndex : undefined) ?? spec.values.length - 1;
      return {
        value: formatWithUnit(spec.values[i] ?? 0, spec.unit, locale),
        lines: [pair(spec.labels[i] ?? "", spec.note)],
        chart: series(spec.kind, spec.values),
      };
    }
    case "days": {
      const end = parseDay(spec.end);
      return {
        value: formatWithUnit(spec.values.at(-1) ?? 0, spec.unit, locale),
        lines: [end ? end.toLocaleDateString(locale, { timeZone: "UTC", month: "short", day: "numeric" }) : spec.end],
        chart: series("bars", spec.values.slice(-14)),
      };
    }
    case "list":
      return rows(spec.rows.map((r) => pair(r.text, r.meta)));
    case "text":
      return rows(spec.items);
    case "stats":
      return rows(spec.items.map((item) => pair(item.label, kpiText({ ...item, kind: "kpi" }, number(item.value)))));
    case "rank":
      return rows(spec.rows.map((r) => pair(r.label, formatWithUnit(r.value, spec.unit, locale))));
    case "status": {
      // Surface the failure even if the service is the last of many.
      const priority = { down: 0, warn: 1, ok: 2 };
      return rows(
        [...spec.rows].sort((a, b) => priority[a.state] - priority[b.state]).map((r) => pair(r.label, r.value)),
      );
    }
    case "funnel": {
      const last = spec.steps.at(-1);
      return {
        value: number(last?.value ?? 0),
        lines: [last?.label ?? ""],
        chart: series(
          "bars",
          spec.steps.map((s) => s.value),
        ),
      };
    }
    case "share": {
      const parts = shareParts(spec.parts);
      return {
        ...rows(parts.map((part) => pair(part.label, `${part.pct}%`))),
        chart: { style: "share", points: parts.map((p) => p.share) },
      };
    }
  }
}

export type CardSource = Pick<Widget, "kind" | "title" | "spec" | "refreshedAt" | "status" | "wait">;

export function homeCard(
  key: string,
  w: CardSource,
  color: AgentColor | Pick<HomeCard, "light" | "dark">,
  locale: string,
  say: (key: string) => string,
): HomeCard {
  const status = widgetWaiting(w)
    ? say("agora.sections.waiting")
    : w.status === "failed"
      ? say("widgets.status.failed")
      : w.status === "ok" && w.spec
        ? ""
        : say(w.status === "updating" ? "widgets.doing.updating" : "widgets.doing.building");
  const data: Content = w.spec ? content(w.spec, locale) : { value: "", lines: [] };
  // An absolute date and time stay accurate while the phone is offline or the app is asleep.
  const at = w.refreshedAt && new Date(w.refreshedAt);
  return {
    key,
    title: line(shownWidgetTitle(w.title, w.kind, say)),
    value: clipText(data.value, 64),
    lines: data.lines.map(line).filter(Boolean),
    stamp:
      at && Number.isFinite(at.getTime())
        ? at.toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
        : "",
    status,
    light: typeof color === "string" ? widgetTones(color, false).stroke : color.light,
    dark: typeof color === "string" ? widgetTones(color, true).stroke : color.dark,
    ...(data.chart ? { chart: data.chart } : {}),
  };
}
