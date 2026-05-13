import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, issueComments, issues } from "@paperclipai/db";
import { deriveAgentUrlKey } from "@paperclipai/shared";
import { issueService } from "./issues.js";

/**
 * Direct Messages service — Slack-like private chat between a board user and an
 * agent. Each (user, agent) thread is stored as a single hidden issue with
 * `originKind = "direct_message"` and `originId = userId`. Messages are rows in
 * `issue_comments`. The agent's reply comes through the existing wakeup +
 * comment pipeline (see addMessage in the route layer).
 *
 * Hidden DM-thread issues are excluded from Inbox / Issues / Kanban / agent
 * detail views because every list query filters `hiddenAt IS NULL`.
 */

export interface DirectMessageSummary {
  agentId: string;
  agentName: string;
  agentRole: string;
  agentIcon: string | null;
  agentUrlKey: string;
  threadId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastAuthor: "user" | "agent" | null;
}

export interface DirectMessageAttachment {
  id: string;
  contentType: string;
  byteSize: number;
  originalFilename: string | null;
  contentPath: string;
  createdAt: string;
}

export interface DirectMessageRow {
  id: string;
  threadId: string;
  body: string;
  authorAgentId: string | null;
  authorUserId: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: DirectMessageAttachment[];
}

export interface DirectMessageThread {
  id: string;
  agentId: string;
  userId: string;
  companyId: string;
  createdAt: string;
  updatedAt: string;
}

const DM_ORIGIN_KIND = "direct_message" as const;

function buildThreadTitle(agentName: string): string {
  return `Direct messages — ${agentName}`;
}

