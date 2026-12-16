/**
 * Test fake — issues, routines and calendar.
 * Mirrors these endpoints (shapes in `api/types.ts`):
 * - Issues: `GET …/issues?q`, `GET …/issues/{number}`, `POST …/issues`, `PATCH …/issues/{id}`,
 *   `PUT …/issues/{id}/criteria/{criterionId} { done }`, `GET|POST …/issues/{id}/activity`,
 *   `POST …/issues/{id}/ask-agent { agentId }` (assigns, moves to "Em andamento", starts the run);
 *   board columns: `GET|POST …/issue-columns`, `PATCH|DELETE …/issue-columns/{id}`;
 *   projects: `GET|POST …/issue-projects`, `PATCH|DELETE …/issue-projects/{id}`, `GET …/issues?projectId`.
 *   a company's Painel: `GET …/issue-spaces/{id}/dashboard?days`, counted from the tasks of its boards (stages,
 *   total, unassigned, late); the rest comes from `dashboard`, what a test puts in `state.companyDashboard`.
 * - Routines: `GET|POST …/routines`, `POST …/routines/parse-schedule|parse-rule { phrase }` → cron, rule and
 *   description in the workspace time zone (phrases looked up in a table, standing in for the model),
 *   `PATCH …/routines/{id} { active }`, `POST …/routines/{id}/run`, `GET …/routines/{id}/runs`.
 * - Calendar: `GET …/calendar?from&to` → events, routine runs, issue deadlines and agent proposals;
 *   `POST …/calendar/events`, `POST …/calendar/proposals/{id}/confirm|dismiss`.
 * Nothing runs: "Rodar agora" and "Pedir à Ada" only change local state. Seeded in development only.
 */

import type {
  Actor,
  ApiClient,
  ApiRule,
  BoardAlert,
  CalendarEvent,
  CalendarProposal,
  CompanyDashboard,
  FactoryCompany,
  Issue,
  IssueActivity,
  IssueColumn,
  IssueColumnTemplate,
  IssuePatch,
  IssueProjectRef,
  IssueSpaceRef,
  IssueStatus,
  Routine,
  RoutineHook,
  RoutineRun,
  RoutineRunCall,
  RuleInfo,
  ScheduleParse,
  WaitingTask,
  WebhookProvider,
  WebhookSetup,
} from "@agenteschat/client";
import { ApiError } from "@agenteschat/client";
import { nextOccurrences } from "@agenteschat/ui/recurrence";
import { fromApiRule } from "../../src/lib/recurrence";
import { clone, type MockContext, MockNotFoundError, minutesAgo, mockId, perOrg } from "./context";

const DAY_LABEL = [
  "Todo domingo",
  "Toda segunda-feira",
  "Toda terça-feira",
  "Toda quarta-feira",
  "Toda quinta-feira",
  "Toda sexta-feira",
  "Todo sábado",
];
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WORKDAYS = ["MO", "TU", "WE", "TH", "FR"];
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * What the mock server's schedule reader answers for the phrases tests type:
 * a lookup table standing in for the model (the browser never reads phrases).
 */
const PHRASES: Record<string, Omit<ApiRule, "timezone">> = {
  "toda segunda às 9h": { freq: "weekly", byWeekday: ["MO"], times: ["09:00"] },
  "dias úteis às 18h": { freq: "daily", byWeekday: WORKDAYS, times: ["18:00"] },
  "dias úteis às 8h30": { freq: "daily", byWeekday: WORKDAYS, times: ["08:30"] },
  "dia 1 às 8h": { freq: "monthly", byMonthDay: [1], times: ["08:00"] },
};
const UNREADABLE = "Não entendi. Tente “toda segunda às 9h” ou “dias úteis às 18h”.";

/** A webhook routine's address, as the server makes them (a 43-character token). */
const hookUrl = () => `https://app.agentes.test/api/hooks/${mockId("hook").padEnd(43, "x").slice(0, 43)}`;
/** The workspace's webhook of a service: none made yet until `ensureWebhook`. */
const webhookOf = (s: { webhooks: Map<WebhookProvider, WebhookSetup> }, provider: WebhookProvider) => {
  const setup = s.webhooks.get(provider) ?? {
    provider,
    id: null,
    url: null,
    secret: null,
    receivedAt: null,
    refusedAt: null,
    secretSet: false,
    canManage: true,
    oneClick: false,
  };
  s.webhooks.set(provider, setup);
  return setup;
};

const hookOf = (s: { hooks: Map<string, RoutineHook> }, routineId: string) => {
  const hook = s.hooks.get(routineId) ?? {
    url: hookUrl(),
    signed: false,
    methods: ["POST"],
    groupBy: null,
    trusted: false,
    calls: [],
  };
  s.hooks.set(routineId, hook);
  return hook;
};

/** What a new routine carries besides what it was made with (ADR 0053: state, week, where it runs). */
const routineDefaults = (): Pick<
  Routine,
  | "access"
  | "report"
  | "pausedReason"
  | "failuresInRow"
  | "state"
  | "waitingFor"
  | "brain"
  | "health"
  | "canSeeDetails"
  | "canManage"
  | "lastRun"
  | "recentRuns"
  | "usage"
> => ({
  access: "read",
  report: "when_new",
  pausedReason: null,
  failuresInRow: 0,
  state: "active",
  waitingFor: null,
  brain: { kind: "model", machineName: null },
  health: { ok: 0, silent: 0, failed: 0, skipped: 0, missed: 0, total: 0 },
  canSeeDetails: true,
  canManage: true,
  lastRun: null,
  recentRuns: [],
  usage: { runs: 0, tokens: 0, costNanoUsd: 0, billedTo: "api" },
});

/** A finished run of the new shape. */
export const routineRun = (over: Partial<RoutineRun> & Pick<RoutineRun, "at" | "status">): RoutineRun => ({
  id: mockId("run"),
  code: null,
  summary: "",
  brain: "model",
  link: null,
  finishedAt: over.at,
  ...over,
});

const isWorkdays = (days: string[] | undefined) => days?.length === 5 && WORKDAYS.every((d) => days.includes(d));

/** A rule's `m h dom * dow` (the mock's own cron, from the structure). */
function cronOf(rule: Pick<ApiRule, "freq" | "byWeekday" | "byMonthDay" | "times">) {
  const [h, m] = (rule.times?.[0] ?? "09:00").split(":").map(Number);
  const days = rule.byWeekday ?? [];
  const dow = isWorkdays(days) ? "1-5" : days.length ? days.map((d) => WEEKDAY_CODES.indexOf(d)).join(",") : "*";
  const dom = rule.freq === "monthly" && rule.byMonthDay?.length ? String(rule.byMonthDay[0]) : "*";
  return `${m} ${h} ${dom} * ${dow}`;
}

/** A rule's description, in Portuguese (the mock's own wording, from the structure). */
function describeOf(rule: Pick<ApiRule, "freq" | "byWeekday" | "byMonthDay" | "times">) {
  const at = `às ${rule.times?.[0] ?? "09:00"}`;
  const days = rule.byWeekday ?? [];
  if (isWorkdays(days)) return `De segunda a sexta, ${at}`;
  if (days.length === 1) return `${DAY_LABEL[WEEKDAY_CODES.indexOf(days[0] as string)]}, ${at}`;
  if (rule.freq === "monthly" && rule.byMonthDay?.length) return `Todo dia ${rule.byMonthDay[0]}, ${at}`;
  return `Todos os dias, ${at}`;
}

/** The mock's `parse-schedule`: a phrase looked up in the table. */
export function parseSchedulePhrase(phrase: string, timezone = "America/Sao_Paulo"): ScheduleParse {
  const rule = PHRASES[phrase.trim().toLowerCase()];
  if (!phrase.trim()) return { ok: false, error: "Escreva quando a rotina deve rodar." };
  if (!rule) return { ok: false, error: UNREADABLE };
  return { ok: true, cron: cronOf(rule), description: describeOf(rule), timezone };
}

/** Next time a `m h dom * dow` cron fires after `from` (local time). */
export function nextCronRun(cron: string, from: Date): Date | null {
  const [m, h, dom, , dow] = cron.split(" ");
  const minute = Number(m);
  const hour = Number(h);
  if (Number.isNaN(minute) || Number.isNaN(hour)) return null;
  const okDay = (d: Date) => {
    if (dom && dom !== "*" && d.getDate() !== Number(dom)) return false;
    if (dow === "1-5") return d.getDay() >= 1 && d.getDay() <= 5;
    if (dow && dow !== "*") return d.getDay() === Number(dow);
    return true;
  };
  const d = new Date(from);
  d.setSeconds(0, 0);
  for (let i = 0; i < 400; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, hour, minute);
    if (c > from && okDay(c)) return c;
  }
  return null;
}

