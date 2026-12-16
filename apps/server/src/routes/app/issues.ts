import {
  addBoardAlert,
  applyColumnTemplate,
  askAgentToImplement,
  boardAlerts,
  clearSpaceImage,
  commentIssue,
  companyDashboard,
  createColumnTemplate,
  createIssue,
  createIssueColumn,
  createIssueProject,
  createIssueSpace,
  deleteColumnTemplate,
  deleteIssue,
  deleteIssueColumn,
  deleteIssueProject,
  deleteIssueSpace,
  factoryHome,
  getIssueDetail,
  type IssueDeps,
  issueFromMessage,
  listColumnTemplates,
  listIssueActivity,
  listIssueColumns,
  listIssueProjects,
  listIssues,
  openTaskConversation,
  PROJECT_NAME_MAX,
  ROLE_COLORS,
  type RoutineDeps,
  releaseIssue,
  removeBoardAlert,
  SPACE_NAME_MAX,
  saveColumnTemplate,
  setColumnNeedsDesign,
  setColumnWaits,
  setCriterion,
  setIssueAudience,
  setSpaceImage,
  spaceImageFile,
  updateColumnTemplate,
  updateIssue,
  updateIssueColumn,
  updateIssueProject,
  updateIssueSpace,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { imageFile } from "../../http/image-file";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  hookConfig,
  json,
  noContent,
  OrgParams,
  requireSession,
  routineConnectorDeps,
  security,
} from "./context";
import { AudienceChoice, WorkView } from "./schemas";

const tags = ["Issues"];
const Actor = z.object({ type: z.enum(["person", "agent"]), id: z.string() });
/** Who has a task (ADR 0188): the whole list, in order. */
const Assignees = z.array(Actor).max(20);
const Status = z.enum(["todo", "in_progress", "in_review", "done", "canceled"]);
const Priority = z.enum(["low", "normal", "high"]);
const GithubUrl = z
  .string()
  .max(500)
  .nullable()
  .openapi({ description: "The GitHub issue or pull request this task is about (`null` removes it)." });
const DueDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();

const ProjectColor = z.enum(ROLE_COLORS);
const SpaceRef = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: z.string().openapi({ description: "One of the roles' colors." }),
    image: z.string().nullable().openapi({
      description: "The company's image (served to the workspace's members); `null`: its color shows.",
    }),
    archived: z.boolean().openapi({ description: "Offered to no new board. Its boards keep their tasks." }),
  })
  .openapi("IssueSpaceRef");
const Space = SpaceRef.extend({
  open: z.number().int().openapi({ description: "Open tasks in its boards that you see." }),
  agents: z.number().int().openapi({ description: "Of the open tasks, those with an agent among their assignees." }),
  waiting: z
    .number()
    .int()
    .openapi({ description: "Of the open tasks, those waiting for a person (a flagged column)." }),
  late: z.number().int().openapi({ description: "Of the open tasks, those past their due date." }),
  boards: z.number().int().openapi({ description: "Boards it has, archived ones left out." }),
}).openapi("IssueSpace");
const SpaceId = z.uuid().nullable().openapi({
  description: "The space the board joins (`null`: outside every space). An archived space takes no board.",
});
const SpaceParams = OrgParams.extend({ spaceId: z.uuid() });
const SpanStats = z.object({
  count: z.number().int(),
  medianMs: z.number().int().nullable(),
  averageMs: z.number().int().nullable(),
});
const CompanyDashboardBody = z
  .object({
    days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
    total: z.number().int().openapi({ description: "The company's tasks you see, canceled left out." }),
    stages: z.object({
      todo: z.number().int(),
      in_progress: z.number().int(),
      in_review: z.number().int(),
      done: z.number().int(),
    }),
    assignees: z.array(
      z.object({
        type: z.enum(["agent", "person", "removed"]),
        id: z.string(),
        name: z.string(),
        open: z.number().int(),
        done: z.number().int(),
      }),
    ),
    unassigned: z.number().int(),
    leadTime: SpanStats,
    workTime: SpanStats,
    weekly: z.array(z.object({ weekStart: z.string(), count: z.number().int() })),
    late: z.number().int(),
    cost: z
      .object({
        totalUsd: z.number(),
        byAgent: z.array(z.object({ agentId: z.string(), name: z.string(), usd: z.number() })),
      })
      .optional()
      .openapi({ description: "Absent for a member who may not view usage." }),
  })
  .openapi("CompanyDashboard");
const FactoryHomeBody = z
  .object({
    companies: z
      .array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          color: z.string(),
          image: z.string().nullable(),
          stages: z.object({
            todo: z.number().int(),
            in_progress: z.number().int(),
            in_review: z.number().int(),
            done: z.number().int().openapi({ description: "Concluded in the last 7 days." }),
          }),
          late: z.number().int(),
          waiting: z.number().int(),
        }),
      )
      .openapi({ description: "At most 20, most waiting first, then by name." }),
    companiesTotal: z.number().int(),
    waiting: z.object({
      total: z.number().int(),
      items: z.array(
        z.object({
          id: z.uuid(),
          number: z.number().int(),
          title: z.string(),
          stage: z.enum(["todo", "in_progress", "in_review"]),
          spaceId: z.uuid(),
          spaceName: z.string(),
          projectId: z.uuid(),
          projectName: z.string(),
          columnName: z.string().nullable().openapi({ description: "Null: the stage's own name." }),
          since: z.string().openapi({ description: "ISO time of its last change of status, column or board." }),
        }),
      ),
    }),
  })
  .openapi("FactoryHome");
