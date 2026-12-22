import { afterAll, describe, expect, it } from "vitest";
import {
  disableMlWorker,
  enableMlWorker,
  getMlWorkerStatus,
  predictDeepSpCas9Scores,
  predictRandomForestScores,
  predictTreeShapAttributions,
  shutdownMlWorker,
  warmUpMlWorker,
} from "./pipeline/mlPredictor";
import {
  emitPipelineEvent,
  subscribePipelineEvents,
  type PipelineLiveEvent,
} from "./pipeline/pipelineEvents";

describe("TargetX Persistent ML Worker & Live SSE Event Bus", () => {
  afterAll(() => {
    disableMlWorker();
    shutdownMlWorker();
  });

  it("executes genuine dynamic inference in warm persistent ml_worker.py with exact subprocess parity", async () => {
    const sampleInputs = [
      { id: "g1", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      { id: "g2", sequence30: "GTTCTAGCCGTCAGGGTAAGAGGTTATAGG" },
    ];

    // Baseline: cold subprocess execution
    disableMlWorker();
    const coldTree = await predictRandomForestScores(sampleInputs, { timeoutMs: 45000 });
    const coldDeep = await predictDeepSpCas9Scores(sampleInputs, { timeoutMs: 45000 });
    const coldShap = await predictTreeShapAttributions(sampleInputs, { timeoutMs: 45000 });

    expect(coldTree.status).toBe("success");
    expect(coldDeep.status).toBe("success");
    expect(coldShap.status).toBe("success");

    // Warm persistent worker execution
    enableMlWorker();
    const warmInfo = await warmUpMlWorker();
    expect(warmInfo).not.toBeNull();
    expect(getMlWorkerStatus().running).toBe(true);

    const warmTree = await predictRandomForestScores(sampleInputs, { timeoutMs: 30000 });
    const warmDeep = await predictDeepSpCas9Scores(sampleInputs, { timeoutMs: 30000 });
    const warmShap = await predictTreeShapAttributions(sampleInputs, { timeoutMs: 30000 });

    expect(warmTree.status).toBe("success");
    expect(warmDeep.status).toBe("success");
    expect(warmShap.status).toBe("success");

    // Exact numeric parity with standalone runners
    expect(warmTree.scores.get("g1")).toBe(coldTree.scores.get("g1"));
    expect(warmTree.xgboostScores.get("g1")).toBe(coldTree.xgboostScores.get("g1"));
    expect(warmTree.lightgbmScores.get("g1")).toBe(coldTree.lightgbmScores.get("g1"));
    expect(warmTree.ensembleScores.get("g1")).toBe(coldTree.ensembleScores.get("g1"));
    expect(warmDeep.scores.get("g1")).toBe(coldDeep.scores.get("g1"));
    expect(warmDeep.scores.get("g2")).toBe(coldDeep.scores.get("g2"));
    expect(warmShap.explanations[0]?.expectedValue).toBe(coldShap.explanations[0]?.expectedValue);
    expect(warmShap.explanations[0]?.features).toEqual(coldShap.explanations[0]?.features);

    // Distinct DNA sequences must yield distinct real predictions (never hardcoded)
    expect(warmTree.ensembleScores.get("g1")).not.toBe(warmTree.ensembleScores.get("g2"));
    expect(warmDeep.scores.get("g1")).not.toBe(warmDeep.scores.get("g2"));

    disableMlWorker();
    expect(getMlWorkerStatus().running).toBe(false);
  }, 90000);

  it("delivers project-isolated real-time SSE stage and substage events", () => {
    const received101: PipelineLiveEvent[] = [];
    const received202: PipelineLiveEvent[] = [];

    const unsub101 = subscribePipelineEvents(101, (ev) => received101.push(ev));
    const unsub202 = subscribePipelineEvents(202, (ev) => received202.push(ev));

    emitPipelineEvent({
      type: "substage_update",
      projectId: 101,
      stageOrder: 4,
      operationId: "s4_rf",
      status: "completed",
      resultText: "Completed in 180ms",
      emittedAt: new Date().toISOString(),
    });
    emitPipelineEvent({
      type: "project_status",
      projectId: 202,
      status: "complete",
      emittedAt: new Date().toISOString(),
    });

    expect(received101).toHaveLength(1);
    expect(received101[0]?.type).toBe("substage_update");
    expect(received202).toHaveLength(1);
    expect(received202[0]?.type).toBe("project_status");

    unsub101();
    unsub202();

    emitPipelineEvent({
      type: "project_status",
      projectId: 101,
      status: "complete",
      emittedAt: new Date().toISOString(),
    });
    expect(received101).toHaveLength(1);
  });
});