/**
 * When a schedule runs next after `from`, as the server reads it: by its rule, in the routine's own zone (as
 * `describe-rule`'s next runs), else by its cron in the machine's zone.
 */
function nextScheduleRun(trigger: Routine["trigger"], from: Date): Date | null {
  if (trigger.type !== "schedule") return null;
  if (!trigger.rule) return nextCronRun(trigger.cron, from);
  return nextOccurrences(fromApiRule(trigger.rule, localYmd(from)), new Date(from.getTime() + 1), 1)[0] ?? null;
}

export function startOfWeek(d: Date) {
  const day = (d.getDay() + 6) % 7; // Monday = 0
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
}

const STAGES: IssueStatus[] = ["todo", "in_progress", "in_review", "done", "canceled"];
/** The two templates every workspace starts with, as the server seeds them. */
const SEEDED_TEMPLATES: IssueColumnTemplate[] = [
  {
    id: "tpl-kanban",
    name: "Kanban",
    seeded: true,
    columns: [
      { name: "A fazer", stage: "todo" },
      { name: "Em andamento", stage: "in_progress" },
      { name: "Em revisão", stage: "in_review" },
      { name: "Concluído", stage: "done" },
    ],
  },
  {
    id: "tpl-dev",
    name: "Desenvolvimento",
    seeded: true,
    columns: [
      { name: "Backlog", stage: "todo" },
      { name: "Ready for dev", stage: "in_progress" },
      { name: "QA", stage: "in_review" },
      { name: "Concluído", stage: "done" },
    ],
  },
];
/** Every org starts with one unnamed column per stage (ids `col-<stage>`). */
const defaultColumns = (): IssueColumn[] =>
  STAGES.map((stage) => ({
    id: `col-${stage}`,
    stage,
    name: null,
    position: 0,
    projectId: null,
    waitsForPerson: false,
  }));
/** Board order: by stage, then position. */
const boardOrder = (cols: IssueColumn[]) =>
  [...cols].sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || a.position - b.position);

/**
 * The column a task waits in, as the engine reads it (`effectiveColumnSql`): its own column when it is in the board's
 * set and in its stage, else the first of its stage in the board's own set or the workspace's. Null when the task is
 * not open or the column is not flagged.
 */
function waitingOf(s: { columns: IssueColumn[] }, i: Issue): IssueColumn | null {
  if (i.status !== "todo" && i.status !== "in_progress" && i.status !== "in_review") return null;
  const own = s.columns.filter((c) => c.projectId !== null && c.projectId === i.project?.id);
  const set = boardOrder(own.length > 0 ? own : s.columns.filter((c) => c.projectId === null));
  const column = set.find((c) => c.id === i.columnId && c.stage === i.status) ?? set.find((c) => c.stage === i.status);
  return column?.waitsForPerson ? column : null;
}

/**
 * The column a task sits in, as the engine reads it (`effectiveColumnSql`), whatever its stage: the key the list's
 * `columns` filter matches is its name in lower case, or `stage:<stage>` for a column with no name.
 */
function columnKeyOf(s: { columns: IssueColumn[] }, i: Issue): string {
  const own = s.columns.filter((c) => c.projectId !== null && c.projectId === i.project?.id);
  const set = boardOrder(own.length > 0 ? own : s.columns.filter((c) => c.projectId === null));
  const column = set.find((c) => c.id === i.columnId && c.stage === i.status) ?? set.find((c) => c.stage === i.status);
  return column?.name?.trim().toLowerCase() || `stage:${i.status}`;
}

/** The board and the company of a live task: not canceled, on a board and in a company that are not archived. */
function livePlace(s: Pick<Store, "projects" | "spaces">, i: Issue) {
  if (i.status === "canceled") return null;
  const board = s.projects.find((p) => p.id === i.project?.id);
  const space = board && !board.archived ? s.spaces.find((sp) => sp.id === board.spaceId) : undefined;
  return board && space && !space.archived ? { board, space } : null;
}

interface Store {
  issues: Issue[];
  columns: IssueColumn[];
  /** None until a test makes one, as a workspace that never used projects. */
  projects: IssueProjectRef[];
  /** The companies the boards are grouped under; none until a test makes one. */
  spaces: IssueSpaceRef[];
  activity: Map<string, IssueActivity[]>;
  /** The boards' alert rules (ADR 9301 addendum), each with its board. */
  alerts: (BoardAlert & { projectId: string })[];
  routines: Routine[];
  runs: Map<string, RoutineRun[]>;
  /** A webhook run's calls, by its id. */
  runCalls: Map<string, RoutineRunCall[]>;
  /** Webhook routines' addresses and calls. */
  hooks: Map<string, RoutineHook>;
  /** GitHub's and Sentry's webhooks of the workspace. */
  webhooks: Map<WebhookProvider, WebhookSetup>;
  events: CalendarEvent[];
  proposals: CalendarProposal[];
}

