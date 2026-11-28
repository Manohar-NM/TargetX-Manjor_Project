import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as db from "./db";
import * as mlPredictor from "./pipeline/mlPredictor";
import { runBackendPipeline } from "./pipeline/stageHandlers";
import {
  grnaCandidates,
  pipelineStages,
  projects,
  reports,
  shapResults,
  users,
} from "../drizzle/schema";

describe("TargetX Phase 1 Remediation: Coordinates, ML Failures, DB Features, TreeSHAP & Reports", () => {
  let testOpenId: string;
  let testUserId: number;
  const createdProjectIds: number[] = [];

  async function createIsolatedProject(input: {
    name: string;
    organism: string;
    genome?: string;
    inputMode: "nlp" | "gene" | "sequence";
    inputText: string;
    targetGene?: string;
  }) {
    const res = await db.createProject({
      userId: testUserId,
      name: input.name,
      organism: input.organism,
      genome: input.genome,
      pamType: "NGG",
      inputMode: input.inputMode,
      inputText: input.inputText,
      targetGene: input.targetGene,
    });
    createdProjectIds.push(res.id);
    return res.id;
  }

  beforeAll(async () => {
    testOpenId = `test_phase1_user_${Date.now()}`;
    await db.upsertUser({
      openId: testOpenId,
      name: "TargetX Phase 1 Test User",
      email: "phase1@targetx.internal",
      loginMethod: "test",
      role: "user",
    });
    const user = await db.getUserByOpenId(testOpenId);
    expect(user).toBeDefined();
    testUserId = user!.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const dbConn = await db.getDb();
    if (dbConn) {
      for (const pid of createdProjectIds) {
        await dbConn.delete(shapResults).where(eq(shapResults.projectId, pid));
        await dbConn.delete(reports).where(eq(reports.projectId, pid));
        await dbConn.delete(grnaCandidates).where(eq(grnaCandidates.projectId, pid));
        await dbConn.delete(pipelineStages).where(eq(pipelineStages.projectId, pid));
        await dbConn.delete(projects).where(eq(projects.id, pid));
      }
      await dbConn.delete(users).where(eq(users.openId, testOpenId));
    }
  });

  it("marks TP53 genomic coordinates unverified (no linear fabrication), persists full DB features, genuine TreeSHAP, and populated report.results", async () => {
    const pid = await createIsolatedProject({
      name: "Phase 1 TP53 Unverified Coords & Full Persistence",
      organism: "Homo sapiens",
      genome: "GRCh38",
      inputMode: "gene",
      inputText: "TP53",
      targetGene: "TP53",
    });

    const out = await runBackendPipeline({
      projectId: pid,
      inputText: "TP53",
      inputMode: "gene",
      targetGene: "TP53",
      organism: "Homo sapiens",
      genome: "GRCh38",
    });

    expect(out.success).toBe(true);
    expect(out.candidates.length).toBeGreaterThan(5);

    // 1. Genomic coordinates MUST be marked unverified for unannotated TP53 (zero fabricated chr17 offsets)
    const stage1 = out.stages.find((s) => s.stageName === "gene_id");
    const stage3 = out.stages.find((s) => s.stageName === "grna_generation");
    expect((stage1?.data as any)?.genomicCoordinatesVerified).toBe(false);
    expect((stage1?.data as any)?.coordinateStatus).toBe("unverified");
    expect((stage3?.data as any)?.genomicCoordinatesVerified).toBe(false);
    expect((stage3?.data as any)?.coordinateStatus).toBe("unverified");

    const dbCandidates = await db.getProjectCandidates(pid, { sortBy: "finalRank", sortOrder: "asc" });
    expect(dbCandidates.length).toBe(out.candidates.length);
    for (const c of dbCandidates) {
      expect(c.chromosome).toBeNull();
      expect(c.startPosition).toBeGreaterThanOrEqual(1);
      expect(c.endPosition).toBeLessThanOrEqual(260);
      // Verify previously-zeroed DB feature columns are now populated
      expect(
        (c.position1A ?? 0) + (c.position1G ?? 0) + (c.position1T ?? 0) + (c.position1C ?? 0)
      ).toBe(1);
      expect(
        (c.position2A ?? 0) + (c.position2G ?? 0) + (c.position2T ?? 0) + (c.position2C ?? 0)
      ).toBe(1);
      expect(c.tm).toBeGreaterThan(30);
      expect(c.heuristicScore).toBeGreaterThan(0);
      expect(c.pamDistance).toBeGreaterThanOrEqual(1);
    }

    // 2. Genuine TreeSHAP attributions persisted for all eligible 30-mer candidates (NOT hardcoded 4 rows for 1 guide)
    const stage6 = out.stages.find((s) => s.stageName === "explainability");
    const stage6Data = stage6?.data as any;
    expect(stage6Data?.isGenuineShap).toBe(true);
    expect(stage6Data?.attributionType).toBe("tree_shap");
    expect(stage6Data?.isCompleteEnsembleExplanation).toBe(false);
    expect(stage6Data?.excludedModels).toContain("random_forest_efficiency_v1.joblib (15% ensemble weight)");
    expect(stage6Data?.coverageNote).toContain("50:35");
    expect(stage6Data?.treeShapCandidateCount).toBeGreaterThan(1);
    expect(stage6Data?.allCandidatesExplained).toBe(false); // TP53 has boundary guides without 30-mers

    const dbConn = await db.getDb();
    const shapRows = await dbConn!
      .select()
      .from(shapResults)
      .where(eq(shapResults.projectId, pid));
    expect(shapRows.length).toBe(stage6Data.treeShapCandidateCount * 6);
    expect(shapRows.every((r) => r.attributionType === "tree_shap")).toBe(true);
    expect(shapRows.every((r) => (r.modelName || "").includes("lightgbm_efficiency_v1.joblib"))).toBe(true);

    // 3. Report results JSON non-null, organism-aware, and distinguishes heuristic vs ML vs DeepSpCas9 rankings
    const report = await db.getProjectReport(pid);
    expect(report).toBeDefined();
    expect(report!.results).not.toBeNull();
    expect(report!.recommendations).toContain("Homo sapiens");
    expect(report!.recommendations).not.toContain("rice protoplast");
    const resultsObj = report!.results as any;
    expect(resultsObj.target.coordinateStatus).toBe("unverified");
    expect(resultsObj.rankingMethodology.mlReRankingApplied).toBe(false);
    expect(Array.isArray(resultsObj.topByHeuristicRank)).toBe(true);
    expect(Array.isArray(resultsObj.topByMlEnsemble)).toBe(true);
    expect(Array.isArray(resultsObj.topByDeepSpCas9)).toBe(true);
  }, 45000);

  it("marks Stage 5 as 'error' and sets project status to 'error' when all ML runners time out or fail", async () => {
    const pid = await createIsolatedProject({
      name: "Phase 1 Total ML Failure Test",
      organism: "Homo sapiens",
      genome: "GRCh38",
      inputMode: "sequence",
      inputText: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC",
    });

    const rfSpy = vi.spyOn(mlPredictor, "predictRandomForestScores").mockImplementation(async (inputs) => {
      const rfMap = new Map<string, number | null>();
      const xgbMap = new Map<string, number | null>();
      const lgbMap = new Map<string, number | null>();
      const ensMap = new Map<string, number | null>();
      const details = inputs.map((inp) => {
        rfMap.set(inp.id, null);
        xgbMap.set(inp.id, null);
        lgbMap.set(inp.id, null);
        ensMap.set(inp.id, null);
        return {
          id: inp.id,
          randomForestScore: null,
          xgboostScore: null,
          lightgbmScore: null,
          ensembleScore: null,
          status: "timeout",
        };
      });
      return {
        success: false,
        status: "error",
        model: "random_forest_efficiency_v1.joblib",
        failedModels: {
          randomForest: "timeout_60000ms",
          xgboost: "timeout_60000ms",
          lightgbm: "timeout_60000ms",
        },
        scores: rfMap,
        xgboostScores: xgbMap,
        lightgbmScores: lgbMap,
        ensembleScores: ensMap,
        details,
        predictions: details,
        error: "Execution timed out after 60000ms",
        inferenceTimeMs: 60001,
      };
    });

    const deepSpy = vi.spyOn(mlPredictor, "predictDeepSpCas9Scores").mockImplementation(async (inputs) => {
      const map = new Map<string, number | null>();
      const details = inputs.map((inp) => {
        map.set(inp.id, null);
        return { id: inp.id, deepSpCas9Score: null, status: "timeout" };
      });
      return {
        success: false,
        status: "error",
        model: "deepspcas9_cnn_v2.pt",
        scores: map,
        details,
        predictions: details,
        summary: { total: inputs.length, scored: 0, failed: inputs.length },
        error: "Execution timed out after 60000ms",
        inferenceTimeMs: 60001,
      };
    });

    try {
      const out = await runBackendPipeline({
        projectId: pid,
        inputText: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC",
        inputMode: "sequence",
      });

      expect(out.success).toBe(false);
      const stages = await db.getPipelineStages(pid);
      const effStage = stages.find((s) => s.stageName === "efficiency");
      expect(effStage?.status).toBe("error");
      expect(effStage?.error).toContain("timed out");
      expect((effStage?.outputData as any)?.failedModels?.lightgbm).toBe("timeout_60000ms");

      const proj = await db.getProjectById(pid);
      expect(proj?.status).toBe("error");

      const cands = await db.getProjectCandidates(pid);
      expect(cands.length).toBeGreaterThan(0);
      expect(cands[0].randomForestScore).toBeNull();
      expect(cands[0].ensembleScore).toBeNull();
      expect(cands[0].deepSpCas9Score).toBeNull();
    } finally {
      rfSpy.mockRestore();
      deepSpy.mockRestore();
    }
  }, 30000);

  it("marks Stage 5 as 'partial', records failedModels, and preserves surviving scores when only DeepSpCas9 + LightGBM fail", async () => {
    const pid = await createIsolatedProject({
      name: "Phase 1 Partial ML Failure Test",
      organism: "Homo sapiens",
      genome: "GRCh38",
      inputMode: "sequence",
      inputText: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC",
    });

    const rfSpy = vi.spyOn(mlPredictor, "predictRandomForestScores").mockImplementation(async (inputs) => {
      const rfMap = new Map<string, number | null>();
      const xgbMap = new Map<string, number | null>();
      const lgbMap = new Map<string, number | null>();
      const ensMap = new Map<string, number | null>();
      const details = inputs.map((inp) => {
        rfMap.set(inp.id, 0.436319);
        xgbMap.set(inp.id, 0.485124);
        lgbMap.set(inp.id, null);
        ensMap.set(inp.id, 0.470483);
        return {
          id: inp.id,
          randomForestScore: 0.436319,
          xgboostScore: 0.485124,
          lightgbmScore: null,
          ensembleScore: 0.470483,
          status: "partial",
        };
      });
      return {
        success: false,
        status: "partial",
        model: "random_forest_efficiency_v1.joblib",
        models: {
          randomForest: "random_forest_efficiency_v1.joblib",
          xgboost: "xgboost_efficiency_v1.joblib",
        },
        failedModels: {
          lightgbm: "missing_model_file",
        },
        scores: rfMap,
        xgboostScores: xgbMap,
        lightgbmScores: lgbMap,
        ensembleScores: ensMap,
        details,
        predictions: details,
        error: "Incomplete ensemble: lightgbm: missing_model_file",
        inferenceTimeMs: 500,
      };
    });

    const deepSpy = vi.spyOn(mlPredictor, "predictDeepSpCas9Scores").mockImplementation(async (inputs) => {
      const map = new Map<string, number | null>();
      const details = inputs.map((inp) => {
        map.set(inp.id, null);
        return { id: inp.id, deepSpCas9Score: null, status: "checkpoint_missing" };
      });
      return {
        success: false,
        status: "error",
        model: "deepspcas9_cnn_v2.pt",
        scores: map,
        details,
        predictions: details,
        summary: { total: inputs.length, scored: 0, failed: inputs.length },
        error: "Checkpoint missing",
        inferenceTimeMs: 200,
      };
    });

    const shapSpy = vi.spyOn(mlPredictor, "predictTreeShapAttributions").mockImplementation(async (inputs) => ({
      success: false,
      status: "partial",
      attributionType: "tree_shap",
      modelUsed: "xgboost_efficiency_v1.joblib",
      failedModels: { lightgbm: "missing_model_file" },
      explainedCount: inputs.length,
      totalCount: inputs.length,
      explanations: inputs.map((inp) => ({
        id: inp.id,
        status: "partial",
        attributionType: "tree_shap",
        modelUsed: "xgboost_efficiency_v1.joblib",
        expectedValue: 0.45,
        shapSumPlusExpected: 0.485124,
        features: [
          {
            featureName: "gc_content_30mer",
            shapValue: 0.035124,
            featureValue: 0.6,
            contribution: 0.035124,
            direction: "positive",
          },
        ],
      })),
      error: "lightgbm: missing_model_file",
      inferenceTimeMs: 100,
    }));

    try {
      const out = await runBackendPipeline({
        projectId: pid,
        inputText: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC",
        inputMode: "sequence",
      });

      expect(out.success).toBe(true);
      const stages = await db.getPipelineStages(pid);
      const effStage = stages.find((s) => s.stageName === "efficiency");
      expect(effStage?.status).toBe("partial");
      expect(effStage?.error).toContain("missing_model_file");
      expect((effStage?.outputData as any)?.failedModels?.lightgbm).toBe("missing_model_file");
      expect((effStage?.outputData as any)?.failedModels?.deepSpCas9).toContain("Checkpoint missing");

      const cands = await db.getProjectCandidates(pid);
      const contextCand = cands.find((c) => c.randomForestScore !== null);
      expect(contextCand).toBeDefined();
      expect(contextCand!.randomForestScore).toBeCloseTo(0.436319, 5);
      expect(contextCand!.xgboostScore).toBeCloseTo(0.485124, 5);
      expect(contextCand!.lightgbmScore).toBeNull();
      expect(contextCand!.deepSpCas9Score).toBeNull();
    } finally {
      rfSpy.mockRestore();
      deepSpy.mockRestore();
      shapSpy.mockRestore();
    }
  }, 30000);

  it("labels Stage 7 explanations strictly as 'heuristic' (non-SHAP) when no 30-mer context is available", async () => {
    const pid = await createIsolatedProject({
      name: "Phase 1 Boundary 23-mer Heuristic Explainability Test",
      organism: "Homo sapiens",
      genome: "GRCh38",
      inputMode: "sequence",
      inputText: "ATGGAACGTTCTAGCCGTCACGG",
    });

    const out = await runBackendPipeline({
      projectId: pid,
      inputText: "ATGGAACGTTCTAGCCGTCACGG",
      inputMode: "sequence",
    });

    expect(out.success).toBe(true);
    const stage6 = out.stages.find((s) => s.stageName === "explainability");
    expect((stage6?.data as any)?.isGenuineShap).toBe(false);
    expect((stage6?.data as any)?.attributionType).toBe("heuristic");
    expect((stage6?.data as any)?.treeShapCandidateCount).toBe(0);
    expect((stage6?.data as any)?.attributionMethod).toContain("Non-SHAP");

    const dbConn = await db.getDb();
    const shapRows = await dbConn!
      .select()
      .from(shapResults)
      .where(eq(shapResults.projectId, pid));
    expect(shapRows.length).toBeGreaterThan(0);
    expect(shapRows.every((r) => r.attributionType === "heuristic")).toBe(true);
    expect(shapRows.every((r) => r.modelName === "sequence_quality_heuristic_rules")).toBe(true);
  }, 30000);
});