const ProjectRef = z
  .object({
    id: z.uuid(),
    name: z.string(),
    color: z.string().openapi({ description: "One of the roles' colors." }),
    archived: z.boolean().openapi({ description: "Offered to no new task. Its tasks keep it." }),
    spaceId: z.uuid().nullable().openapi({ description: "The space it belongs to (`null`: no space)." }),
  })
  .openapi("IssueProjectRef");
const Project = ProjectRef.extend({
  open: z.number().int().openapi({ description: "Open tasks in it that you see." }),
  agents: z.number().int().openapi({ description: "Of the open tasks, those with an agent among their assignees." }),
  waiting: z
    .number()
    .int()
    .openapi({ description: "Of the open tasks, those waiting for a person (a flagged column)." }),
  late: z.number().int().openapi({ description: "Of the open tasks, those past their due date." }),
}).openapi("IssueProject");
const ProjectId = z
  .uuid()
  .nullable()
  .openapi({ description: "The task's one project (`null`: none). An archived project takes no new task." });
const ProjectParams = OrgParams.extend({ projectId: z.uuid() });

const ConversationRef = z.object({
  channelId: z.uuid().openapi({ description: "The conversation's own channel (kind `task`): the chat's routes." }),
  rootId: z.uuid().openapi({ description: "The thread's root: replies go to it (`threadId`)." }),
});
const Conversation = ConversationRef.extend({
  count: z.number().int().openapi({ description: "Messages in it." }),
  lastAt: z.string().nullable(),
  participants: z.array(Actor).openapi({ description: "The first ones to write, oldest first (at most 5)." }),
  working: z.boolean().openapi({ description: "An agent's turn is live in it." }),
});

const IssueType = z.enum(["feature", "bug", "optimization"]);
const DesignUrl = z
  .string()
  .max(1000)
  .nullable()
  .openapi({ description: "The design's https link; `null` or an empty text removes it (ADR 9313)." });