export function createMockPlanning(
  ctx: MockContext,
  record: (method: string, ...args: unknown[]) => void = () => {},
  /** What a test says a company's Painel holds beyond the counts the fake makes (times, weeks, cost). */
  dashboard: (spaceId: string, days: 7 | 30 | 90) => Partial<CompanyDashboard> | undefined = () => undefined,
): Pick<ApiClient, "issues" | "routines" | "calendar"> {
  /** The sets this fake workspace holds: the two it starts with, then the ones a test makes. */
  const templates: IssueColumnTemplate[] = clone(SEEDED_TEMPLATES);
  /** A set's name is unique in any capitals, as the server's index has it. */
  const takenName = (name: string, except?: string) => {
    if (templates.some((t) => t.id !== except && t.name.toLowerCase() === name.trim().toLowerCase()))
      throw new ApiError(400, "issue_template.name_taken", `There is already a template named "${name}"`, { name });
  };
  const me = async (): Promise<Actor> => ({ type: "person", id: (await ctx.lookup.me())?.user.id ?? "me" });
  const store = perOrg<Store>(async (orgId) => {
    const s: Store = {
      issues: [],
      columns: defaultColumns(),
      projects: [],
      spaces: [],
      activity: new Map(),
      alerts: [],
      routines: [],
      runs: new Map(),
      runCalls: new Map(),
      hooks: new Map(),
      webhooks: new Map(),
      events: [],
      proposals: [],
    };
    if (!ctx.seed) return s;
    const [agents, members, channels] = await Promise.all([
      ctx.lookup.agents(orgId),
      ctx.lookup.members(orgId),
      ctx.lookup.channels(orgId),
    ]);
    const now = ctx.now();
    const agent = (i: number): Actor => ({ type: "agent", id: agents[i % Math.max(1, agents.length)]?.id ?? "agent" });
    const person = (i: number): Actor => ({
      type: "person",
      id: members[i % Math.max(1, members.length)]?.userId ?? "me",
    });
    /** These members, none past the last: a list of people names each one once, as the server keeps them. */
    const people = (...at: number[]): Actor[] =>
      at.flatMap((i) => members[i] ?? []).map((m) => ({ type: "person" as const, id: m.userId }));
    const day = (offset: number) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const channel = channels[0]?.id ?? null;
    let n = 125;
    const issue = (over: Partial<Issue> & Pick<Issue, "title" | "status">): Issue => ({
      id: mockId("iss"),
      number: ++n,
      columnId: `col-${over.status}`,
      boardRank: -n,
      description: "",
      priority: "normal",
      assignees: [],
      labels: [],
      dueDate: null,
      criteria: [],
      createdBy: person(0),
      source: { type: "manual" },
      channelId: null,
      pullRequests: [],
      githubUrl: null,
      artifacts: [],
      createdAt: minutesAgo(now, 3000 - n),
      updatedAt: minutesAgo(now, 600 - n),
      ...over,
    });
    s.issues.push(
      issue({ title: "Organizar o roadmap do trimestre", status: "done", assignees: [agent(3)] }),
      issue({
        title: "Resumo semanal de erros do Sentry no #eng",
        status: "done",
        assignees: [agent(1)],
        labels: ["ops"],
      }),
      issue({
        title: "Login devolve 401 depois do deploy das 9h",
        status: "in_review",
        assignees: [agent(0)],
        priority: "high",
        labels: ["bug"],
        dueDate: day(0),
        pullRequests: [{ number: 42, url: "https://github.com/acme/app/pull/42", openedBy: agent(0) }],
      }),
      issue({
        title: "Timeout no agendamento em horários de pico",
        status: "in_progress",
        assignees: [agent(0)],
        labels: ["bug"],
        dueDate: day(2),
        pullRequests: [{ number: 44, url: "https://github.com/acme/app/pull/44", openedBy: agent(0) }],
        criteria: [
          { id: mockId("crit"), text: "Responde em 2 s no pico", done: true, doneBy: agent(0) },
          { id: mockId("crit"), text: "Teste de carga", done: false },
        ],
        // The agent is on it now (a live run): its card on the board says so.
        work: {
          agentId: agent(0).id,
          runId: null,
          state: "running",
          since: minutesAgo(now, 6),
          steps: [{ tool: "update_issue", detail: "#129", at: minutesAgo(now, 2) }],
        },
      }),
      issue({
        title: "Revisar textos do onboarding",
        status: "in_progress",
        assignees: [person(1)],
        labels: ["produto"],
      }),
      issue({
        title: "Confirmação do agendamento por WhatsApp",
        status: "todo",
        priority: "high",
        assignees: [person(1)],
        labels: ["produto", "agendamento"],
        dueDate: day(4),
        description:
          "31 reviews da semana pedem confirmação por WhatsApp e 12 citam faltas de pacientes. Enviar uma mensagem 24 h antes da consulta com botões para confirmar ou remarcar.",
        criteria: [
          "Mensagem enviada 24 h antes da consulta, no fuso da clínica",
          "Botões “Confirmar” e “Remarcar”, e a resposta atualiza a agenda",
          "Paciente sem WhatsApp recebe SMS",
          "Relatório semanal de faltas no Drive",
        ].map((text) => ({ id: mockId("crit"), text, done: false })),
        createdBy: person(1),
        source: channel ? { type: "message", channelId: channel, messageId: "m-1" } : { type: "manual" },
        channelId: channel,
      }),
      issue({
        title: "Tabela de concorrentes atualizada",
        status: "todo",
        assignees: [agent(2)],
        labels: ["pesquisa"],
        dueDate: day(10),
      }),
    );
    const wa = s.issues.find((i) => i.criteria.length) as Issue;
    s.activity.set(wa.id, [
      {
        id: mockId("act"),
        kind: "comment",
        author: person(1),
        text: "Os números estão na tabela de reviews. Prioridade alta para o trimestre.",
        createdAt: minutesAgo(now, 1400),
      },
    ]);
    const target = channel ? ({ type: "channel", channelId: channel } as const) : ({ type: "dm" } as const);
    const routine = (over: Partial<Routine> & Pick<Routine, "name" | "agentId" | "trigger">): Routine => {
      const r: Routine = {
        ...routineDefaults(),
        id: mockId("rt"),
        prompt: "",
        target,
        active: true,
        nextRunAt: null,
        createdAt: minutesAgo(now, 20000),
        ...over,
      };
      if (!r.active) r.state = "paused";
      if (r.active) r.nextRunAt = nextScheduleRun(r.trigger, now)?.toISOString() ?? null;
      return r;
    };
    const sched = (phrase: string) => {
      const p = parseSchedulePhrase(phrase) as Extract<ScheduleParse, { ok: true }>;
      const rule = { ...(PHRASES[phrase] as Omit<ApiRule, "timezone">), timezone: p.timezone };
      return {
        type: "schedule" as const,
        phrase,
        rule,
        cron: p.cron,
        timezone: p.timezone,
        description: p.description,
      };
    };
    const run = (mins: number, summary: string, status: RoutineRun["status"] = "reported", code?: string): RoutineRun =>
      routineRun({ at: minutesAgo(now, mins), status, summary, ...(code ? { code } : {}) });
    const weekly = routine({
      name: "Resumo da semana",
      agentId: agent(3).id,
      prompt: "Resuma o que aconteceu na semana: decisões, issues fechadas e o que ficou pendente.",
      trigger: sched("toda segunda às 9h"),
      ownActions: ["SLACK_SEND_MESSAGE"],
    });
    const errors = routine({
      name: "Erros do Sentry do dia",
      agentId: agent(1).id,
      trigger: sched("dias úteis às 18h"),
    });
    const pr = routine({
      name: "Revisar PR aberto",
      agentId: agent(0).id,
      target: { type: "artifact" },
      trigger: { type: "event", event: "github.pr_opened" },
    });
    const monthly = routine({
      name: "Relatório mensal de reviews",
      agentId: agent(2).id,
      target: { type: "artifact" },
      trigger: sched("dia 1 às 8h"),
      active: false,
    });
    s.routines.push(weekly, errors, pr, monthly);
    s.runs.set(weekly.id, [
      run(7 * 1440, "Resumo postado no canal"),
      run(14 * 1440, "Resumo postado no canal"),
      run(21 * 1440, "", "failed", "budget_exceeded"),
      run(28 * 1440, "Resumo postado no canal"),
    ]);
    s.runs.set(errors.id, [run(1440, "Abriu 1 issue")]);
    s.runs.set(pr.id, [run(180, "Revisou o PR #42")]);
    s.runs.set(monthly.id, [run(13 * 1440, "Relatório no Drive")]);
    for (const r of s.routines) {
      r.lastRun = s.runs.get(r.id)?.[0] ?? null;
      r.recentRuns = (s.runs.get(r.id) ?? []).slice(0, 14).map((x, i) => ({ ...x, weight: i % 2 ? 0.5 : 1 }));
    }

    const monday = startOfWeek(now);
    const at = (dayOffset: number, h: number, m = 0) =>
      new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + dayOffset, h, m).toISOString();
    const event = (over: Partial<CalendarEvent> & Pick<CalendarEvent, "title" | "start" | "end">): CalendarEvent => ({
      id: mockId("ev"),
      description: "",
      allDay: false,
      timezone: "America/Sao_Paulo",
      recurrence: "none",
      participants: [],
      rsvp: [],
      channelId: null,
      issueId: null,
      createdBy: person(0),
      ...over,
    });
    s.events.push(
      event({
        title: "Daily de produto",
        start: at(0, 10),
        end: at(0, 11),
        description: "Pauta preparada no canal.",
        participants: [...people(0, 1), agent(3)],
      }),
      event({
        title: "Revisão de design",
        start: at(1, 14),
        end: at(1, 15, 30),
        participants: people(1, 0),
        createdBy: person(1),
      }),
      event({
        title: "Retro da sprint",
        start: at(4, 11),
        end: at(4, 12),
        participants: [...people(0, 2), agent(0)],
      }),
    );
    s.proposals.push({
      id: mockId("prop"),
      agentId: agent(3).id,
      title: "Revisão do roadmap",
      start: at(3, 15),
      end: at(3, 15, 45),
      participants: people(0, 1, 2),
      note: "livre para todos",
      status: "pending",
    });
    return s;
  });

  const findIssue = async (orgId: string, id: string) => {
    const i = (await store(orgId)).issues.find((x) => x.id === id);
    if (!i) throw new MockNotFoundError("Issue não encontrada.");
    return i;
  };
  const log = async (orgId: string, issue: Issue, entry: Omit<IssueActivity, "id" | "createdAt">) => {
    const s = await store(orgId);
    const list = s.activity.get(issue.id) ?? [];
    const a: IssueActivity = { ...entry, id: mockId("act"), createdAt: ctx.now().toISOString() };
    list.push(a);
    s.activity.set(issue.id, list);
    issue.updatedAt = a.createdAt;
    return a;
  };
  /** Renumbers a stage's columns in their current order (positions 0, 1, 2…). */
  const renumber = (cols: IssueColumn[], stage: IssueStatus) => {
    cols
      .filter((c) => c.stage === stage)
      .forEach((c, k) => {
        c.position = k;
      });
  };
  const columnsOf = async (orgId: string) => {
    const s = await store(orgId);
    s.columns = boardOrder(s.columns);
    return s;
  };
  /** On, off: a pause stops a run in progress; resuming clears the pause reason and the failure streak. */
  const setActive = (r: Routine, active: boolean) => {
    r.active = active;
    r.state = active ? "active" : "paused";
    if (active) {
      r.pausedReason = null;
      r.failuresInRow = 0;
    }
  };
  const findRoutine = async (orgId: string, id: string) => {
    const r = (await store(orgId)).routines.find((x) => x.id === id);
    if (!r) throw new MockNotFoundError("Rotina não encontrada.");
    return r;
  };

  return {
    issues: {
      list: async (orgId, filters = {}) => {
        const q = filters.q?.trim().toLowerCase();
        const inProject = (i: Issue) =>
          !filters.projectId || (filters.projectId === "none" ? !i.project : i.project?.id === filters.projectId);
        const myId = filters.assignee === "me" ? (await me()).id : null;
        const assignedToMe = (i: Issue) =>
          !myId || (i.assignees.some((a) => a.type === "person" && a.id === myId) && i.status !== "canceled");
        const s = await store(orgId);
        // The server's filter (`waitingForPerson`): the factory's own rule, here as it is below.
        const waits = (i: Issue) =>
          filters.waiting !== "person" || (livePlace(s, i) !== null && waitingOf(s, i) !== null);
        const keys = filters.columns?.length ? new Set(filters.columns.map((k) => k.trim().toLowerCase())) : null;
        const inColumns = (i: Issue) => !keys || keys.has(columnKeyOf(s, i));
        const ofType = (i: Issue) => !filters.type || (filters.type === "none" ? !i.type : i.type === filters.type);
        return clone(
          s.issues
            .filter(
              (i) =>
                inProject(i) &&
                assignedToMe(i) &&
                waits(i) &&
                inColumns(i) &&
                ofType(i) &&
                (!q || `${i.title} #${i.number}`.toLowerCase().includes(q)),
            )
            .sort((a, b) => b.number - a.number)
            // The server's own cap (`listIssues`): a list is the 200 most recent, a search too.
            .slice(0, 200)
            // A list says a card has a spec and leaves the text to the card itself (ADR 9315).
            .map((i) => ({ ...i, spec: "" })),
        );
      },
      get: async (orgId, number) => {
        const i = (await store(orgId)).issues.find((x) => x.number === number);
        if (!i) throw new MockNotFoundError("Issue não encontrada.");
        return clone(i);
      },
      create: async (orgId, input) => {
        const s = await store(orgId);
        const at = ctx.now().toISOString();
        const author = await me();
        const issue: Issue = {
          id: mockId("iss"),
          number: Math.max(0, ...s.issues.map((i) => i.number)) + 1,
          title: input.title.trim(),
          description: input.description?.trim() ?? "",
          status: "todo",
          columnId: boardOrder(s.columns).find((c) => c.stage === "todo")?.id ?? null,
          boardRank: -ctx.now().getTime(),
          priority: input.priority ?? "normal",
          type: input.type ?? null,
          hasScreen: input.hasScreen ?? false,
          designUrl: input.designUrl ?? null,
          spec: input.spec ?? "",
          hasSpec: (input.spec ?? "").length > 0,
          project: s.projects.find((p) => p.id === input.projectId) ?? null,
          assignees: input.assignees ?? [],
          labels: input.labels ?? [],
          dueDate: input.dueDate ?? null,
          criteria: (input.criteria ?? []).map((text) => ({ id: mockId("crit"), text, done: false })),
          createdBy: author,
          source: { type: "manual" },
          channelId: null,
          pullRequests: [],
          githubUrl: null,
          // Files from the new-task box: linked, and kept on the "created" event (their Drive titles stand in as ids).
          artifacts: (input.attachmentIds ?? []).map((id) => ({ id, title: id, createdBy: author })),
          createdAt: at,
          updatedAt: at,
        };
        s.issues.push(issue);
        if (input.attachmentIds?.length)
          await log(orgId, issue, {
            kind: "event",
            author,
            event: "created",
            text: "criou a tarefa",
            attachments: input.attachmentIds.map((id) => ({ id, title: id })),
          });
        return clone(issue);
      },
      release: async (orgId, id, priority) => {
        const i = await findIssue(orgId, id);
        const s = await columnsOf(orgId);
        const ordered = boardOrder(s.columns);
        const waits = ordered.findIndex((c) => c.waitsForPerson);
        const queue = ordered.find((c) => c.needsDesign) ?? (waits >= 0 ? ordered[waits + 1] : undefined);
        if (!queue) throw new MockNotFoundError("Coluna não encontrada.");
        if (i.hasScreen) {
          i.designApprovedAt = ctx.now().toISOString();
          i.designApprovedBy = (await me()).id;
        }
        i.priority = priority;
        i.columnId = queue.id;
        i.status = queue.stage;
        return clone(i);
      },
      update: async (orgId, id, patch) => {
        const i = await findIssue(orgId, id);
        const author = await me();
        const s = await columnsOf(orgId);
        const { columnId, criteria, projectId, removeFiles, afterIssueId, ...rest } = patch;
        let change: Omit<IssuePatch, "columnId" | "criteria" | "projectId" | "removeFiles" | "afterIssueId"> = rest;
        if (projectId !== undefined) i.project = (await store(orgId)).projects.find((p) => p.id === projectId) ?? null;
        // "Depois de": the server names the task it waits on.
        if (afterIssueId !== undefined) {
          const a = afterIssueId ? (await store(orgId)).issues.find((x) => x.id === afterIssueId) : undefined;
          i.after = a ? { id: a.id, number: a.number, title: a.title, status: a.status } : null;
        }
        // As the server does: off the task's attachments, still in the Drive.
        const taken = i.artifacts.filter((f) => removeFiles?.includes(f.id));
        if (taken.length) {
          i.artifacts = i.artifacts.filter((f) => !taken.includes(f));
          await log(orgId, i, {
            kind: "event",
            author,
            event: "artifact_unlinked",
            text: "removeu um arquivo",
            textCode: "files_removed",
            textParams: { names: taken.map((f) => f.title).join(", ") },
          });
        }
        // The whole list, as the backend takes it: an id keeps that criterion (and its check), none is a new one.
        if (criteria) {
          const list = criteria.filter((c) => c.text.trim());
          i.criteria = list.map((c) => {
            const kept = i.criteria.find((x) => x.id === c.id);
            return kept ? { ...kept, text: c.text.trim() } : { id: mockId("crit"), text: c.text.trim(), done: false };
          });
          await log(orgId, i, {
            kind: "event",
            author,
            event: "criteria_changed",
            text: "editou os critérios de aceite",
          });
        }
        if (change.title && change.title !== i.title)
          await log(orgId, i, { kind: "event", author, event: "renamed", text: "renomeou a tarefa" });
        if (change.description !== undefined && change.description !== i.description)
          await log(orgId, i, { kind: "event", author, event: "description_changed", text: "editou a descrição" });
        // A column carries its stage; a bare status lands on top of that stage's first column.
        const column = columnId ? s.columns.find((c) => c.id === columnId) : undefined;
        if (columnId && !column) throw new MockNotFoundError("Coluna não encontrada.");
        if (column) {
          change = { ...change, status: column.stage };
          i.columnId = column.id;
        } else if (change.status && change.status !== i.status) {
          i.columnId = s.columns.find((c) => c.stage === change.status)?.id ?? null;
          if (change.boardRank === undefined) i.boardRank = -ctx.now().getTime();
        }
        if (change.status && change.status !== i.status) {
          // Same words as the backend (packages/engine/src/issues.ts).
          const words = {
            todo: "A fazer",
            in_progress: "Em andamento",
            in_review: "Em revisão",
            done: "Concluída",
            canceled: "Cancelada",
          };
          await log(orgId, i, {
            kind: "event",
            author,
            event: "status_changed",
            text: `mudou o status para ${words[change.status]}`,
          });
        }
        // As the server does: an event for each one put on the task or taken off it, none for a new order.
        if (change.assignees) {
          const same = (a: Actor, b: Actor) => a.type === b.type && a.id === b.id;
          const next = change.assignees;
          for (const assignee of next.filter((a) => !i.assignees.some((b) => same(a, b))))
            await log(orgId, i, {
              kind: "event",
              author,
              event: "assigned",
              text: "assigned the issue",
              textCode: "assigned",
              assignee,
            });
          for (const assignee of i.assignees.filter((a) => !next.some((b) => same(a, b))))
            await log(orgId, i, {
              kind: "event",
              author,
              event: "assigned",
              text: "removed an assignee",
              textCode: "unassigned",
              assignee,
            });
        }
        Object.assign(i, change, { updatedAt: ctx.now().toISOString() });
        if (change.spec !== undefined) i.hasSpec = change.spec.length > 0;
        return clone(i);
      },
      setCriterion: async (orgId, id, criterionId, done) => {
        const i = await findIssue(orgId, id);
        const c = i.criteria.find((x) => x.id === criterionId);
        if (!c) throw new MockNotFoundError("Critério não encontrado.");
        c.done = done;
        return clone(i);
      },
      share: async (orgId, id) => {
        const i = await findIssue(orgId, id);
        i.channelId = null;
        return clone(i);
      },
      setAudience: async (orgId, id, audience) => {
        const i = await findIssue(orgId, id);
        i.channelId = null;
        i.audience =
          audience.mode === "everyone"
            ? { mode: "everyone", userIds: [], channelId: null }
            : { mode: "people", userIds: audience.userIds, channelId: null };
        return clone(i);
      },
      activity: async (orgId, id) => clone((await store(orgId)).activity.get(id) ?? []),
      comment: async (orgId, id, text, attachmentIds) => {
        const i = await findIssue(orgId, id);
        const author = await me();
        // As the server does: a comment's files are linked to the task (its Anexos).
        for (const a of attachmentIds ?? [])
          if (!i.artifacts.some((f) => f.id === a)) i.artifacts.push({ id: a, title: a, createdBy: author });
        return clone(
          await log(orgId, i, {
            kind: "comment",
            author,
            text: text.trim(),
            ...(attachmentIds?.length ? { attachments: attachmentIds.map((a) => ({ id: a, title: a })) } : {}),
          }),
        );
      },
      askAgent: async (orgId, id, agentId) => {
        const i = await findIssue(orgId, id);
        // As the server does: the agent asked comes first among who has the task, the others stay.
        i.assignees = [
          { type: "agent", id: agentId },
          ...i.assignees.filter((a) => !(a.type === "agent" && a.id === agentId)),
        ];
        if (i.status !== "in_progress") {
          i.status = "in_progress";
          i.columnId = (await columnsOf(orgId)).columns.find((c) => c.stage === "in_progress")?.id ?? null;
          i.boardRank = -ctx.now().getTime();
        }
        const agentName = (await ctx.lookup.agents(orgId)).find((a) => a.id === agentId)?.name ?? "o agente";
        await log(orgId, i, {
          kind: "event",
          author: await me(),
          event: "agent_asked",
          text: `pediu a ${agentName} para fazer`,
        });
        return clone(i);
      },
      // Like the server (ADR 0145): a channel of its own and a root message, made on first use; the chat fake holds them.
      conversation: async (orgId, id) => {
        const i = await findIssue(orgId, id);
        if (!i.conversation) {
          const root = {
            id: mockId("msg"),
            channelId: mockId("task"),
            threadId: null,
            author: { type: i.createdBy.type, id: i.createdBy.id },
            body: `Task #${i.number}: ${i.title}`,
            mentionedAgentIds: [],
            agentRunId: null,
            clientId: null,
            meta: { taskConversation: { issueId: i.id, number: i.number, title: i.title } },
            createdAt: i.createdAt,
          };
          (await ctx.lookup.messages?.(orgId))?.push(root);
          i.conversation = {
            channelId: root.channelId,
            rootId: root.id,
            count: 0,
            lastAt: null,
            participants: [],
            working: false,
          };
        }
        return { channelId: i.conversation.channelId, rootId: i.conversation.rootId };
      },
      columns: async (orgId, projectId) => {
        const all = (await columnsOf(orgId)).columns;
        // A board shows its own columns when it has them, else the workspace's (as the server does).
        const own = projectId ? all.filter((c) => c.projectId === projectId) : [];
        return clone(own.length > 0 ? own : all.filter((c) => c.projectId === null));
      },
      addColumn: async (orgId, input) => {
        record("issues.addColumn", input);
        const s = await columnsOf(orgId);
        const col: IssueColumn = {
          id: mockId("col"),
          stage: input.stage,
          name: input.name.trim(),
          position: 0,
          projectId: input.projectId ?? null,
          waitsForPerson: false,
        };
        const after = input.afterId ? s.columns.find((c) => c.id === input.afterId) : undefined;
        const at =
          after && after.stage === input.stage
            ? s.columns.indexOf(after) + 1
            : s.columns.reduce((k, c, j) => (c.stage === input.stage ? j + 1 : k), 0);
        s.columns.splice(at, 0, col);
        renumber(s.columns, input.stage);
        return clone(s.columns);
      },
      updateColumn: async (orgId, columnId, patch) => {
        record("issues.updateColumn", columnId, patch);
        const s = await columnsOf(orgId);
        const col = s.columns.find((c) => c.id === columnId);
        if (!col) throw new MockNotFoundError("Coluna não encontrada.");
        if (patch.name !== undefined) col.name = patch.name.trim() || null;
        if (patch.stage !== undefined && patch.stage !== col.stage) {
          // Its tasks follow it, as the server does.
          const from = col.stage;
          col.stage = patch.stage;
          for (const i of s.issues) if (i.columnId === col.id) i.status = patch.stage;
          s.columns = boardOrder(s.columns);
          renumber(s.columns, from);
          renumber(s.columns, patch.stage);
        }
        if (patch.waitsForPerson !== undefined) {
          // As the server does: a board that still follows the workspace's columns gets its own copy first, its
          // tasks pointing at the copy of the column they were in, and the copy is the one flagged.
          const board = patch.projectId ?? null;
          let target = col;
          if (col.projectId === null && board && !s.columns.some((c) => c.projectId === board)) {
            const base = boardOrder(s.columns.filter((c) => c.projectId === null));
            const copies = base.map((c) => ({ ...c, id: mockId("col"), projectId: board }));
            for (const [k, c] of base.entries()) {
              for (const i of s.issues)
                if (i.project?.id === board && i.columnId === c.id) i.columnId = copies[k]?.id ?? null;
            }
            s.columns.push(...copies);
            target = copies[base.indexOf(col)] ?? col;
          }
          target.waitsForPerson = patch.waitsForPerson;
        }
        if (patch.needsDesign !== undefined) col.needsDesign = patch.needsDesign;
        if (patch.index !== undefined) {
          const sib = s.columns.filter((c) => c.stage === col.stage && c !== col);
          sib.splice(Math.max(0, Math.min(patch.index, sib.length)), 0, col);
          sib.forEach((c, k) => {
            c.position = k;
          });
          s.columns = boardOrder(s.columns);
        }
        return clone(s.columns);
      },
      boardAlerts: async (orgId, projectId) =>
        clone((await store(orgId)).alerts.filter((a) => a.projectId === projectId).map(({ projectId: _p, ...a }) => a)),
      addBoardAlert: async (orgId, projectId, input) => {
        record("issues.addBoardAlert", projectId, input);
        const s = await store(orgId);
        const ids = s.columns.filter((c) => c.projectId === projectId || c.projectId === null).map((c) => c.id);
        const from = input.fromColumnId ?? null;
        if (from && from === input.columnId)
          throw new ApiError(400, "board_alert.same_column", "A card can't go from a status to itself");
        if (!ids.includes(input.columnId) || (from && !ids.includes(from)))
          throw new ApiError(400, "board_alert.column_not_on_board", "That status is not one of this board's");
        const agent = (await ctx.lookup.agents(orgId)).find((a) => a.id === input.agentId);
        if (!agent) throw new MockNotFoundError("Agente não encontrado.");
        const alert: BoardAlert = {
          id: mockId("alert"),
          agentId: agent.id,
          agentName: agent.name,
          columnId: input.columnId,
          fromColumnId: from,
          paused: false,
          pausedReason: null,
        };
        s.alerts.push({ ...alert, projectId });
        return clone(alert);
      },
      removeBoardAlert: async (orgId, projectId, alertId) => {
        record("issues.removeBoardAlert", projectId, alertId);
        const s = await store(orgId);
        s.alerts = s.alerts.filter((a) => !(a.id === alertId && a.projectId === projectId));
      },
      projects: async (orgId) => {
        const s = await store(orgId);
        const openIn = (id: string | null) =>
          s.issues.filter((i) => (i.project?.id ?? null) === id && i.status !== "done" && i.status !== "canceled");
        const open = (id: string | null) => openIn(id).length;
        const today = new Date().toISOString().slice(0, 10);
        const factsOf = (id: string) => ({
          agents: openIn(id).filter((i) => i.assignees.some((a) => a.type === "agent")).length,
          waiting: 0,
          late: openIn(id).filter((i) => i.dueDate && i.dueDate < today).length,
        });
        const byName = [...s.projects].sort(
          (a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name),
        );
        const boards = byName.map((p) => ({ ...p, open: open(p.id), ...factsOf(p.id) }));
        const sumIn = (id: string, key: "open" | "agents" | "waiting" | "late") =>
          boards.filter((p) => p.spaceId === id).reduce((sum, p) => sum + p[key], 0);
        const spaces = [...s.spaces]
          .sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))
          .map((sp) => ({
            ...sp,
            open: sumIn(sp.id, "open"),
            boards: boards.filter((p) => p.spaceId === sp.id && !p.archived).length,
            agents: sumIn(sp.id, "agents"),
            waiting: sumIn(sp.id, "waiting"),
            late: sumIn(sp.id, "late"),
          }));
        return clone({ spaces, projects: boards, unfiled: open(null) });
      },
      createProject: async (orgId, input) => {
        record("issues.createProject", input);
        const s = await store(orgId);
        // A real id: the board keeps only a project's id in its address.
        const project = {
          id: crypto.randomUUID(),
          name: input.name.trim(),
          color: input.color ?? "graphite",
          archived: false,
          spaceId: input.spaceId ?? null,
        };
        s.projects.push(project);
        return clone({ ...project, open: 0, agents: 0, waiting: 0, late: 0 });
      },
      updateProject: async (orgId, projectId, patch) => {
        record("issues.updateProject", projectId, patch);
        const s = await store(orgId);
        const project = s.projects.find((p) => p.id === projectId);
        if (!project) throw new MockNotFoundError("Projeto não encontrado.");
        Object.assign(project, patch);
        // The tasks carry their project as the server sends it.
        for (const i of s.issues) if (i.project?.id === projectId) i.project = { ...project };
        return clone(project);
      },
      deleteProject: async (orgId, projectId) => {
        record("issues.deleteProject", projectId);
        const s = await store(orgId);
        s.projects = s.projects.filter((p) => p.id !== projectId);
        for (const i of s.issues) if (i.project?.id === projectId) i.project = null;
      },
      createSpace: async (orgId, input) => {
        record("issues.createSpace", input);
        const s = await store(orgId);
        const space = {
          id: crypto.randomUUID(),
          name: input.name.trim(),
          color: input.color ?? "graphite",
          image: null,
          archived: false,
        };
        s.spaces.push(space);
        return clone({ ...space, open: 0, boards: 0, agents: 0, waiting: 0, late: 0 });
      },
      updateSpace: async (orgId, spaceId, patch) => {
        record("issues.updateSpace", spaceId, patch);
        const s = await store(orgId);
        const space = s.spaces.find((sp) => sp.id === spaceId);
        if (!space) throw new MockNotFoundError("Empresa não encontrada.");
        Object.assign(space, patch);
        return clone(space);
      },
      setSpaceImage: async (orgId, spaceId, input) => {
        record("issues.setSpaceImage", spaceId, input);
        const s = await store(orgId);
        const space = s.spaces.find((sp) => sp.id === spaceId);
        if (!space) throw new MockNotFoundError("Empresa não encontrada.");
        space.image = `/api/app/organizations/${orgId}/issue-space-images/${input.imageBase64.length.toString(16).padStart(16, "0")}.png`;
        return clone(space);
      },
      clearSpaceImage: async (orgId, spaceId) => {
        record("issues.clearSpaceImage", spaceId);
        const s = await store(orgId);
        const space = s.spaces.find((sp) => sp.id === spaceId);
        if (!space) throw new MockNotFoundError("Empresa não encontrada.");
        space.image = null;
        return clone(space);
      },
      columnTemplates: async () => clone(templates),
      saveColumnTemplate: async (orgId, input) => {
        record("issues.saveColumnTemplate", input);
        const s = await columnsOf(orgId);
        return {
          id: mockId("tpl"),
          name: input.name,
          seeded: false,
          columns: s.columns.map((c) => ({
            name: c.name ?? c.stage,
            stage: c.stage,
            ...(c.waitsForPerson ? { waitsForPerson: true } : {}),
          })),
        };
      },
      applyColumnTemplate: async (orgId, projectId, templateId) => {
        record("issues.applyColumnTemplate", projectId, templateId);
        const template = templates.find((t) => t.id === templateId);
        const s = await columnsOf(orgId);
        if (!template) throw new MockNotFoundError("Modelo não encontrado.");
        s.columns = s.columns.filter((c) => c.projectId !== projectId);
        for (const [i, c] of template.columns.entries())
          s.columns.push({
            id: mockId("col"),
            stage: c.stage,
            name: c.name,
            position: i,
            projectId,
            waitsForPerson: c.waitsForPerson === true,
          });
        return clone(boardOrder(s.columns.filter((c) => c.projectId === projectId)));
      },
      createColumnTemplate: async (_orgId, input) => {
        record("issues.createColumnTemplate", input);
        takenName(input.name);
        const made: IssueColumnTemplate = {
          id: mockId("tpl"),
          name: input.name,
          seeded: false,
          columns: input.columns,
        };
        templates.push(made);
        return clone(made);
      },
      updateColumnTemplate: async (_orgId, templateId, patch) => {
        record("issues.updateColumnTemplate", templateId, patch);
        const found = templates.find((t) => t.id === templateId);
        if (!found) throw new MockNotFoundError("Modelo não encontrado.");
        if (patch.name !== undefined) takenName(patch.name, found.id);
        if (patch.name !== undefined) found.name = patch.name;
        if (patch.columns !== undefined) found.columns = patch.columns;
        return clone(templates);
      },
      deleteColumnTemplate: async (_orgId, templateId) => {
        record("issues.deleteColumnTemplate", templateId);
        const at = templates.findIndex((t) => t.id === templateId);
        if (at >= 0) templates.splice(at, 1);
      },
      factoryHome: async (orgId) => {
        record("issues.factoryHome");
        const s = await store(orgId);
        const today = ctx.now().toISOString().slice(0, 10);
        const weekAgo = ctx.now().getTime() - 7 * 86_400_000;
        // Live: not canceled, on a board and a company that are not archived (the fake has no viewer to hide from).
        const live = s.issues.flatMap((i) => {
          const place = livePlace(s, i);
          return place ? [{ i, ...place }] : [];
        });
        const companies: FactoryCompany[] = [];
        for (const space of s.spaces) {
          const mine = live.filter((l) => l.space.id === space.id);
          if (mine.length === 0) continue;
          const count = (status: IssueStatus) => mine.filter((l) => l.i.status === status).length;
          companies.push({
            id: space.id,
            name: space.name,
            color: space.color,
            image: space.image,
            stages: {
              todo: count("todo"),
              in_progress: count("in_progress"),
              in_review: count("in_review"),
              // The fake keeps no conclusion date: the last update stands in for it.
              done: mine.filter((l) => l.i.status === "done" && new Date(l.i.updatedAt).getTime() >= weekAgo).length,
            },
            late: mine.filter((l) => l.i.status !== "done" && l.i.dueDate && l.i.dueDate < today).length,
            waiting: mine.filter((l) => waitingOf(s, l.i) !== null).length,
          });
        }
        companies.sort(
          (a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        );
        const waiting = live
          .flatMap((l) => {
            const column = waitingOf(s, l.i);
            const stage = l.i.status;
            if (!column || (stage !== "todo" && stage !== "in_progress" && stage !== "in_review")) return [];
            const task: WaitingTask = {
              id: l.i.id,
              number: l.i.number,
              title: l.i.title,
              stage,
              spaceId: l.space.id,
              spaceName: l.space.name,
              projectId: l.board.id,
              projectName: l.board.name,
              columnName: column.name,
              // The fake keeps no column clock: the last update stands in for it.
              since: l.i.updatedAt,
            };
            return [task];
          })
          .sort((a, b) => a.since.localeCompare(b.since) || a.number - b.number);
        return clone({
          companies: companies.slice(0, 20),
          companiesTotal: companies.length,
          waiting: { total: waiting.length, items: waiting.slice(0, 5) },
        });
      },
      companyDashboard: async (orgId, spaceId, days) => {
        record("issues.companyDashboard", spaceId, days);
        const s = await store(orgId);
        if (!s.spaces.some((sp) => sp.id === spaceId)) throw new MockNotFoundError("Not found");
        const boards = new Set(s.projects.filter((p) => p.spaceId === spaceId).map((p) => p.id));
        const tasks = s.issues.filter((i) => i.project && boards.has(i.project.id) && i.status !== "canceled");
        const open = tasks.filter((i) => i.status !== "done");
        const count = (status: IssueStatus) => tasks.filter((i) => i.status === status).length;
        const today = ctx.now().toISOString().slice(0, 10);
        const none = { count: 0, medianMs: null, averageMs: null };
        return clone({
          days,
          total: tasks.length,
          stages: {
            todo: count("todo"),
            in_progress: count("in_progress"),
            in_review: count("in_review"),
            done: count("done"),
          },
          assignees: [],
          unassigned: open.filter((i) => i.assignees.length === 0).length,
          leadTime: none,
          workTime: none,
          weekly: [],
          late: open.filter((i) => i.dueDate && i.dueDate < today).length,
          ...dashboard(spaceId, days),
        });
      },
      deleteSpace: async (orgId, spaceId) => {
        record("issues.deleteSpace", spaceId);
        const s = await store(orgId);
        s.spaces = s.spaces.filter((sp) => sp.id !== spaceId);
        // Its boards stay, in no space, as the server does it.
        for (const p of s.projects) if (p.spaceId === spaceId) p.spaceId = null;
      },
      delete: async (orgId, id) => {
        record("issues.delete", orgId, id);
        const s = await store(orgId);
        s.issues = s.issues.filter((i) => i.id !== id);
      },
      deleteColumn: async (orgId, columnId, moveTo) => {
        record("issues.deleteColumn", columnId, moveTo);
        const s = await columnsOf(orgId);
        const col = s.columns.find((c) => c.id === columnId);
        const dest = s.columns.find((c) => c.id === moveTo && c.id !== columnId);
        if (!col || !dest) throw new MockNotFoundError("Coluna não encontrada.");
        if (s.columns.filter((c) => c.stage === col.stage).length === 1)
          throw new Error("Cada etapa precisa de pelo menos uma coluna.");
        for (const i of s.issues)
          if (i.columnId === columnId) {
            i.columnId = dest.id;
            i.status = dest.stage;
          }
        s.columns = s.columns.filter((c) => c !== col);
        renumber(s.columns, col.stage);
        return clone(s.columns);
      },
    },
    routines: {
      list: async (orgId) => clone((await store(orgId)).routines),
      parseRule: async (_orgId, phrase, timezone = "America/Sao_Paulo") => {
        const rule = PHRASES[phrase.trim().toLowerCase()];
        if (!rule) return { ok: false, error: UNREADABLE };
        const today = ctx.now();
        return ruleInfo({ ...rule, timezone, start: localYmd(today), until: null, count: null }, today);
      },
      describeRule: async (_orgId, rule) => ruleInfo(rule, ctx.now()),
      create: async (orgId, input) => {
        const s = await store(orgId);
        let trigger: Routine["trigger"];
        if (input.trigger.type === "schedule") trigger = scheduleOf(input.trigger);
        else if (input.trigger.type === "once")
          trigger = {
            type: "once",
            at: input.trigger.at,
            timezone: input.trigger.timezone ?? "America/Sao_Paulo",
            description: input.trigger.at,
          };
        else if (input.trigger.type === "webhook")
          trigger = {
            type: "webhook",
            url: null,
            signed: false,
            methods: input.trigger.methods ?? ["POST"],
            groupBy: input.trigger.groupBy ?? null,
            trusted: input.trigger.trusted ?? false,
          };
        else if (input.trigger.type === "connector") trigger = { ...input.trigger, status: "active", lastError: null };
        else trigger = input.trigger;
        const agents = await ctx.lookup.agents(orgId);
        const id = mockId("rt");
        if (trigger.type === "webhook") {
          trigger.url = hookOf(s, id).url;
          hookOf(s, id).methods = trigger.methods;
        }
        const r: Routine = {
          ...routineDefaults(),
          id,
          name: input.name?.trim() || `Rotina de ${agents.find((a) => a.id === input.agentId)?.name ?? "agente"}`,
          agentId: input.agentId,
          prompt: input.prompt,
          target: input.target,
          trigger,
          active: true,
          nextRunAt: nextScheduleRun(trigger, ctx.now())?.toISOString() ?? null,
          createdAt: ctx.now().toISOString(),
          access: "act",
          report: input.report ?? "when_new",
        };
        s.routines.push(r);
        return clone(r);
      },
      update: async (orgId, id, patch) => {
        record("routines.update", id, patch);
        const r = await findRoutine(orgId, id);
        if (patch.name !== undefined) r.name = patch.name;
        if (patch.prompt !== undefined) r.prompt = patch.prompt;
        if (patch.agentId !== undefined) r.agentId = patch.agentId;
        if (patch.target !== undefined) r.target = patch.target;
        if (patch.report !== undefined) r.report = patch.report;
        if (patch.ownActions !== undefined) r.ownActions = patch.ownActions;
        if (patch.active !== undefined) setActive(r, patch.active);
        if (patch.trigger?.type === "schedule") r.trigger = scheduleOf(patch.trigger);
        else if (patch.trigger?.type === "once")
          r.trigger = {
            type: "once",
            at: patch.trigger.at,
            timezone: patch.trigger.timezone ?? "America/Sao_Paulo",
            description: r.trigger.type === "once" ? r.trigger.description : patch.trigger.at,
          };
        else if (patch.trigger?.type === "webhook") {
          const hook = hookOf(await store(orgId), id);
          if (patch.trigger.methods) hook.methods = patch.trigger.methods;
          if (patch.trigger.groupBy !== undefined) hook.groupBy = patch.trigger.groupBy?.trim() || null;
          if (patch.trigger.trusted !== undefined) hook.trusted = patch.trigger.trusted;
          r.trigger = {
            type: "webhook",
            url: hook.url,
            signed: false,
            methods: hook.methods,
            groupBy: hook.groupBy,
            trusted: hook.trusted,
          };
        } else if (patch.trigger?.type === "connector")
          r.trigger = { ...patch.trigger, status: "active", lastError: null };
        else if (patch.trigger) r.trigger = patch.trigger;
        r.nextRunAt = (r.active && nextScheduleRun(r.trigger, ctx.now())?.toISOString()) || null;
        return clone(r);
      },
      remove: async (orgId, id) => {
        record("routines.remove", id);
        await findRoutine(orgId, id);
        const s = await store(orgId);
        s.routines = s.routines.filter((x) => x.id !== id);
      },
      duplicate: async (orgId, id, name) => {
        record("routines.duplicate", id);
        const r = await findRoutine(orgId, id);
        const copy: Routine = {
          ...clone(r),
          id: mockId("rt"),
          name: name ?? `${r.name} (copy)`,
          active: false,
          state: "paused",
          nextRunAt: null,
          lastRun: null,
          recentRuns: [],
          createdAt: ctx.now().toISOString(),
        };
        (await store(orgId)).routines.push(copy);
        return clone(copy);
      },
      setActive: async (orgId, id, active) => {
        record("routines.setActive", id, active);
        const r = await findRoutine(orgId, id);
        setActive(r, active);
        r.nextRunAt = (active && nextScheduleRun(r.trigger, ctx.now())?.toISOString()) || null;
        return clone(r);
      },
      runNow: async (orgId, id) => {
        const r = await findRoutine(orgId, id);
        r.state = "running";
        return clone(r);
      },
      stop: async (orgId, id) => {
        record("routines.stop", id);
        const r = await findRoutine(orgId, id);
        r.state = r.active ? "active" : "paused";
        const by = (await ctx.lookup.me())?.user.id ?? "me";
        const stopped = routineRun({
          at: ctx.now().toISOString(),
          status: "canceled",
          code: "stopped",
          codeParams: { by },
        });
        const s = await store(orgId);
        s.runs.set(id, [stopped, ...(s.runs.get(id) ?? [])]);
        r.recentRuns = [stopped, ...r.recentRuns];
        r.lastRun = stopped;
        return clone(r);
      },
      takeOver: async (orgId, id) => {
        record("routines.takeOver", id);
        const r = await findRoutine(orgId, id);
        return clone(r);
      },
      continueUsage: async (orgId, id) => {
        record("routines.continueUsage", id);
        const r = await findRoutine(orgId, id);
        if (r.state === "usage_paused") Object.assign(r, { state: "running", usagePause: null });
        return clone(r);
      },
      runs: async (orgId, id) => {
        await findRoutine(orgId, id);
        return clone((await store(orgId)).runs.get(id) ?? []);
      },
      runCalls: async (orgId, id, runId) => {
        await findRoutine(orgId, id);
        return clone((await store(orgId)).runCalls.get(runId) ?? []);
      },
      hook: async (orgId, id) => clone(hookOf(await store(orgId), id)),
      newHookAddress: async (orgId, id) => {
        record("routines.newHookAddress", id);
        const hook = hookOf(await store(orgId), id);
        hook.url = hookUrl();
        return clone(hook);
      },
      newHookSecret: async (orgId, id, pasted) => {
        record("routines.newHookSecret", pasted === undefined ? id : `${id} pasted`);
        const hook = hookOf(await store(orgId), id);
        hook.signed = true;
        return { secret: pasted ?? mockId("secret"), hook: clone(hook) };
      },
      removeHookSecret: async (orgId, id) => {
        record("routines.removeHookSecret", id);
        const hook = hookOf(await store(orgId), id);
        hook.signed = false;
        return clone(hook);
      },
      testHook: async (orgId, id) => {
        record("routines.testHook", id);
        const hook = hookOf(await store(orgId), id);
        hook.calls.unshift({
          id: mockId("call"),
          at: ctx.now().toISOString(),
          outcome: "accepted",
          status: 202,
          bytes: 74,
          runId: null,
          test: true,
        });
        return { runId: null, hook: clone(hook) };
      },
      webhookSetup: async (orgId, provider) => clone(webhookOf(await store(orgId), provider)),
      ensureWebhook: async (orgId, provider) => {
        record("routines.ensureWebhook", provider);
        const setup = webhookOf(await store(orgId), provider);
        if (!setup.id) {
          setup.id = mockId("webhook");
          setup.url = `https://app.agentes.test/api/webhooks/${provider}/${setup.id}`;
          setup.secret = provider === "github" ? "gh-secret-1234" : null;
        }
        return clone(setup);
      },
      setWebhookSecret: async (orgId, provider, secret) => {
        record("routines.setWebhookSecret", provider, secret);
        const setup = webhookOf(await store(orgId), provider);
        setup.secretSet = true;
        setup.refusedAt = null;
        return clone(setup);
      },
      addWebhookToRepo: async (orgId, repo) => {
        record("routines.addWebhookToRepo", repo);
        return clone(webhookOf(await store(orgId), "github"));
      },
    },
    calendar: {
      range: async (orgId, from, to) => {
        const s = await store(orgId);
        const a = new Date(from);
        const b = new Date(to);
        const inRange = (iso: string) => new Date(iso) >= a && new Date(iso) < b;
        const routines: Awaited<ReturnType<ApiClient["calendar"]["range"]>>["routines"] = [];
        for (const r of s.routines) {
          if (!r.active || r.trigger.type !== "schedule") continue;
          let next = nextScheduleRun(r.trigger, new Date(a.getTime() - 60_000));
          while (next && next < b) {
            routines.push({
              routineId: r.id,
              name: r.name,
              agentId: r.agentId,
              at: next.toISOString(),
              target: r.target,
            });
            next = nextScheduleRun(r.trigger, next);
          }
        }
        const day = (d: string) => new Date(`${d}T12:00:00`);
        return clone({
          events: expandEvents(s.events, a, b),
          routines,
          deadlines: s.issues
            .filter(
              (i) =>
                i.dueDate &&
                i.status !== "done" &&
                i.status !== "canceled" &&
                day(i.dueDate) >= a &&
                day(i.dueDate) < b,
            )
            .map((i) => ({
              issueId: i.id,
              number: i.number,
              title: i.title,
              date: i.dueDate as string,
              assignees: i.assignees,
            })),
          proposals: s.proposals.filter((p) => inRange(p.start)),
        });
      },
      create: async (orgId, input) => {
        const e: CalendarEvent = {
          id: mockId("ev"),
          title: input.title.trim(),
          description: input.description ?? "",
          start: input.start,
          end: input.end,
          allDay: input.allDay ?? false,
          timezone: input.timezone ?? "America/Sao_Paulo",
          recurrence: input.recurrence,
          participants: input.participants,
          rsvp: input.participants
            .filter((p) => p.type === "person")
            .map((p) => ({ ...p, status: "needs_action" as const })),
          channelId: input.channelId ?? null,
          issueId: input.issueId ?? null,
          createdBy: await me(),
          rule: input.rule ?? null,
          location: input.location ?? null,
          exdates: [],
        };
        record("calendar.create", input);
        (await store(orgId)).events.push(e);
        return clone(e);
      },
      confirmProposal: async (orgId, id) => {
        const s = await store(orgId);
        const p = s.proposals.find((x) => x.id === id);
        if (!p) throw new MockNotFoundError("Proposta não encontrada.");
        s.proposals = s.proposals.filter((x) => x.id !== id);
        const e: CalendarEvent = {
          id: mockId("ev"),
          title: p.title,
          description: "",
          start: p.start,
          end: p.end,
          allDay: false,
          timezone: "America/Sao_Paulo",
          recurrence: "none",
          participants: [...p.participants, { type: "agent", id: p.agentId }],
          rsvp: [],
          channelId: null,
          issueId: null,
          createdBy: await me(),
        };
        s.events.push(e);
        return clone(e);
      },
      dismissProposal: async (orgId, id) => {
        const s = await store(orgId);
        s.proposals = s.proposals.filter((x) => x.id !== id);
      },
      respond: async (orgId, id, status) => {
        record("calendar.respond", orgId, id, status);
        const e = (await store(orgId)).events.find((x) => x.id === id);
        const mine = (await me()).id;
        const row = e?.rsvp.find((r) => r.type === "person" && r.id === mine);
        if (!e || !row) throw new MockNotFoundError("You are not invited to this event");
        row.status = status;
        return clone(e);
      },
      update: async (orgId, id, patch, series) => {
        record("calendar.update", id, patch, series);
        const s = await store(orgId);
        const master = s.events.find((e) => e.id === id);
        if (!master) throw new MockNotFoundError("Evento não encontrado.");
        if (!series || series.scope === "all" || !master.rule || master.rule.freq === "once") {
          // A whole series moves by how much this occurrence moved.
          if (series && patch.start && master.rule && master.rule.freq !== "once") {
            const delta = new Date(patch.start).getTime() - new Date(series.occurrenceStart).getTime();
            const dur = patch.end
              ? new Date(patch.end).getTime() - new Date(patch.start).getTime()
              : new Date(master.end).getTime() - new Date(master.start).getTime();
            const start = new Date(new Date(master.start).getTime() + delta);
            Object.assign(master, {
              ...patch,
              start: start.toISOString(),
              end: new Date(start.getTime() + dur).toISOString(),
            });
            master.rule = { ...master.rule, start: localYmd(start), times: [localHm(start)] };
          } else Object.assign(master, patch);
          return clone(master);
        }
        const occurrence = new Date(series.occurrenceStart);
        if (series.scope === "this") {
          master.exdates = [...(master.exdates ?? []), localYmd(occurrence)];
          const dur = new Date(master.end).getTime() - new Date(master.start).getTime();
          const override: CalendarEvent = {
            ...clone(master),
            start: occurrence.toISOString(),
            end: new Date(occurrence.getTime() + dur).toISOString(),
            ...patch,
            id: mockId("ev"),
            rule: null,
            exdates: [],
            seriesId: master.id,
            occurrenceStart: series.occurrenceStart,
          };
          s.events.push(override);
          return clone(override);
        }
        // "Este e os próximos": the series ends the day before; a new one starts here.
        const until = localYmd(new Date(occurrence.getTime() - 86_400_000));
        const rule = master.rule;
        master.rule = { ...rule, until };
        const start = new Date(patch.start ?? series.occurrenceStart);
        const dur = new Date(patch.end ?? master.end).getTime() - new Date(patch.start ?? master.start).getTime();
        const next: CalendarEvent = {
          ...clone(master),
          ...patch,
          id: mockId("ev"),
          start: start.toISOString(),
          end: new Date(start.getTime() + dur).toISOString(),
          rule: { ...(patch.rule ?? rule), start: localYmd(start), times: [localHm(start)], until: rule.until ?? null },
          exdates: [],
        };
        s.events.push(next);
        return clone(next);
      },
      remove: async (orgId, id, series) => {
        record("calendar.remove", id, series);
        const s = await store(orgId);
        const master = s.events.find((e) => e.id === id);
        if (!master) throw new MockNotFoundError("Evento não encontrado.");
        if (!series || series.scope === "all" || !master.rule) {
          s.events = s.events.filter((e) => e.id !== id && e.seriesId !== id);
          return;
        }
        const day = localYmd(new Date(series.occurrenceStart));
        if (series.scope === "this") master.exdates = [...(master.exdates ?? []), day];
        else
          master.rule = {
            ...master.rule,
            until: localYmd(new Date(new Date(series.occurrenceStart).getTime() - 86_400_000)),
          };
      },
    },
  };
}

