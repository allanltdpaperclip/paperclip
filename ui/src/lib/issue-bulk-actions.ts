import type { Issue } from "@paperclipai/shared";

/** Statuses that count as "active / in-flight" for the force-heartbeat action. */
const ACTIVE_ISSUE_STATUSES = new Set([
  "todo",
  "backlog",
  "in_progress",
  "in_review",
  "blocked",
]);

/**
 * Returns the ids of issues that are eligible for the bulk "archive done and
 * cancelled" action. Hidden issues are skipped so DM threads and previously-
 * archived tickets are never re-archived.
 */
export function getArchivableCompletedIssueIds(issues: readonly Issue[]): string[] {
  const ids: string[] = [];
  for (const issue of issues) {
    if (issue.hiddenAt) continue;
    if (issue.status === "done" || issue.status === "cancelled") {
      ids.push(issue.id);
    }
  }
  return ids;
}

/**
 * Returns the unique set of agent ids that should be woken when the user fires
 * the "force heartbeat" action. We wake agents that are assigned to issues in
 * an active state (todo/backlog/in_progress/in_review/blocked) so they re-check
 * the work in flight.
 */
export function getAgentIdsToForceHeartbeat(issues: readonly Issue[]): string[] {
  const ids = new Set<string>();
  for (const issue of issues) {
    if (issue.hiddenAt) continue;
    if (!ACTIVE_ISSUE_STATUSES.has(issue.status)) continue;
    if (issue.assigneeAgentId) ids.add(issue.assigneeAgentId);
  }
  return [...ids];
}
