import { COOKIE_NAME } from "@shared/const";

export interface StreamedStagePayload {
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

export type StreamedPipelineEvent =
  | {
      type: "snapshot";
      projectId: number;
      projectStatus: string;
      stages: StreamedStagePayload[];
      emittedAt: string;
    }
  | {
      type: "stage_update";
      projectId: number;
      stage: StreamedStagePayload;
      emittedAt: string;
    }
  | {
      type: "substage_update";
      projectId: number;
      stageOrder: number;
      operationId: string;
      status: "pending" | "running" | "completed" | "warning" | "failed";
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

function getFallbackBearerHeader(): Record<string, string> {
  try {
    const raw = sessionStorage.getItem("manus-cookie");
    if (raw) {
      const prefix = `${COOKIE_NAME}=`;
      const pair = raw.split(";").find((s) => s.trim().startsWith(prefix));
      const token = pair?.trim().slice(prefix.length);
      if (token) {
        return { Authorization: `Bearer ${token}` };
      }
    }
  } catch {
    // sessionStorage unavailable
  }
  return {};
}

/**
 * Opens an authenticated SSE stream via fetch ReadableStream so both session cookies
 * and Bearer fallback tokens work identically to tRPC.
 */
export function subscribeProjectPipelineStream(
  projectId: number,
  callbacks: {
    onConnect?: () => void;
    onEvent: (event: StreamedPipelineEvent) => void;
    onDisconnect?: () => void;
  }
): () => void {
  const controller = new AbortController();
  let stopped = false;

  const connect = async () => {
    try {
      const res = await fetch(`/api/pipeline/events/${projectId}`, {
        method: "GET",
        credentials: "include",
        headers: {
          Accept: "text/event-stream",
          ...getFallbackBearerHeader(),
        },
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        callbacks.onDisconnect?.();
        return;
      }

      callbacks.onConnect?.();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          const dataLines: string[] = [];
          for (const line of frame.split("\n")) {
            if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join("\n")) as StreamedPipelineEvent;
              if (parsed && parsed.projectId === projectId) {
                callbacks.onEvent(parsed);
              }
            } catch {
              // Ignore malformed SSE event payload
            }
          }

          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // AbortError or network drop triggers fallback polling cleanly
    } finally {
      if (!stopped) {
        callbacks.onDisconnect?.();
      }
    }
  };

  void connect();

  return () => {
    stopped = true;
    controller.abort();
  };
}