/** A schedule trigger from a phrase (looked up in the table) or a rule. */
function scheduleOf(
  input: { type: "schedule"; phrase: string; timezone?: string } | { type: "schedule"; rule: ApiRule },
): Routine["trigger"] {
  if ("rule" in input) {
    return {
      type: "schedule",
      phrase: null,
      rule: input.rule,
      cron: cronOf(input.rule),
      timezone: input.rule.timezone,
      description: describeOf(input.rule),
    };
  }
  const p = parseSchedulePhrase(input.phrase, input.timezone);
  if (!p.ok) throw new Error(p.error);
  const rule = { ...(PHRASES[input.phrase.trim().toLowerCase()] as Omit<ApiRule, "timezone">), timezone: p.timezone };
  return {
    type: "schedule",
    phrase: input.phrase,
    rule,
    cron: p.cron,
    timezone: p.timezone,
    description: p.description,
  };
}

/** The mock's `parse-rule` / `describe-rule` answer. */
function ruleInfo(api: ApiRule, now: Date): RuleInfo {
  const rule = fromApiRule(api, localYmd(now));
  return {
    ok: true,
    rule: api,
    description: describeOf(api),
    cron: cronOf(api),
    nextRuns: nextOccurrences(rule, now, 5).map((d) => d.toISOString()),
  };
}

const localYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localHm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Events in [a, b): single ones that overlap it, and each occurrence of the recurring ones. */
function expandEvents(events: CalendarEvent[], a: Date, b: Date): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const e of events) {
    const start = new Date(e.start);
    const end = new Date(e.end);
    if (!e.rule || e.rule.freq === "once") {
      if (start < b && end > a) out.push(e);
      continue;
    }
    const dur = end.getTime() - start.getTime();
    const skip = new Set(e.exdates ?? []);
    for (const at of nextOccurrences(fromApiRule(e.rule, localYmd(start)), new Date(a.getTime() - dur), 400)) {
      if (at >= b) break;
      if (skip.has(localYmd(at))) continue;
      out.push({
        ...e,
        start: at.toISOString(),
        end: new Date(at.getTime() + dur).toISOString(),
        seriesId: e.id,
        occurrenceStart: at.toISOString(),
      });
    }
  }
  return out;
}