const Issue = z
  .object({
    id: z.uuid(),
    number: z.number(),
    title: z.string(),
    description: z.string(),
    status: Status,
    columnId: z.uuid().nullable().openapi({ description: "Its board column, always one of its stage." }),
    boardRank: z.number().openapi({ description: "Order inside the column, lowest first." }),
    priority: Priority,
    type: IssueType.nullable().openapi({
      description: "Feature, bug or optimization; null on a card made before the types existed (ADR 9313).",
    }),
    hasScreen: z.boolean().openapi({ description: "The work has a screen: its design needs a person's approval." }),
    designUrl: z.string().nullable(),
    designApprovedAt: z.string().nullable().openapi({ description: "When a person approved the design." }),
    designApprovedBy: z.string().nullable().openapi({ description: "The person (user id) who approved it." }),
    spec: z.string().openapi({
      description:
        "The spec's markdown (ADR 9315). The text only where one card is read; lists and events send an empty one.",
    }),
    hasSpec: z.boolean().openapi({ description: "The card has a spec, whether or not its text is here." }),
    docPageId: z.uuid().nullable().openapi({ description: "The wiki page that documents the card." }),
    project: ProjectRef.nullable(),
    assignees: z.array(Actor).openapi({
      description:
        "Who has it, in order: people and agents; empty: nobody. The first agent answers what names nobody in its conversation.",
    }),
    labels: z.array(z.string()),
    dueDate: z.string().nullable(),
    criteria: z.array(
      z.object({ id: z.string(), text: z.string(), done: z.boolean(), doneBy: Actor.nullable().optional() }),
    ),
    createdBy: Actor,
    source: z.record(z.string(), z.unknown()),
    channelId: z.uuid().nullable(),
    audience: z
      .object({
        mode: z.enum(["everyone", "people"]),
        userIds: z.array(z.string()),
        channelId: z.uuid().nullable().openapi({
          description: "Those people are whoever is in this conversation now, a DM or a private channel.",
        }),
      })
      .openapi({ description: "Who sees it besides administrators (ADR 0151)." }),
    parentIssueId: z.uuid().nullable().openapi({ description: "The issue this one is a sub-issue of." }),
    after: z
      .object({ id: z.uuid(), number: z.number(), title: z.string().nullable(), status: Status })
      .nullable()
      .openapi({
        description:
          'The task this one waits on ("Depois de"): its first agent starts on its own when that one is done or its PR merges. `title` is null when that task reaches fewer people than this one.',
      }),
    pullRequests: z.array(z.object({ number: z.number(), url: z.string(), openedBy: Actor.nullable() })),
    githubUrl: z.string().nullable(),
    artifacts: z.array(z.object({ id: z.uuid(), title: z.string(), createdBy: Actor })),
    work: z
      .object({
        agentId: z.uuid(),
        runId: z.uuid().nullable(),
        state: z.enum(["running", "waiting_approval", "waiting_input", "stalled"]),
        since: z.string(),
        steps: z.array(
          z.object({
            tool: z.string(),
            detail: z.string().optional(),
            at: z.string(),
            outcome: z
              .enum(["refused", "waiting"])
              .optional()
              .openapi({ description: "A computer command's check: refused, or still waiting on a person." }),
          }),
        ),
        reason: z.enum(["failed", "canceled", "budget"]).optional(),
      })
      .nullable()
      .openapi({
        description:
          "The assigned agent's work, from its runs: live (running, waiting) or stalled (in progress, no run alive).",
      }),
    blocked: z.object({ reason: z.string(), since: z.string(), text: z.string().optional() }).nullable().openapi({
      description: "Background work stopped on something (ADR 0121): a badge, the card stays in its stage.",
    }),
    backgroundWork: WorkView.nullable().openapi({
      description: "The agent's background work this card tracks: its plan, last update and line (ADR 0121).",
    }),
    conversation: Conversation.nullable().openapi({
      description: "Its conversation (ADR 0145), once opened or written: a thread the chat's routes read and post to.",
    }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("Issue");

const IssueDetail = Issue.extend({
  subIssues: z.array(
    z.object({ id: z.uuid(), number: z.number(), title: z.string(), status: Status, assignees: z.array(Actor) }),
  ),
}).openapi("IssueDetail");

const Activity = z
  .object({
    id: z.uuid(),
    kind: z.enum(["comment", "event"]),
    author: Actor,
    text: z.string(),
    event: z.string().optional(),
    textCode: z.string().optional(),
    textParams: z.record(z.string(), z.string()).optional(),
    assignee: Actor.optional().openapi({
      description: "An `assigned` event: who was put on the task, or taken off it (`textCode` `unassigned`).",
    }),
    auto: z.boolean().optional().openapi({ description: "The system moved it on its own (runs and PRs)." }),
    attachments: z.array(z.object({ id: z.uuid(), title: z.string() })).optional(),
    createdAt: z.string(),
  })
  .openapi("IssueActivity");

const IssueParams = OrgParams.extend({ issueId: z.uuid() });

const Column = z
  .object({
    id: z.uuid(),
    stage: Status,
    name: z.string().nullable().openapi({ description: "Null: the stage's own name, in the reader's language." }),
    position: z.number(),
    waitsForPerson: z
      .boolean()
      .openapi({ description: "A task sitting here waits for a person to act on it: Início lists it." }),
    needsDesign: z.boolean().openapi({
      description: "A card with a screen reaches this column only with its design approved by a person (ADR 9313).",
    }),
  })
  .openapi("IssueColumn");
const Columns = z.object({
  columns: z.array(Column).openapi({ description: "Board order: by stage, then position." }),
});
const ColumnTemplate = z
  .object({
    id: z.uuid(),
    name: z.string(),
    columns: z
      .array(
        z.object({
          name: z.string(),
          stage: Status,
          waitsForPerson: z.boolean().optional(),
          needsDesign: z.boolean().optional(),
        }),
      )
      .openapi({ description: "In the order the board shows them." }),
    seeded: z.boolean().openapi({ description: "One of the two the workspace started with, which it may not delete." }),
  })
  .openapi("IssueColumnTemplate");
const TemplateColumn = z.object({
  name: z.string().max(200),
  stage: Status,
  waitsForPerson: z.boolean().optional().openapi({ description: "Only `true` is kept." }),
  needsDesign: z.boolean().optional().openapi({ description: "Only `true` is kept (ADR 9313)." }),
});
const ColumnParams = OrgParams.extend({ columnId: z.uuid() });
const BoardAlert = z
  .object({
    id: z.uuid().openapi({ description: "The rule's routine." }),
    agentId: z.uuid(),
    agentName: z.string(),
    columnId: z.uuid().openapi({ description: "The column a card goes to." }),
    fromColumnId: z.uuid().nullable().openapi({ description: "The column it leaves; null: any." }),
    paused: z
      .boolean()
      .openapi({ description: "The rule fires nothing now: its routine is paused or its agent archived." }),
    pausedReason: z.string().nullable(),
  })
  .openapi("BoardAlert");
const BoardAlertParams = OrgParams.extend({ projectId: z.uuid() });

/** Native issues: numbers per org, acceptance criteria, activity, "ask an agent to implement". */
export function issueRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const issues: IssueDeps = { db, pubsub: adapters.pubsub };
  const blobDeps = { ...issues, blobs: adapters.platformBlobs };
  const person = (userId: string) => ({ type: "person" as const, userId });
  // A board's alert rules are routines (ADR 9301 addendum): made and deleted as the routines page does.
  const routines: RoutineDeps = {
    db,
    pubsub: adapters.pubsub,
    context: deps.extras?.context,
    mail: adapters.mail,
    hooks: hookConfig(deps.config),
    connectors: routineConnectorDeps(deps),
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues",
      tags,
      security,
      summary: "Issues you can see, open ones first",
      request: {
        params: OrgParams,
        query: z.object({
          q: z.string().max(200).optional(),
          status: Status.optional(),
          parentIssueId: z.uuid().optional(),
          projectId: z
            .union([z.uuid(), z.literal("none")])
            .optional()
            .openapi({ description: "Only that project's tasks. `none`: the ones with no project." }),
          spaceId: z
            .uuid()
            .optional()
            .openapi({ description: "Only the tasks of that space's boards: a company's whole board." }),
          assignee: z.literal("me").optional().openapi({
            description: "Only the tasks you are on as a person, alone or with others (ADR 0181, 0188).",
          }),
          waiting: z
            .literal("person")
            .optional()
            .openapi({ description: "Only the tasks in a column that waits for a person (ADR 9309)." }),
          type: z
            .union([IssueType, z.literal("none")])
            .optional()
            .openapi({ description: "Only cards of that type; `none`: the ones with no type yet (ADR 9313)." }),
          docPending: z.enum(["1"]).optional().openapi({
            description:
              "`1`: only the cards waiting for documentation: in a done column named Produção, with no documentation page (ADR 9313).",
          }),
          columns: z.string().max(2000).optional().openapi({
            description:
              "Only the tasks sitting in these columns, as keys joined by `|`: a column's name in lower case, or `stage:<stage>` for one with no name (ADR 9310 addendum).",
          }),
        }),
      },
      responses: { 200: json(z.object({ issues: z.array(Issue) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const query = c.req.valid("query");
      const list = await listIssues(db, person(c.get("user").id), orgId, {
        q: query.q,
        status: query.status,
        parentIssueId: query.parentIssueId,
        projectId: query.projectId,
        spaceId: query.spaceId,
        assignee: query.assignee === "me" ? { type: "person", id: c.get("user").id } : undefined,
        waitingForPerson: query.waiting === "person" ? true : undefined,
        type: query.type,
        docPending: query.docPending === "1" ? true : undefined,
        columnKeys: query.columns ? query.columns.split("|").filter(Boolean) : undefined,
        // The member's own page leaves canceled tasks out, before the cap (ADR 9306).
        notStatus: query.assignee === "me" ? "canceled" : undefined,
      });
      return c.json({ issues: list }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/factory-home",
      tags,
      security,
      summary: "The factory on Início: a panel per company and the tasks waiting for a person, for the tasks you see",
      request: { params: OrgParams },
      responses: { 200: json(FactoryHomeBody), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await factoryHome(db, c.get("user").id, orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/by-number/{number}",
      tags,
      security,
      summary: "An issue by its number (#131)",
      request: { params: OrgParams.extend({ number: z.coerce.number().int().min(1) }) },
      responses: { 200: json(IssueDetail), ...errors },
    }),
    async (c) => {
      const { orgId, number } = c.req.valid("param");
      return c.json(await getIssueDetail(db, person(c.get("user").id), orgId, { number }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "An issue, with its sub-issues",
      request: { params: IssueParams },
      responses: { 200: json(IssueDetail), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await getIssueDetail(db, person(c.get("user").id), orgId, { id: issueId }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues",
      tags,
      security,
      summary: "Create an issue",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            title: z.string().min(1).max(300),
            description: z.string().max(50_000).optional(),
            criteria: z.array(z.string().max(500)).max(50).optional(),
            assignees: Assignees.optional(),
            priority: Priority.optional(),
            type: IssueType.nullable().optional(),
            hasScreen: z.boolean().optional(),
            designUrl: DesignUrl.optional(),
            spec: z.string().max(60_000).optional().openapi({ description: "The spec, in markdown (ADR 9315)." }),
            dueDate: DueDate.optional(),
            labels: z.array(z.string().max(40)).max(20).optional(),
            projectId: ProjectId.optional(),
            githubUrl: GithubUrl.optional(),
            parentIssueId: z.uuid().nullable().optional(),
            attachmentIds: z
              .array(z.uuid())
              .max(10)
              .optional()
              .openapi({ description: "Drive files uploaded from the new-issue box (linked to the issue)." }),
            audience: AudienceChoice.optional().openapi({
              description: "Who sees it. A sub-issue follows its parent. Left out: the whole workspace.",
            }),
          }),
        ),
      },
      responses: { 201: json(Issue, "Created"), ...errors },
    }),
    async (c) => {
      const created = await createIssue(
        issues,
        person(c.get("user").id),
        c.req.valid("param").orgId,
        c.req.valid("json"),
      );
      return c.json(created, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "Change an issue (each change goes to its activity)",
      request: {
        params: IssueParams,
        body: body(
          z.object({
            title: z.string().min(1).max(300).optional(),
            description: z.string().max(50_000).optional(),
            status: Status.optional(),
            columnId: z
              .uuid()
              .optional()
              .openapi({ description: "Move to a board column; the issue takes that column's stage." }),
            boardRank: z.number().optional().openapi({ description: "Its order inside the column (lowest first)." }),
            priority: Priority.optional(),
            type: IssueType.nullable().optional().openapi({ description: "`null` takes the type off." }),
            hasScreen: z.boolean().optional(),
            designUrl: DesignUrl.optional().openapi({
              description:
                "A new link takes the approval of the earlier design back; the approval is only ever given by `release`.",
            }),
            spec: z
              .string()
              .max(60_000)
              .optional()
              .openapi({ description: "The spec, in markdown: replaces the text (ADR 9315)." }),
            docPageId: z.uuid().nullable().optional().openapi({
              description: "The wiki page that documents the card; `null` unlinks it. A page of this workspace.",
            }),
            assignees: Assignees.optional().openapi({
              description: "The whole new list, in order: whoever is left out leaves the task.",
            }),
            dueDate: DueDate.optional(),
            labels: z.array(z.string().max(40)).max(20).optional(),
            projectId: ProjectId.optional(),
            githubUrl: GithubUrl.optional(),
            afterIssueId: z.uuid().nullable().optional().openapi({
              description:
                "The task this one waits on: its first agent starts on its own when that one is done or its PR merges. Null takes the order off.",
            }),
            criteria: z
              .array(z.object({ id: z.string().optional(), text: z.string().max(500) }))
              .max(50)
              .optional()
              .openapi({
                description:
                  "The whole list of acceptance criteria, in order: an `id` keeps that criterion (and its check), one without is new, one left out is removed.",
              }),
            removeFiles: z
              .array(z.uuid())
              .max(50)
              .optional()
              .openapi({ description: "Files to take off the issue's attachments; they stay in the Drive." }),
          }),
        ),
      },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await updateIssue(issues, person(c.get("user").id), orgId, issueId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issues/{issueId}",
      tags,
      security,
      summary: "Delete a task for good (who created it, an administrator; on an agent's task, whoever may assign work)",
      description:
        "Its steps and its conversation go with it, and what an agent is doing on it stops. The audit log keeps who deleted it and its title; its number isn't given again.",
      request: { params: IssueParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      await deleteIssue(
        { db, pubsub: adapters.pubsub, hub: deps.extras?.sandbox?.machines?.hub ?? null, mail: adapters.mail },
        c.get("user").id,
        orgId,
        issueId,
      );
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-columns",
      tags,
      security,
      summary: "A board's columns, each in a fixed stage (the workspace's own when the board has none)",
      request: {
        params: OrgParams,
        query: z.object({
          projectId: z.uuid().optional().openapi({ description: "The board. Left out: the workspace's own columns." }),
        }),
      },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { projectId } = c.req.valid("query");
      return c.json({ columns: await listIssueColumns(db, c.get("user").id, orgId, projectId ?? null) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-columns",
      tags,
      security,
      summary: "Add a column to a stage (after `afterId` when it is in the same stage, else at the stage's end)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: z.string().min(1).max(40),
            stage: Status,
            afterId: z.uuid().nullable().optional(),
            projectId: z.uuid().nullable().optional().openapi({
              description:
                "The board whose columns change (it takes the workspace's as its own first). Left out: the workspace's.",
            }),
          }),
        ),
      },
      responses: { 201: json(Columns, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ columns: await createIssueColumn(issues, c.get("user").id, orgId, c.req.valid("json")) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-columns/{columnId}",
      tags,
      security,
      summary:
        "Rename a column, move it inside its stage (`index`), move it to another stage, or flag it as one that waits for a person or that needs an approved design",
      request: {
        params: ColumnParams,
        body: body(
          z.object({
            name: z.string().min(1).max(40).optional(),
            index: z.number().int().min(0).optional(),
            stage: Status.optional().openapi({
              description: "Moves the column to this stage, at its end; its tasks take the new stage.",
            }),
            waitsForPerson: z.boolean().optional().openapi({
              description: "Flags the column as one whose tasks wait for a person, or clears it.",
            }),
            needsDesign: z.boolean().optional().openapi({
              description:
                "Flags the column as one a card with a screen reaches only with its design approved, or clears it (ADR 9313).",
            }),
            projectId: z.uuid().nullable().optional().openapi({
              description:
                "With `waitsForPerson` or `needsDesign`: the board the dialog is open on. A board that follows the workspace's columns takes its own copy first.",
            }),
          }),
        ),
      },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId, columnId } = c.req.valid("param");
      const { waitsForPerson, needsDesign, projectId, ...edit } = c.req.valid("json");
      const userId = c.get("user").id;
      let columns: Awaited<ReturnType<typeof updateIssueColumn>> | undefined;
      if (edit.name !== undefined || edit.index !== undefined || edit.stage !== undefined) {
        columns = await updateIssueColumn(issues, userId, orgId, columnId, edit);
      }
      if (waitsForPerson !== undefined) {
        columns = await setColumnWaits(issues, userId, orgId, columnId, waitsForPerson, projectId ?? null);
      }
      if (needsDesign !== undefined) {
        columns = await setColumnNeedsDesign(issues, userId, orgId, columnId, needsDesign, projectId ?? null);
      }
      // An empty body changes nothing: it still answers with the columns, and is refused to those who may not edit.
      columns ??= await updateIssueColumn(issues, userId, orgId, columnId, {});
      return c.json({ columns }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-columns/{columnId}",
      tags,
      security,
      summary: "Delete a column; its issues go to `moveTo` (a stage keeps at least one column)",
      request: { params: ColumnParams, query: z.object({ moveTo: z.uuid() }) },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId, columnId } = c.req.valid("param");
      const { moveTo } = c.req.valid("query");
      return c.json({ columns: await deleteIssueColumn(issues, c.get("user").id, orgId, columnId, moveTo) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-column-templates",
      tags,
      security,
      summary: "The column sets a board can be made from (the workspace starts with two)",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ templates: z.array(ColumnTemplate) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ templates: await listColumnTemplates(db, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-column-templates",
      tags,
      security,
      summary: "Make a status set from its columns, or save a board's columns (or the workspace's) as one",
      description:
        "With `columns`: a new set with those. Without: a copy of `projectId`'s columns. `issue_template.name_taken`: another set has that name. `issue_template.name_invalid`: the name is 1 to 40 characters. `issue_template.empty`: a set needs a column.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: z.string().min(1).max(200),
            columns: z.array(TemplateColumn).max(50).optional().openapi({
              description: "The set's columns, in order. Left out: the board's are copied.",
            }),
            projectId: z
              .uuid()
              .nullable()
              .optional()
              .openapi({ description: "The board to copy. Left out: the workspace's." }),
          }),
        ),
      },
      responses: { 201: json(ColumnTemplate, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { name, columns, projectId } = c.req.valid("json");
      const userId = c.get("user").id;
      const made = columns
        ? await createColumnTemplate(issues, userId, orgId, { name, columns })
        : await saveColumnTemplate(issues, userId, orgId, { name, projectId });
      return c.json(made, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issue-column-templates/{templateId}",
      tags,
      security,
      summary: "Rename a status set and/or replace its columns; boards made from it keep their own",
      description:
        "`issue_template.name_taken`, `issue_template.name_invalid` (1 to 40 characters), `issue_template.empty` (a set needs a column).",
      request: {
        params: OrgParams.extend({ templateId: z.uuid() }),
        body: body(
          z.object({ name: z.string().max(200).optional(), columns: z.array(TemplateColumn).max(50).optional() }),
        ),
      },
      responses: { 200: json(z.object({ templates: z.array(ColumnTemplate) })), ...errors },
    }),
    async (c) => {
      const { orgId, templateId } = c.req.valid("param");
      const userId = c.get("user").id;
      await updateColumnTemplate(issues, userId, orgId, templateId, c.req.valid("json"));
      return c.json({ templates: await listColumnTemplates(db, userId, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issue-column-templates/{templateId}/apply",
      tags,
      security,
      summary: "Make a board's columns this template's: the board gets its own copy, and its tasks keep a column",
      request: { params: OrgParams.extend({ templateId: z.uuid() }), body: body(z.object({ projectId: z.uuid() })) },
      responses: { 200: json(Columns), ...errors },
    }),
    async (c) => {
      const { orgId, templateId } = c.req.valid("param");
      const { projectId } = c.req.valid("json");
      const columns = await applyColumnTemplate(issues, c.get("user").id, orgId, projectId, templateId);
      return c.json({ columns }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-column-templates/{templateId}",
      tags,
      security,
      summary: "Delete a template. The boards made from it keep their columns",
      request: { params: OrgParams.extend({ templateId: z.uuid() }) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, templateId } = c.req.valid("param");
      await deleteColumnTemplate(issues, c.get("user").id, orgId, templateId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-projects",
      tags,
      security,
      summary: "The spaces and their boards by name, archived ones last, with your open tasks in each",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            spaces: z.array(Space),
            projects: z.array(Project),
            unfiled: z.number().int().openapi({ description: "Open tasks you see that have no project." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await listIssueProjects(db, c.get("user").id, orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-projects",
      tags,
      security,
      summary: "Create a board (whoever may create tasks)",
      description:
        "`issue_project.name_taken`: another board has that name, whatever its capitals. `issue_space.not_found`: the space isn't this workspace's.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: z.string().min(1).max(PROJECT_NAME_MAX),
            color: ProjectColor.optional(),
            spaceId: SpaceId.optional(),
          }),
        ),
      },
      responses: { 201: json(Project, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createIssueProject(issues, c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-projects/{projectId}",
      tags,
      security,
      summary: "Rename, recolour, archive or bring back a board, or move it to another space",
      request: {
        params: ProjectParams,
        body: body(
          z.object({
            name: z.string().min(1).max(PROJECT_NAME_MAX).optional(),
            color: ProjectColor.optional(),
            archived: z.boolean().optional(),
            spaceId: SpaceId.optional(),
          }),
        ),
      },
      responses: { 200: json(ProjectRef), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      const project = await updateIssueProject(issues, c.get("user").id, orgId, projectId, c.req.valid("json"));
      return c.json(project, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-projects/{projectId}",
      tags,
      security,
      summary: "Delete a board. Its tasks stay, with no board",
      request: { params: ProjectParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      await deleteIssueProject(issues, c.get("user").id, orgId, projectId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-projects/{projectId}/alerts",
      tags,
      security,
      summary: "A board's alert rules: the routines on `issue.moved` that name a column it lands in, whoever made them",
      request: { params: BoardAlertParams },
      responses: { 200: json(z.object({ alerts: z.array(BoardAlert) })), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      return c.json({ alerts: await boardAlerts(db, c.get("user").id, orgId, projectId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-projects/{projectId}/alerts",
      tags,
      security,
      summary: "Alert an agent when a card goes to a column (optionally from another one)",
      description:
        "Makes one event routine for the agent, with the checks of any routine: who may manage routines for that agent and talk to it, and the agent's caps. `board_alert.column_not_on_board`, `board_alert.same_column`.",
      request: {
        params: BoardAlertParams,
        body: body(
          z.object({
            agentId: z.uuid(),
            columnId: z.uuid().openapi({ description: "The column a card goes to." }),
            fromColumnId: z
              .uuid()
              .nullable()
              .optional()
              .openapi({ description: "The column it leaves. Left out: any." }),
          }),
        ),
      },
      responses: { 201: json(BoardAlert, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, projectId } = c.req.valid("param");
      const alert = await addBoardAlert(routines, c.get("user").id, orgId, projectId, c.req.valid("json"));
      return c.json(alert, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-projects/{projectId}/alerts/{alertId}",
      tags,
      security,
      summary: "Remove a board's alert rule (its routine is deleted)",
      request: { params: BoardAlertParams.extend({ alertId: z.uuid() }) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, projectId, alertId } = c.req.valid("param");
      await removeBoardAlert(routines, c.get("user").id, orgId, projectId, alertId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issue-spaces",
      tags,
      security,
      summary: "Create a space, a company whose boards share nothing but their reader (whoever may create tasks)",
      description: "`issue_space.name_taken`: another space has that name, whatever its capitals.",
      request: {
        params: OrgParams,
        body: body(z.object({ name: z.string().min(1).max(SPACE_NAME_MAX), color: ProjectColor.optional() })),
      },
      responses: { 201: json(Space, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await createIssueSpace(issues, c.get("user").id, orgId, c.req.valid("json")), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/issue-spaces/{spaceId}",
      tags,
      security,
      summary: "Rename, recolour, archive or bring back a space",
      request: {
        params: SpaceParams,
        body: body(
          z.object({
            name: z.string().min(1).max(SPACE_NAME_MAX).optional(),
            color: ProjectColor.optional(),
            archived: z.boolean().optional(),
          }),
        ),
      },
      responses: { 200: json(SpaceRef), ...errors },
    }),
    async (c) => {
      const { orgId, spaceId } = c.req.valid("param");
      return c.json(await updateIssueSpace(issues, c.get("user").id, orgId, spaceId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issue-spaces/{spaceId}/dashboard",
      tags,
      security,
      summary:
        "A company's Painel: its tasks' numbers over the last 7, 30 or 90 days, for the tasks you see (ADR 9307)",
      request: { params: SpaceParams, query: z.object({ days: z.string().optional() }) },
      responses: { 200: json(CompanyDashboardBody), ...errors },
    }),
    async (c) => {
      const { orgId, spaceId } = c.req.valid("param");
      const { cost, ...numbers } = await companyDashboard(
        db,
        c.get("user").id,
        orgId,
        spaceId,
        c.req.valid("query").days,
      );
      // No cost for a member who may not view usage: the key is not in the body at all.
      return c.json(cost ? { ...numbers, cost } : numbers, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-spaces/{spaceId}",
      tags,
      security,
      summary: "Delete a space. Its boards stay, in no space",
      request: { params: SpaceParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, spaceId } = c.req.valid("param");
      await deleteIssueSpace(issues, c.get("user").id, orgId, spaceId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issue-spaces/{spaceId}/image",
      tags,
      security,
      summary: "Set a company's image (JPEG, PNG or WebP up to 1 MiB; metadata is removed), whoever may create tasks",
      description:
        "The app crops it square (512×512) before sending. 400 `space_image.type` or `space_image.too_large` (`params.maxMb`) name what is accepted; an unreadable file is refused and the old image stays.",
      request: {
        params: SpaceParams,
        body: body(
          z.object({
            imageBase64: z
              .string()
              .min(1)
              .max(3_000_000)
              .openapi({ description: "The image bytes in base64 (a data: URL prefix is accepted)." }),
            contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
          }),
        ),
      },
      responses: { 200: json(SpaceRef), 429: errorResponse("Too many image changes"), ...errors },
    }),
    async (c) => {
      const { orgId, spaceId } = c.req.valid("param");
      const user = c.get("user");
      const limit = await adapters.rateLimiter.consume(`issue-space-image:${user.id}`, {
        limit: 60,
        windowMs: 3600_000,
      });
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many image changes. Try again later.");
      return c.json(await setSpaceImage(blobDeps, user.id, orgId, spaceId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/issue-spaces/{spaceId}/image",
      tags,
      security,
      summary: "Remove a company's image: its color shows again",
      request: { params: SpaceParams },
      responses: { 200: json(SpaceRef), ...errors },
    }),
    async (c) => {
      const { orgId, spaceId } = c.req.valid("param");
      return c.json(await clearSpaceImage(blobDeps, c.get("user").id, orgId, spaceId), 200);
    },
  );

  // A company's image, for the workspace's members (a content hash names the file, so a new image gets a new address).
  app.get("/organizations/:orgId/issue-space-images/:file", async (c) =>
    imageFile(
      await spaceImageFile(
        { db, blobs: adapters.platformBlobs },
        c.get("user").id,
        c.req.param("orgId"),
        c.req.param("file"),
      ),
    ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/release",
      tags,
      security,
      summary: "Send a card on: approve its design, set its priority and move it to the queue (a person only)",
      description:
        "A card with a screen needs its design link first; the approval is recorded as yours. The card goes to its board's queue column: the one that needs a design, else the first after the column that waits for a person. `high` is Enviar para dev, `low` is Priorizar depois (ADR 9313).",
      request: {
        params: IssueParams,
        body: body(z.object({ priority: z.enum(["high", "low"]) })),
      },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await releaseIssue(issues, person(c.get("user").id), orgId, issueId, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issues/{issueId}/criteria/{criterionId}",
      tags,
      security,
      summary: "Check or uncheck an acceptance criterion",
      request: {
        params: IssueParams.extend({ criterionId: z.string() }),
        body: body(z.object({ done: z.boolean() })),
      },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId, criterionId } = c.req.valid("param");
      const issue = await setCriterion(
        issues,
        person(c.get("user").id),
        orgId,
        issueId,
        criterionId,
        c.req.valid("json").done,
      );
      return c.json(issue, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/share",
      tags,
      security,
      summary: "Show a card to the whole workspace (Mostrar para todos)",
      description: "`PUT …/audience` with `everyone`, for apps from before it.",
      request: { params: IssueParams },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const everyone = { mode: "everyone" as const };
      return c.json(await setIssueAudience(issues, person(c.get("user").id), orgId, issueId, everyone), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/issues/{issueId}/audience",
      tags,
      security,
      summary: "Change who sees a task",
      description:
        "Anyone who sees the task. Limited, its sub-issues go with it; to everyone, they stay as they are. Whoever changes it stays in the list unless they're an administrator, and so does a person assigned to it. `issue.audience_empty`: nobody chosen.",
      request: { params: IssueParams, body: body(AudienceChoice) },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const audience = c.req.valid("json");
      return c.json(await setIssueAudience(issues, person(c.get("user").id), orgId, issueId, audience), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/issues/{issueId}/activity",
      tags,
      security,
      summary: "Comments and events, oldest first",
      request: { params: IssueParams },
      responses: { 200: json(z.object({ activity: z.array(Activity) })), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json({ activity: await listIssueActivity(db, person(c.get("user").id), orgId, issueId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/conversation",
      tags,
      security,
      summary: "Open the task's conversation (made on first use): its channel and thread root, for the chat's routes",
      request: { params: IssueParams },
      responses: { 200: json(ConversationRef), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      return c.json(await openTaskConversation(db, person(c.get("user").id), orgId, issueId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/comments",
      tags,
      security,
      summary: "Comment on an issue: a reply in its conversation, as the chat's send",
      request: {
        params: IssueParams,
        body: body(
          z.object({
            text: z.string().max(20_000),
            attachmentIds: z
              .array(z.uuid())
              .max(10)
              .optional()
              .openapi({ description: "Drive files uploaded from the comment box (also linked to the issue)." }),
          }),
        ),
      },
      responses: { 201: json(Activity, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const { text, attachmentIds } = c.req.valid("json");
      const comment = await commentIssue(issues, person(c.get("user").id), orgId, issueId, text, { attachmentIds });
      return c.json(comment, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/issues/{issueId}/ask-agent",
      tags,
      security,
      summary:
        '"Ask Ada to implement": puts the agent first among the assignees and starts its work in the task\'s conversation',
      request: { params: IssueParams, body: body(z.object({ agentId: z.uuid() })) },
      responses: { 200: json(Issue), ...errors },
    }),
    async (c) => {
      const { orgId, issueId } = c.req.valid("param");
      const issue = await askAgentToImplement(issues, c.get("user").id, orgId, issueId, c.req.valid("json").agentId);
      deps.wakeWorkers?.();
      return c.json(issue, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/messages/{messageId}/issue",
      tags,
      security,
      summary: '"Transformar em issue": a message becomes an issue',
      request: {
        params: OrgParams.extend({ messageId: z.uuid() }),
        body: body(z.object({ title: z.string().max(300).optional() })),
      },
      responses: { 201: json(Issue, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await issueFromMessage(issues, c.get("user").id, orgId, messageId, c.req.valid("json")), 201);
    },
  );

  return app;
}
