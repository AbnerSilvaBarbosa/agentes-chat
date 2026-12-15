import type { PubSub } from "@agenteschat/adapters";
import { type Executor, rowsOf, sql } from "@agenteschat/db";
import { confidentialThreadSql, isConfidential } from "./confidential";
import { publishChannelEvent } from "./events";
import { FOLLOW_UP_JOB } from "./follow-through";
import { handOffRequest, insertMessage, type PostedMessage } from "./messages";
import type { AgentRun } from "./runs";

/**
 * A run that answered in a thread of its own (`reply_in_thread`: under the message that asked it in a channel that
 * replies in threads, ADR 0214) ended done, and nothing there waits: no run at work or waiting, no open question, no
 * pending approval, no open request to another agent, no return (`follow_up`) still to come. The thread closes itself,
 * as "Fechar" does but by nobody (`closed_by` null), and anyone's reply reopens it. A thread a person started with
 * "Responder" is never the run's own (its runs answer there without `reply_in_thread`), nor is a mission's, a work's or
 * a background run's. The apps hear it at once. Returns the thread that closed.
 */
export async function closeDoneTurnThread(
  db: Executor,
  pubsub: PubSub | undefined,
  runId: string,
): Promise<{ channelId: string; threadId: string } | null> {
  const [row] = rowsOf<{ channel_id: string; root_message_id: string }>(
    await db.execute(sql`with r as (
        select r.org_id, r.channel_id, r.thread_root_id from agent_runs r
        join channels c on c.id = r.channel_id and c.kind = 'channel'
        where r.id = ${runId}::uuid and r.status = 'done' and r.reply_in_thread and r.work_id is null
          and not r.background
      ), quiet as (
        select r.* from r
        where exists (select 1 from messages t where t.org_id = r.org_id and t.channel_id = r.channel_id
            and t.thread_id = r.thread_root_id and t.deleted_at is null)
          and not exists (select 1 from agent_runs o where o.org_id = r.org_id and o.thread_root_id = r.thread_root_id
            and o.id <> ${runId}::uuid and o.status in ('queued', 'running', 'waiting_approval', 'waiting_input'))
          and not exists (select 1 from agent_questions q where q.org_id = r.org_id and q.thread_id = r.thread_root_id
            and q.status = 'open' and q.expires_at > now())
          and not exists (select 1 from approvals a where a.org_id = r.org_id and a.thread_root_id = r.thread_root_id
            and a.status = 'pending')
          and not exists (select 1 from agent_consultations hc join agent_runs ar on ar.id = hc.asker_run_id
            where hc.org_id = r.org_id and hc.status = 'open' and ar.org_id = r.org_id
              and ar.thread_root_id = r.thread_root_id)
          and not exists (select 1 from messages fm where fm.org_id = r.org_id and fm.channel_id = r.channel_id
            and fm.thread_id = r.thread_root_id and fm.meta->'notice'->>'kind' = 'follow_up'
            and exists (select 1 from outbox o where o.kind = ${FOLLOW_UP_JOB} and o.status in ('pending', 'processing')
              and o.payload->>'messageId' = fm.id::text))
      )
      insert into threads (id, org_id, channel_id, root_message_id, state, closed_at)
      select gen_random_uuid(), org_id, channel_id, thread_root_id, 'closed', now() from quiet
      on conflict (org_id, root_message_id) do update set state = 'closed', closed_by = null, closed_at = now(),
        resolved_suggested_at = null, updated_at = now()
        where threads.state = 'open'
      returning channel_id, root_message_id`),
  );
  if (!row) return null;
  const closed = { channelId: row.channel_id, threadId: row.root_message_id };
  if (pubsub)
    await publishChannelEvent(pubsub, { type: "thread.updated", ...closed, change: "closed", state: "closed" });
  return closed;
}

/**
 * A hand-off moved the turn out of the main timeline (ADR 0095). Keep its progress and cards in that thread.
 * Once the agent answers the returned result, show just the answer back under the person's request as well.
 * Done in the transaction that closes the run, so a retry can never send it twice.
 */
export async function postHandOffResult(tx: Executor, run: AgentRun, answer: PostedMessage) {
  if (
    !run.replyInThread ||
    run.background ||
    run.workId ||
    answer.threadId !== run.threadRootId ||
    answer.channelId !== run.channelId ||
    isConfidential(answer.meta) ||
    answer.meta.stepLimit
  )
    return null;
  const replyTo = await handOffRequest(tx, run.orgId, run.channelId, run.threadRootId);
  if (!replyTo) return null;

  // The first "I asked" is also a run's closing message. Only a turn that actually read the return counts, whether
  // that return started the turn or joined it while it worked (including before an approval or a restart).
  const [ready] = rowsOf<{ ready: boolean }>(
    await tx.execute(sql`
    select true as ready
    where not ${confidentialThreadSql(sql`${run.orgId}::uuid`, sql`${run.threadRootId}::uuid`)}
      and exists (select 1 from messages n where n.org_id = ${run.orgId}::uuid and n.channel_id = ${run.channelId}::uuid
        and n.thread_id = ${run.threadRootId}::uuid and n.author_agent_id = ${run.agentId}::uuid
        and n.meta->'notice'->>'kind' = 'consult_reply'
        and (n.id = ${run.triggerMessageId}::uuid or n.id in (
          select jsonb_array_elements_text(s.data->'steeredMessageIds')::uuid from agent_run_steps s
          where s.run_id = ${run.id}::uuid and s.kind = 'context' and s.data ? 'steeredMessageIds')))
      and not exists (select 1 from agent_runs r join agent_consultations c on c.asker_run_id = r.id
        where r.org_id = ${run.orgId}::uuid and r.channel_id = ${run.channelId}::uuid
          and r.thread_root_id = ${run.threadRootId}::uuid and r.agent_id = ${run.agentId}::uuid
          and (c.status = 'open' or c.reported_at is null))`),
  );
  if (!ready) return null;

  // The original holds the work, actions and other interactive cards. Only the words and their files go back.
  const { artifacts, media, readOutside } = answer.meta;
  return insertMessage(tx, {
    orgId: run.orgId,
    channelId: run.channelId,
    author: { type: "agent", agentId: run.agentId, runId: run.id, hop: run.hop },
    body: [...(answer.before ?? []), answer].map((part) => part.body).join("\n\n"),
    meta: { replyTo, handOffResult: { fromMessageId: answer.id }, artifacts, media, readOutside },
  });
}