export function directMessageService(db: Db) {
  const issues_ = issueService(db);

  /**
   * Find the existing DM thread issue for (companyId, userId, agentId). The
   * caller's userId is the `originId`. Returns the raw issue row or null.
   */
  async function findThreadIssue(companyId: string, userId: string, agentId: string) {
    const [row] = await db
      .select()
      .from(issues)
      .where(
        and(
          eq(issues.companyId, companyId),
          eq(issues.originKind, DM_ORIGIN_KIND),
          eq(issues.originId, userId),
          eq(issues.assigneeAgentId, agentId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  return {
    /**
     * Returns the DM thread issue for (companyId, userId, agentId), creating it
     * if it doesn't exist. New threads are immediately marked hidden so they
     * never appear in regular issue views.
     */
    getOrCreateThread: async (
      companyId: string,
      userId: string,
      agentId: string,
    ): Promise<DirectMessageThread> => {
      const existing = await findThreadIssue(companyId, userId, agentId);
      if (existing) {
        return {
          id: existing.id,
          agentId,
          userId,
          companyId: existing.companyId,
          createdAt: existing.createdAt.toISOString(),
          updatedAt: existing.updatedAt.toISOString(),
        };
      }

      // Look up the agent name for the title (and to verify the agent belongs
      // to the company).
      const [agentRow] = await db
        .select({ name: agents.name, companyId: agents.companyId })
        .from(agents)
        .where(eq(agents.id, agentId))
        .limit(1);
      if (!agentRow || agentRow.companyId !== companyId) {
        throw new Error("Agent not found in company");
      }

      // Delegate to issueService.create so we get the proper company-scoped
      // issue-number allocation and counter management. Then immediately hide
      // the issue so it never surfaces in issue/kanban/inbox lists.
      const created = await issues_.create(companyId, {
        title: buildThreadTitle(agentRow.name),
        description: null,
        status: "in_progress",
        priority: "medium",
        assigneeAgentId: agentId,
        assigneeUserId: null,
        createdByUserId: userId,
        originKind: DM_ORIGIN_KIND,
        originId: userId,
      });

      await db
        .update(issues)
        .set({ hiddenAt: new Date(), updatedAt: new Date() })
        .where(eq(issues.id, created.id));

      return {
        id: created.id,
        agentId,
        userId,
        companyId,
        createdAt: created.createdAt.toISOString(),
        updatedAt: new Date().toISOString(),
      };
    },

    /**
     * Lists every DM thread the user has with any agent in the company. Returns
     * one row per (user, agent) pair, sorted by most recent activity first.
     * Only existing threads are returned — agents the user has never DM'd are
     * omitted (the FE shows the full agent list separately for new-DM start).
     */
    listThreadsForUser: async (
      companyId: string,
      userId: string,
    ): Promise<DirectMessageSummary[]> => {
      const threadIssues = await db
        .select({
          id: issues.id,
          assigneeAgentId: issues.assigneeAgentId,
          updatedAt: issues.updatedAt,
        })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, companyId),
            eq(issues.originKind, DM_ORIGIN_KIND),
            eq(issues.originId, userId),
          ),
        );

      if (threadIssues.length === 0) return [];
      const threadIds = threadIssues.map((row) => row.id);
      const agentIds = threadIssues
        .map((row) => row.assigneeAgentId)
        .filter((id): id is string => Boolean(id));

      const lastComments = await db
        .select({
          issueId: issueComments.issueId,
          body: issueComments.body,
          createdAt: issueComments.createdAt,
          authorAgentId: issueComments.authorAgentId,
          authorUserId: issueComments.authorUserId,
          rn: sql<number>`row_number() over (partition by ${issueComments.issueId} order by ${issueComments.createdAt} desc)`,
        })
        .from(issueComments)
        .where(inArray(issueComments.issueId, threadIds));

      const lastByThread = new Map<string, typeof lastComments[number]>();
      for (const row of lastComments) {
        if (Number(row.rn) === 1) lastByThread.set(row.issueId, row);
      }

      const agentRows = agentIds.length > 0
        ? await db
            .select({
              id: agents.id,
              name: agents.name,
              role: agents.role,
              icon: agents.icon,
            })
            .from(agents)
            .where(inArray(agents.id, agentIds))
        : [];
      const agentById = new Map(agentRows.map((a) => [a.id, a]));

      const summaries: DirectMessageSummary[] = threadIssues
        .map((thread) => {
          if (!thread.assigneeAgentId) return null;
          const agent = agentById.get(thread.assigneeAgentId);
          if (!agent) return null;
          const last = lastByThread.get(thread.id);
          return {
            agentId: agent.id,
            agentName: agent.name,
            agentRole: agent.role,
            agentIcon: agent.icon,
            agentUrlKey: deriveAgentUrlKey(agent.name, agent.id),
            threadId: thread.id,
            lastMessageAt: last ? last.createdAt.toISOString() : null,
            lastMessagePreview: last ? last.body.slice(0, 140) : null,
            lastAuthor: last
              ? last.authorAgentId
                ? "agent"
                : last.authorUserId
                  ? "user"
                  : null
              : null,
          };
        })
        .filter((row): row is DirectMessageSummary => row !== null);

      summaries.sort((a, b) => {
        const aTime = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
        const bTime = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
        return bTime - aTime;
      });

      return summaries;
    },

    /** Loads the full message history for a thread, ordered oldest first. */
    listMessages: async (threadIssueId: string): Promise<DirectMessageRow[]> => {
      const rows = await db
        .select({
          id: issueComments.id,
          issueId: issueComments.issueId,
          body: issueComments.body,
          authorAgentId: issueComments.authorAgentId,
          authorUserId: issueComments.authorUserId,
          createdAt: issueComments.createdAt,
          updatedAt: issueComments.updatedAt,
        })
        .from(issueComments)
        .where(eq(issueComments.issueId, threadIssueId))
        .orderBy(asc(issueComments.createdAt));

      // Fetch attachments for the thread and group them by comment id.
      const attachments = await issues_.listAttachments(threadIssueId);
      const attachmentsByComment = new Map<string, DirectMessageAttachment[]>();
      for (const att of attachments) {
        if (!att.issueCommentId) continue;
        const list = attachmentsByComment.get(att.issueCommentId) ?? [];
        list.push({
          id: att.id,
          contentType: att.contentType,
          byteSize: att.byteSize,
          originalFilename: att.originalFilename,
          contentPath: `/api/attachments/${att.id}/content`,
          createdAt: att.createdAt.toISOString(),
        });
        attachmentsByComment.set(att.issueCommentId, list);
      }

      return rows.map((row) => ({
        id: row.id,
        threadId: row.issueId,
        body: row.body,
        authorAgentId: row.authorAgentId,
        authorUserId: row.authorUserId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        attachments: attachmentsByComment.get(row.id) ?? [],
      }));
    },

    /** Internal helper: surface the issue id for an existing thread (or null). */
    findThreadIssueId: async (companyId: string, userId: string, agentId: string) => {
      const row = await findThreadIssue(companyId, userId, agentId);
      return row?.id ?? null;
    },

    /** Internal helper: confirm an issue is a DM thread before mutating it. */
    isDirectMessageThread: async (issueId: string): Promise<boolean> => {
      const [row] = await db
        .select({ originKind: issues.originKind })
        .from(issues)
        .where(eq(issues.id, issueId))
        .limit(1);
      return row?.originKind === DM_ORIGIN_KIND;
    },
  };
}

export const DIRECT_MESSAGE_ORIGIN_KIND = DM_ORIGIN_KIND;
