import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { validate } from "../middleware/validate.js";
import {
  directMessageService,
  heartbeatService,
  issueService,
  logActivity,
} from "../services/index.js";
import { assertCompanyAccess, getActorInfo } from "./authz.js";
import { logger } from "../middleware/logger.js";

const sendMessageSchema = z.object({
  body: z.string().trim().min(1).max(10_000),
});

export function directMessageRoutes(db: Db) {
  const router = Router();
  const svc = directMessageService(db);
  const issues = issueService(db);
  const heartbeat = heartbeatService(db);

  type BoardUserResult =
    | { userId: string }
    | { error: string; status: number };

  function requireBoardUser(req: Parameters<Parameters<typeof router.get>[1]>[0]): BoardUserResult {
    if (req.actor.type !== "board") {
      return { error: "Board authentication required", status: 403 };
    }
    if (!req.actor.userId) {
      return { error: "Board user context required", status: 403 };
    }
    return { userId: req.actor.userId };
  }

  router.get("/companies/:companyId/dm/threads", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const auth = requireBoardUser(req);
    if ("error" in auth) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const threads = await svc.listThreadsForUser(companyId, auth.userId);
    res.json(threads);
  });

  router.get("/companies/:companyId/dm/threads/:agentId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const agentId = req.params.agentId as string;
    assertCompanyAccess(req, companyId);
    const auth = requireBoardUser(req);
    if ("error" in auth) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const thread = await svc.getOrCreateThread(companyId, auth.userId, agentId);
      const messages = await svc.listMessages(thread.id);
      res.json({ thread, messages });
    } catch (err) {
      if (err instanceof Error && err.message === "Agent not found in company") {
        res.status(404).json({ error: "Agent not found" });
        return;
      }
      throw err;
    }
  });

  router.post(
    "/companies/:companyId/dm/threads/:agentId/messages",
    validate(sendMessageSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const agentId = req.params.agentId as string;
      assertCompanyAccess(req, companyId);
      const auth = requireBoardUser(req);
      if ("error" in auth) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
      const body = req.body.body as string;

      let thread;
      try {
        thread = await svc.getOrCreateThread(companyId, auth.userId, agentId);
      } catch (err) {
        if (err instanceof Error && err.message === "Agent not found in company") {
          res.status(404).json({ error: "Agent not found" });
          return;
        }
        throw err;
      }

      // Reuse the existing comment-creation pathway so the message lands in
      // issue_comments with all the standard plumbing (redaction, activity log,
      // etc.). The wakeup is fired separately below — addComment doesn't
      // include it.
      const comment = await issues.addComment(thread.id, body, {
        userId: auth.userId,
      });

      const actor = getActorInfo(req);
      await logActivity(db, {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        action: "direct_message.sent",
        entityType: "issue",
        entityId: thread.id,
        details: {
          threadAgentId: agentId,
          commentId: comment.id,
          bodySnippet: body.slice(0, 120),
        },
      });

      // Wake the target agent so it picks up the new message and replies. The
      // agent treats this like any other comment on an assigned issue.
      heartbeat
        .wakeup(agentId, {
          source: "on_demand",
          triggerDetail: "callback",
          reason: "direct_message",
          payload: {
            issueId: thread.id,
            commentId: comment.id,
            mutation: "comment",
            threadKind: "direct_message",
          },
          requestedByActorType: actor.actorType,
          requestedByActorId: actor.actorId,
          contextSnapshot: {
            issueId: thread.id,
            taskId: thread.id,
            commentId: comment.id,
            wakeCommentId: comment.id,
            wakeReason: "direct_message",
            source: "direct_message.message",
            threadKind: "direct_message",
          },
        })
        .catch((err) =>
          logger.warn(
            { err, threadId: thread.id, agentId },
            "failed to wake agent on direct message",
          ),
        );

      res.status(201).json({
        id: comment.id,
        threadId: thread.id,
        body: comment.body,
        authorAgentId: null,
        authorUserId: auth.userId,
        createdAt: comment.createdAt.toISOString(),
        updatedAt: comment.updatedAt.toISOString(),
        attachments: [],
      });
    },
  );

  return router;
}
