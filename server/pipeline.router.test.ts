import "dotenv/config";
import { describe, expect, it, afterAll } from "vitest";
import { appRouter } from "./routers";
import * as db from "./db";
import type { TrpcContext } from "./_core/context";
import {
  derivePipelineProgressSummary,
  formatStageStatusLabel,
} from "../client/src/lib/phase1DisplayHelpers";

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createTestCaller() {
  const user: AuthenticatedUser = {
    id: 9991,
    openId: "test-pipeline-router-user",
    email: "router-test@targetx.bio",
    name: "Router Test Researcher",
    loginMethod: "manus",
    role: "admin",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  const ctx: TrpcContext = {
    user,
    req: {
      protocol: "https",
      headers: {},
    } as TrpcContext["req"],
    res: {
      clearCookie: () => {},
    } as TrpcContext["res"],
  };

  return { caller: appRouter.createCaller(ctx), user };
}

describe("TargetX Phase 4 Step 2: Pipeline Router & UI Procedures", () => {
  const createdProjectIds: number[] = [];

  afterAll(async () => {
    // Teardown test projects created during router tests
    for (const id of createdProjectIds) {
      try {
        await db.deleteProject(id, 9991);
      } catch {
        // Ignore deletion error during cleanup
      }
    }
  });

  it("creates a new project via projects.create procedure with valid parameters", async () => {
    const { caller } = createTestCaller();

    const result = await caller.projects.create({
      name: "Phase 4 Router Test Project",
      description: "Testing tRPC pipeline integration",
      organism: "Oryza sativa",
      genome: "IRGSP-1.0",
      pamType: "NGG",
      inputMode: "sequence",
      inputText: "ATGGAACGTTCTAGCCGTCAGGGTAAGCGGCGGGGCCGGCCCCCCAAAAGGGGGCCAGCCGCAGCTGCCGCAGCAGCCACCACCACCGCCGCGGCGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAG",
    });

    expect(result).toBeDefined();
    expect(result.id).toBeGreaterThan(0);
    createdProjectIds.push(result.id);

    // Verify project can be retrieved
    const project = await caller.projects.get({ projectId: result.id });
    expect(project.name).toBe("Phase 4 Router Test Project");
    expect(project.organism).toBe("Oryza sativa");
    expect(project.status).toBe("draft");
  });

  it("handles invalid DNA sequences by marking Stage 0 as error and setting project status to error", async () => {
    const { caller } = createTestCaller();

    const project = await caller.projects.create({
      name: "Invalid DNA Test",
      organism: "Homo sapiens",
      inputMode: "sequence",
      inputText: "ATGC_INVALID_CHARACTERS_12345!",
    });
    createdProjectIds.push(project.id);

    const runResult = await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "sequence",
      inputText: "ATGC_INVALID_CHARACTERS_12345!",
    });

    expect(runResult.success).toBe(true);

    // Wait for async pipeline execution to reach validation failure
    let projectState = await caller.projects.get({ projectId: project.id });
    let attempts = 0;
    while (projectState.status !== "error" && attempts < 15) {
      await new Promise((r) => setTimeout(r, 400));
      projectState = await caller.projects.get({ projectId: project.id });
      attempts++;
    }

    expect(projectState.status).toBe("error");

    const stages = await caller.pipeline.getStages({ projectId: project.id });
    expect(stages.length).toBeGreaterThan(0);
    const stage0 = stages.find((s) => s.stageOrder === 0);
    expect(stage0).toBeDefined();
    expect(stage0?.status).toBe("error");
    expect(stage0?.outputSummary).toContain("Invalid nucleotide character(s) detected");
  }, 30000);

  it("handles valid sequences with zero PAM sites: completes without fabricating guides, offTargetRisk remains unassessed", async () => {
    const { caller } = createTestCaller();

    // 60-mer with NO 'GG' or 'CC' motifs
    const zeroPamSeq = "AAAAATTTTTAAAAATTTTTAAAAATTTTTAAAAATTTTTAAAAATTTTTAAAAATTTTT";

    const project = await caller.projects.create({
      name: "Zero PAM Validation",
      organism: "Homo sapiens",
      inputMode: "sequence",
      inputText: zeroPamSeq,
    });
    createdProjectIds.push(project.id);

    await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "sequence",
      inputText: zeroPamSeq,
    });

    // Wait for pipeline completion
    let projectState = await caller.projects.get({ projectId: project.id });
    let attempts = 0;
    while (projectState.status !== "complete" && projectState.status !== "error" && attempts < 35) {
      await new Promise((r) => setTimeout(r, 400));
      projectState = await caller.projects.get({ projectId: project.id });
      attempts++;
    }

    expect(projectState.status).toBe("complete");

    // Verify PAM detection stage recorded 0 PAMs
    const stages = await caller.pipeline.getStages({ projectId: project.id });
    const pamStage = stages.find((s) => s.stageOrder === 2);
    expect(pamStage?.status).toBe("complete");
    expect((pamStage?.outputData as any)?.totalPamCount).toBe(0);

    // Verify 0 candidates produced
    const candidates = await caller.candidates.list({ projectId: project.id });
    expect(candidates).toHaveLength(0);

    // Verify report recommends alternative endonuclease
    const report = await caller.reports.get({ projectId: project.id });
    expect(report).toBeDefined();
    expect(report?.recommendations).toContain("Cas12a");
  }, 30000);

  it("executes full 8-stage pipeline for target gene, persisting real candidates with unassessed risk and model scores", async () => {
    const { caller } = createTestCaller();

    const project = await caller.projects.create({
      name: "TP53 Target Analysis",
      organism: "Homo sapiens",
      inputMode: "gene",
      inputText: "TP53",
      targetGene: "TP53",
    });
    createdProjectIds.push(project.id);

    await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "gene",
      inputText: "TP53",
    });

    // Immediately verify all 8 stage rows exist in MySQL for genuine live progress polling
    const immediateStages = await caller.pipeline.getStages({ projectId: project.id });
    expect(immediateStages).toHaveLength(8);
    const immediateSummary = derivePipelineProgressSummary(immediateStages, "running");
    expect(immediateSummary.overallStatus).toBe("running");

    // Wait for pipeline completion
    let projectState = await caller.projects.get({ projectId: project.id });
    let attempts = 0;
    while (projectState.status !== "complete" && projectState.status !== "error" && attempts < 80) {
      await new Promise((r) => setTimeout(r, 500));
      projectState = await caller.projects.get({ projectId: project.id });
      attempts++;
    }

    expect(projectState.status).toBe("complete");

    // Verify all 8 stages are complete with real timestamps and outputSummary (refresh restoration)
    const stages = await caller.pipeline.getStages({ projectId: project.id });
    expect(stages).toHaveLength(8);
    for (const stage of stages) {
      expect(stage.status).toBe("complete");
      expect(stage.startedAt).toBeTruthy();
      expect(stage.completedAt).toBeTruthy();
      expect(Boolean(stage.outputSummary && stage.outputSummary.length > 0)).toBe(true);
    }

    // Stage 5 off-target must remain explicitly labeled "Unassessed" even when pipeline finishes
    const offtargetStage = stages.find((s) => s.stageName === "offtarget");
    expect(formatStageStatusLabel(offtargetStage?.status, offtargetStage?.stageName, offtargetStage?.outputData)).toBe("Unassessed");
    const restoredSummary = derivePipelineProgressSummary(stages, projectState.status);
    expect(restoredSummary.overallStatus).toBe("complete");
    expect(restoredSummary.finishedCount).toBe(8);

    // Verify candidates were created and retrieved
    const candidates = await caller.candidates.list({ projectId: project.id, sortBy: "finalRank", sortOrder: "asc" });
    expect(candidates.length).toBeGreaterThan(0);

    const topCand = candidates[0];
    expect(topCand.finalRank).toBe(1);
    expect(topCand.guideSequence).toHaveLength(20);
    expect(topCand.offTargetRisk).toBe("unassessed"); // Strictly unassessed, never fabricated low

    // Verify Random Forest score is either a valid probability float in [0, 1] or null (if context incomplete)
    if (topCand.randomForestScore !== null) {
      expect(typeof topCand.randomForestScore).toBe("number");
      expect(topCand.randomForestScore).toBeGreaterThanOrEqual(0);
      expect(topCand.randomForestScore).toBeLessThanOrEqual(1);
    }
  }, 45000);

  it("persists failed stage error state and restores error summary cleanly", async () => {
    const { caller } = createTestCaller();
    const project = await caller.projects.create({
      name: "Invalid Sequence Error Propagation Test",
      organism: "Homo sapiens",
      inputMode: "sequence",
      inputText: "INVALID_XYZ_1234567890",
      targetSequence: "INVALID_XYZ_1234567890",
    });
    createdProjectIds.push(project.id);

    await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "sequence",
      inputText: "INVALID_XYZ_1234567890",
    });

    let projectState = await caller.projects.get({ projectId: project.id });
    let attempts = 0;
    while (projectState.status !== "complete" && projectState.status !== "error" && attempts < 40) {
      await new Promise((r) => setTimeout(r, 300));
      projectState = await caller.projects.get({ projectId: project.id });
      attempts++;
    }

    expect(projectState.status).toBe("error");
    const stages = await caller.pipeline.getStages({ projectId: project.id });
    expect(stages.some((s) => s.status === "error" && Boolean(s.error))).toBe(true);

    const restoredError = derivePipelineProgressSummary(stages, projectState.status);
    expect(restoredError.overallStatus).toBe("error");
    expect(restoredError.lastError).toBeTruthy();
  }, 30000);

  it("prevents duplicate backend execution when runPipeline is triggered twice while running and supports direct Results loading", async () => {
    const { caller } = createTestCaller();
    const seq = "ATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGGAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTCCCCCTTGCCGTCCCAAGCAATGGATGATTTGATGCTGTCCCCGGACGATATTGAACAATGGTTCACTGAAGACCCAGGTCCAGATGAAGCTCCCAGAATGCCAGAGGCTGCTCCCCGCGTGGCCCCTGCACCAGCAGCTCCTACACCGGCGGCCCC";

    const project = await caller.projects.create({
      name: "Three-Screen Idempotency & Results Test",
      organism: "Homo sapiens",
      inputMode: "sequence",
      inputText: seq,
      targetSequence: seq,
    });
    createdProjectIds.push(project.id);

    const firstCall = await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "sequence",
      inputText: seq,
    });
    expect(firstCall.success).toBe(true);
    expect((firstCall as any).alreadyRunning).toBe(false);

    // Duplicate click while running must NOT spawn another execution
    const secondCall = await caller.pipeline.runPipeline({
      projectId: project.id,
      inputMode: "sequence",
      inputText: seq,
    });
    expect(secondCall.success).toBe(true);
    expect((secondCall as any).alreadyRunning).toBe(true);

    // Wait for single execution to complete
    let projectState = await caller.projects.get({ projectId: project.id });
    let attempts = 0;
    while (projectState.status !== "complete" && projectState.status !== "error" && attempts < 80) {
      await new Promise((r) => setTimeout(r, 500));
      projectState = await caller.projects.get({ projectId: project.id });
      attempts++;
    }
    expect(projectState.status).toBe("complete");

    // Screen 3 (Results) read-only data fetch loads persisted output without triggering runPipeline
    const [stages, candidates, shapRows, report] = await Promise.all([
      caller.pipeline.getStages({ projectId: project.id }),
      caller.candidates.list({ projectId: project.id, sortBy: "finalRank", sortOrder: "asc" }),
      caller.shap.summary({ projectId: project.id }),
      caller.reports.get({ projectId: project.id }),
    ]);

    expect(stages).toHaveLength(8);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].finalRank).toBe(1);
    expect(candidates[0].offTargetRisk).toBe("unassessed");
    expect(Array.isArray(shapRows)).toBe(true);
    expect(report).toBeDefined();
    expect(report?.reportTitle).toBeTruthy();
  }, 45000);
});
