import { EventEmitter } from "events";
import type { Request, Response } from "express";
import * as db from "../db";
import { sdk } from "../_core/sdk";

export type PipelineSubstageStatus = "pending" | "running" | "completed" | "warning" | "failed";

export interface PipelineStageEventPayload {
  id: number;
  projectId: number;
  stageName: string;
  stageOrder: number;
  status: "pending" | "running" | "complete" | "partial" | "error";
  outputSummary: string | null;
  outputData: Record<string, unknown> | null;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
}

export type PipelineLiveEvent =
  | {
      type: "snapshot";
      projectId: number;
      projectStatus: string;
      stages: PipelineStageEventPayload[];
      emittedAt: string;
    }
  | {
      type: "stage_update";
      projectId: number;
      stage: PipelineStageEventPayload;
      emittedAt: string;
    }
  | {
      type: "substage_update";
      projectId: number;
      stageOrder: number;
      operationId: string;
      status: PipelineSubstageStatus;
      resultText?: string;
      emittedAt: string;
    }
  | {
      type: "project_status";
      projectId: number;
      status: "draft" | "running" | "complete" | "partial" | "error";
      error?: string;
      emittedAt: string;
    };

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

function channelFor(projectId: number): string {
  return `pipeline:${projectId}`;
}

export function serializeStageForEvent(stage: {
  id: number;
  projectId: number;
  stageName: string;
  stageOrder: number;
  status: "pending" | "running" | "complete" | "partial" | "error";
  outputSummary: string | null;
  outputData: Record<string, unknown> | null;
  startedAt: Date | string | null;
  completedAt: Date | string | null;
  error: string | null;
}): PipelineStageEventPayload {
  const toIso = (val: Date | string | null | undefined) => {
    if (!val) return null;
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
    return String(val);
  };
  return {
    id: stage.id,
    projectId: stage.projectId,
    stageName: stage.stageName,
    stageOrder: stage.stageOrder,
    status: stage.status,
    outputSummary: stage.outputSummary ?? null,
    outputData: stage.outputData ?? null,
    startedAt: toIso(stage.startedAt),
    completedAt: toIso(stage.completedAt),
    error: stage.error ?? null,
  };
}

export function emitPipelineEvent(event: PipelineLiveEvent): void {
  emitter.emit(channelFor(event.projectId), event);
}

export function subscribePipelineEvents(
  projectId: number,
  listener: (event: PipelineLiveEvent) => void
): () => void {
  const channel = channelFor(projectId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
}

function writeSseFrame(res: Response, payload: PipelineLiveEvent): void {
  if (res.writableEnded) return;
  res.write(`event: pipeline\ndata: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Registers authenticated Server-Sent Events endpoint for live pipeline state push.
 * Enforces identical ownership rules to tRPC assertProjectOwnership.
 */
export function registerPipelineEventRoutes(app: {
  get: (path: string, handler: (req: Request, res: Response) => void | Promise<void>) => void;
}): void {
  app.get("/api/pipeline/events/:projectId", async (req: Request, res: Response) => {
    const projectId = Number(req.params.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      res.status(400).json({ error: "Invalid projectId" });
      return;
    }

    let user: Awaited<ReturnType<typeof sdk.authenticateRequest>> | null = null;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const includeLegacy = Boolean(user.openId && user.openId.startsWith("local:"));
    const project = await db.getProjectById(projectId, user.id, {
      includeLegacyWorkspaceUserId: includeLegacy,
    });
    if (!project) {
      res.status(404).json({ error: "Project not found or access denied" });
      return;
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    try {
      const stages = await db.getPipelineStages(projectId);
      writeSseFrame(res, {
        type: "snapshot",
        projectId,
        projectStatus: project.status,
        stages: stages.map((s) =>
          serializeStageForEvent({
            ...s,
            outputData: s.outputData as Record<string, unknown> | null,
          })
        ),
        emittedAt: new Date().toISOString(),
      });
    } catch {
      // Non-fatal; live events still flow if DB snapshot fails
    }

    const unsubscribe = subscribePipelineEvents(projectId, (event) => {
      writeSseFrame(res, event);
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      }
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };

    req.on("close", cleanup);
    res.on("close", cleanup);
  });
}
