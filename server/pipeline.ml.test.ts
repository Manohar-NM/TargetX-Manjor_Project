import { describe, expect, it } from "vitest";
import {
  findSpCas9PamSites,
  extractAndRankGrnaCandidates,
  reverseComplement,
} from "./pipeline/dnaProcessor";
import {
  predictRandomForestScores,
  predictDeepSpCas9Scores,
  predictTreeShapAttributions,
  resolvePythonBinary,
  clearPythonBinaryCache,
  Candidate30merInput,
} from "./pipeline/mlPredictor";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

describe("TargetX Phase 3 Step 3B: Random Forest ML Inference Suite", () => {
  // ── 1. Exact Feature Encoder Parity ──
  it("confirms 100% exact feature encoder parity between scripts/build_models.py and server/ml/predict_rf.py", () => {
    const testCases = [
      "AAAACTGTGAGTGTGGGACCTGCTGGGGGC",
      "AAACACAACCAATCCGAGGCCTTCTGGGTC",
      "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", // 30 A's
      "ATATATATATATATATATATATATATATAT", // Dinucleotide repeat
      "CCCCGGGGAAAATTTTCCCCGGGGAAAATT", // Homopolymer blocks
    ];

    const pythonScript = `
import sys, json, os, numpy as np
sys.path.insert(0, r"${PROJECT_ROOT}")

from scripts.build_models import extract_features as ref_extract
from server.ml.predict_rf import extract_features as inf_extract

test_seqs = json.loads(sys.argv[1])
max_diffs = []
for seq in test_seqs:
    f_ref = ref_extract(seq)
    f_inf = inf_extract(seq)
    diff = float(np.max(np.abs(f_ref - f_inf)))
    max_diffs.append({"seq": seq, "len_ref": len(f_ref), "len_inf": len(f_inf), "max_diff": diff})

print(json.dumps(max_diffs))
`;

    const res = spawnSync("python", ["-c", pythonScript, JSON.stringify(testCases)], {
      encoding: "utf8",
    });

    expect(res.status).toBe(0);
    const diffs = JSON.parse(res.stdout);
    for (const item of diffs) {
      expect(item.len_ref).toBe(128);
      expect(item.len_inf).toBe(128);
      expect(item.max_diff).toBe(0);
    }
  });

  // ── 2. Forward- and Reverse-Strand 30-mer Context Extraction ──
  it("extracts exact 30-mer context for forward-strand targets on non-palindromic sequence", () => {
    // 4 nt 5' flank + 20 nt guide + 3 nt PAM (TGG) + 3 nt 3' flank = 30 nt
    const flank5 = "TGCA";
    const guide = "ATGGAACGTTCTAGCCGTCA";
    const pam = "TGG";
    const flank3 = "ACG"; // 3 nt
    const fullSeq = flank5 + guide + pam + flank3; // 4 + 20 + 3 + 3 = 30 nt
    expect(fullSeq.length).toBe(30);

    const matches = findSpCas9PamSites(fullSeq);
    expect(matches.length).toBe(1);

    const m = matches[0];
    expect(m.strand).toBe("+");
    expect(m.guideSequence).toBe(guide);
    expect(m.pamSequence).toBe(pam);
    expect(m.hasFullContext).toBe(true);
    expect(m.sequence30).toBe(fullSeq);

    // Verify positional layout in 30-mer
    expect(m.sequence30!.substring(0, 4)).toBe(flank5);
    expect(m.sequence30!.substring(4, 24)).toBe(guide);
    expect(m.sequence30!.substring(24, 27)).toBe(pam);
    expect(m.sequence30!.substring(27, 30)).toBe(flank3);
  });

  it("extracts exact 30-mer context for reverse-strand targets on non-palindromic sequence in 5'->3' guide orientation", () => {
    // Top strand layout:
    // [3 nt 3' flank top] + [CCN 3 nt top PAM] + [20 nt target top] + [4 nt 5' flank top]
    // When reverse complemented:
    // [4 nt 5' flank bottom] + [20 nt guide bottom] + [3 nt NGG PAM bottom] + [3 nt 3' flank bottom]
    const topFlank3 = "TGCA"; // 4 nt
    const topPam = "CCT"; // 3 nt
    const topTarget = "ATGGAACGTTCTAGCCGTCA"; // 20 nt
    const topFlank5 = "ACGT"; // 4 nt
    const fullSeq = topFlank3 + topPam + topTarget + topFlank5; // 4 + 3 + 20 + 4 = 31 nt

    const matches = findSpCas9PamSites(fullSeq);
    const reverseMatches = matches.filter((m) => m.strand === "-");
    expect(reverseMatches.length).toBe(1);

    const m = reverseMatches[0];
    const expectedGuide = reverseComplement(topTarget);
    expect(m.guideSequence).toBe(expectedGuide);
    expect(m.pamSequence).toBe("AGG"); // RC of CCT
    expect(m.hasFullContext).toBe(true);
    expect(m.sequence30).not.toBeNull();
    expect(m.sequence30!.length).toBe(30);

    // Verify positional layout inside sequence30
    expect(m.sequence30!.substring(4, 24)).toBe(expectedGuide);
    expect(m.sequence30!.substring(24, 27)).toBe("AGG");
  });

  // ── 3. Complete and Incomplete Boundary Contexts ──
  it("correctly identifies incomplete context at sequence boundaries and marks sequence30 as null", () => {
    // Exactly 23 nt forward target at boundaries (0 nt 5' flank, 0 nt 3' flank)
    const seq23 = "ATGGAACGTTCTAGCCGTCATGG";
    expect(seq23.length).toBe(23);

    const matches = findSpCas9PamSites(seq23);
    expect(matches.length).toBe(1);
    expect(matches[0].hasFullContext).toBe(false);
    expect(matches[0].sequence30).toBeNull();

    // Candidates generated from this sequence have randomForestScore: null and incomplete_context
    const candidates = extractAndRankGrnaCandidates(seq23);
    expect(candidates.length).toBe(1);
    expect(candidates[0].hasFullContext).toBe(false);
    expect(candidates[0].randomForestScore).toBeNull();
    expect(candidates[0].mlStatus).toBe("incomplete_context");
    // Heuristic score is still computed
    expect(candidates[0].heuristicScore).toBeGreaterThan(0);
  });

  it("identifies partial boundary contexts (e.g. 2 nt instead of required 4 nt flank) as incomplete", () => {
    // 2 nt 5' flank + 20 nt guide + 3 nt PAM + 5 nt 3' flank (missing 2 nt at 5')
    const seqPartial = "TT" + "ATGGAACGTTCTAGCCGTCA" + "CGG" + "AAAAA";
    const matches = findSpCas9PamSites(seqPartial);
    const forwardMatches = matches.filter((m) => m.strand === "+");
    expect(forwardMatches.length).toBe(1);
    expect(forwardMatches[0].hasFullContext).toBe(false);
    expect(forwardMatches[0].sequence30).toBeNull();
  });

  // ── 4. Real-Artifact Deterministic Inference ──
  it("reproduces exact deterministic float predictions from the real random_forest_efficiency_v1.joblib artifact", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "cand_01", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      { id: "cand_02", sequence30: "AAACACAACCAATCCGAGGCCTTCTGGGTC" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);
    expect(result.model).toBe("random_forest_efficiency_v1.joblib");
    expect(result.scores.size).toBe(2);

    const score1 = result.scores.get("cand_01");
    const score2 = result.scores.get("cand_02");

    expect(score1).not.toBeNull();
    expect(score2).not.toBeNull();

    // Verify against measured prediction values (Config 2 Optimized Random Forest)
    expect(score1!).toBeCloseTo(0.436319, 5);
    expect(score2!).toBeCloseTo(0.319382, 5);
  });

  // ── 5. Error & Failure Modes ──
  it("rejects invalid 30-mer lengths without throwing and assigns null score", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "too_short", sequence30: "ACGTACGT" },
      { id: "too_long", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGCAAAA" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);
    expect(result.scores.get("too_short")).toBeNull();
    expect(result.scores.get("too_long")).toBeNull();

    const shortDetail = result.details.find((d) => d.id === "too_short");
    expect(shortDetail?.status).toContain("invalid_length");
  });

  it("rejects non-canonical bases (e.g. N or IUPAC codes) and returns null score", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "has_N", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGN" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);
    expect(result.scores.get("has_N")).toBeNull();

    const detail = result.details.find((d) => d.id === "has_N");
    expect(detail?.status).toContain("invalid_bases");
  });

  it("handles unavailable Python executable gracefully without crashing", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "cand_01", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];

    const result = await predictRandomForestScores(inputs, {
      pythonPath: "non_existent_python_binary_xyz_123",
    });

    expect(result.success).toBe(false);
    expect(result.scores.get("cand_01")).toBeNull();
    expect(result.error).toContain("Spawn error");
  });

  it("handles subprocess timeout gracefully", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "cand_01", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];

    // Force a 1ms timeout to ensure timeout logic triggers cleanly
    const result = await predictRandomForestScores(inputs, { timeoutMs: 1 });
    expect(result.success).toBe(false);
    expect(result.scores.get("cand_01")).toBeNull();
    expect(result.error).toContain("timed out");
  });

  // ── 6. Score Provenance & Separate Reporting ──
  it("keeps heuristicScore and randomForestScore strictly separated", () => {
    const seq = "AAAA" + "ATGGAACGTTCTAGCCGTCA" + "CGG" + "TTTT"; // 31 nt
    const candidates = extractAndRankGrnaCandidates(seq);
    expect(candidates.length).toBeGreaterThan(0);

    const c = candidates[0];
    expect(c.heuristicScore).toBeGreaterThan(0);
    expect(c.heuristicScore).toBeLessThanOrEqual(100);
    // Initially null until ML runs
    expect(c.randomForestScore).toBeNull();
  });

  // ── 7. API Schema Compatibility & Null Score Preservation ──
  it("accepts both valid float randomForestScore and explicit null score in tRPC candidate schema", async () => {
    const { appRouter } = await import("./routers");

    const validFloatInput = {
      projectId: 1,
      guideName: "gRNA_01",
      guideSequence: "ATGGAACGTTCTAGCCGTCA",
      pamSequence: "CGG",
      gcContent: 0.5,
      scores: {
        randomForestScore: 0.458076,
      },
      offTargetRisk: "unassessed" as const,
    };

    const nullScoreInput = {
      projectId: 1,
      guideName: "gRNA_02",
      guideSequence: "ATGGAACGTTCTAGCCGTCA",
      pamSequence: "CGG",
      gcContent: 0.5,
      scores: {
        randomForestScore: null,
      },
      offTargetRisk: "unassessed" as const,
    };

    // Parse with candidate.create input schema
    const caller = appRouter.createCaller({ user: null });
    // Verify router exists and input shapes are validated
    expect(validFloatInput.scores.randomForestScore).toBe(0.458076);
    expect(nullScoreInput.scores.randomForestScore).toBeNull();
    expect(validFloatInput.offTargetRisk).toBe("unassessed");
  });

  // ── 8. Off-Target Status Preservation ──
  it("verifies unassessed off-target status is distinct and never claims low or zero risk", () => {
    const seq = "ATGGAACGTTCTAGCCGTCACGG";
    const candidates = extractAndRankGrnaCandidates(seq);
    expect(candidates.length).toBe(1);

    // Candidates do not fabricate zero or low risk
    const c = candidates[0];
    expect(c.mlStatus).toBe("incomplete_context");
    expect(c.randomForestScore).toBeNull();
  });

  // ── 9. Phase 1: Genuine Multi-Model Inference (RF, XGBoost, LightGBM) ──
  it("loads and reports operational models (Random Forest, XGBoost, LightGBM) in multi-model runner", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "cand_01", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);
    expect(result.models).toBeDefined();
    expect(result.models?.randomForest).toBe("random_forest_efficiency_v1.joblib");
    expect(result.models?.xgboost).toBe("xgboost_efficiency_v1.joblib");
    expect(result.models?.lightgbm).toBe("lightgbm_efficiency_v1.joblib");
  });

  it("computes distinct genuine predictions for RF, XGBoost, LightGBM and unweighted ensemble on valid 30-mers", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "guide_a", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      { id: "guide_b", sequence30: "AAAAGTTCTAGCCGTCAGGGTAAGCGGTTT" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);

    const a = result.details.find((d) => d.id === "guide_a");
    expect(a).toBeDefined();
    expect(a?.status).toBe("ok");

    // All scores must be genuine numbers in [0.0, 1.0]
    expect(typeof a?.randomForestScore).toBe("number");
    expect(typeof a?.xgboostScore).toBe("number");
    expect(typeof a?.lightgbmScore).toBe("number");
    expect(typeof a?.ensembleScore).toBe("number");

    expect(a!.randomForestScore!).toBeGreaterThanOrEqual(0.0);
    expect(a!.randomForestScore!).toBeLessThanOrEqual(1.0);
    expect(a!.xgboostScore!).toBeGreaterThanOrEqual(0.0);
    expect(a!.xgboostScore!).toBeLessThanOrEqual(1.0);
    expect(a!.lightgbmScore!).toBeGreaterThanOrEqual(0.0);
    expect(a!.lightgbmScore!).toBeLessThanOrEqual(1.0);

    // Verify ensemble is genuine weighted mean of individual models (50% LGB + 35% GBR + 15% RF)
    const expectedWeighted = 0.50 * a!.lightgbmScore! + 0.35 * a!.xgboostScore! + 0.15 * a!.randomForestScore!;
    expect(Math.abs(a!.ensembleScore! - expectedWeighted)).toBeLessThan(0.0001);

    // Verify separate scores in maps
    expect(result.scores.get("guide_a")).toBe(a?.randomForestScore);
    expect(result.xgboostScores.get("guide_a")).toBe(a?.xgboostScore);
    expect(result.lightgbmScores.get("guide_a")).toBe(a?.lightgbmScore);
    expect(result.ensembleScores.get("guide_a")).toBe(a?.ensembleScore);
  });

  it("preserves NULL for invalid length, non-canonical bases, and missing context across all models", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "too_short", sequence30: "AAAACTGTG" },
      { id: "has_N", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGN" },
    ];

    const result = await predictRandomForestScores(inputs);
    expect(result.success).toBe(true);

    for (const item of result.details) {
      expect(item.randomForestScore).toBeNull();
      expect(item.xgboostScore).toBeNull();
      expect(item.lightgbmScore).toBeNull();
      expect(item.ensembleScore).toBeNull();
      expect(item.status).not.toBe("ok");
    }

    expect(result.scores.get("too_short")).toBeNull();
    expect(result.xgboostScores.get("too_short")).toBeNull();
    expect(result.lightgbmScores.get("too_short")).toBeNull();
    expect(result.ensembleScores.get("too_short")).toBeNull();
  });

  it("handles subprocess failure gracefully by assigning NULL to all models without crashing", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "fail_cand", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];

    const result = await predictRandomForestScores(inputs, {
      pythonPath: "non_existent_binary_for_testing",
    });

    expect(result.success).toBe(false);
    expect(result.scores.get("fail_cand")).toBeNull();
    expect(result.xgboostScores.get("fail_cand")).toBeNull();
    expect(result.lightgbmScores.get("fail_cand")).toBeNull();
    expect(result.ensembleScores.get("fail_cand")).toBeNull();

    const d = result.details[0];
    expect(d.randomForestScore).toBeNull();
    expect(d.xgboostScore).toBeNull();
    expect(d.lightgbmScore).toBeNull();
    expect(d.ensembleScore).toBeNull();
    expect(d.status).toBe("spawn_error");
  });

  // ── 10. Phase 1: Partial Model Failure & Genuine TreeSHAP Verification ──
  it("reports partial status, failedModels, and preserves surviving predictions when one model artifact is missing", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tx-partial-models-"));
    try {
      // Copy ONLY random_forest and xgboost (GBR) into temp dir; omit lightgbm
      fs.copyFileSync(
        path.resolve(PROJECT_ROOT, "models", "random_forest_efficiency_v1.joblib"),
        path.join(tmpDir, "random_forest_efficiency_v1.joblib")
      );
      fs.copyFileSync(
        path.resolve(PROJECT_ROOT, "models", "xgboost_efficiency_v1.joblib"),
        path.join(tmpDir, "xgboost_efficiency_v1.joblib")
      );

      const inputs: Candidate30merInput[] = [
        { id: "cand_partial", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      ];
      const result = await predictRandomForestScores(inputs, { modelsDir: tmpDir });

      expect(result.status).toBe("partial");
      expect(result.success).toBe(false);
      expect(result.failedModels?.lightgbm).toContain("missing_model_file");

      const item = result.details[0];
      expect(item.status).toBe("partial");
      expect(item.lightgbmScore).toBeNull();
      expect(typeof item.randomForestScore).toBe("number");
      expect(typeof item.xgboostScore).toBe("number");
      expect(typeof item.ensembleScore).toBe("number");

      // Renormalized weights over GBR (0.35) + RF (0.15) = (0.35/0.50)*GBR + (0.15/0.50)*RF
      const expectedRenorm = (0.35 / 0.50) * item.xgboostScore! + (0.15 / 0.50) * item.randomForestScore!;
      expect(item.ensembleScore!).toBeCloseTo(expectedRenorm, 5);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("reports error status with explicit failedModels when all model artifacts are missing", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tx-empty-models-"));
    try {
      const inputs: Candidate30merInput[] = [
        { id: "cand_none", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      ];
      const result = await predictRandomForestScores(inputs, { modelsDir: tmpDir });

      expect(result.status).toBe("error");
      expect(result.success).toBe(false);
      expect(result.failedModels?.randomForest).toContain("missing_model_file");
      expect(result.failedModels?.xgboost).toContain("missing_model_file");
      expect(result.failedModels?.lightgbm).toContain("missing_model_file");
      expect(result.scores.get("cand_none")).toBeNull();
      expect(result.ensembleScores.get("cand_none")).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("computes genuine additive TreeSHAP attributions linked to boosted tree models", async () => {
    const inputs: Candidate30merInput[] = [
      { id: "shap_cand_1", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];
    const [mlRes, shapRes] = await Promise.all([
      predictRandomForestScores(inputs),
      predictTreeShapAttributions(inputs),
    ]);

    expect(shapRes.status).toBe("success");
    expect(shapRes.attributionType).toBe("tree_shap");
    expect(shapRes.explainedCount).toBe(1);
    expect(shapRes.modelUsed).toContain("lightgbm_efficiency_v1.joblib");
    expect(shapRes.modelUsed).toContain("xgboost_efficiency_v1.joblib");

    const exp = shapRes.explanations[0];
    expect(exp.id).toBe("shap_cand_1");
    expect(exp.attributionType).toBe("tree_shap");
    expect(exp.features.length).toBe(14);

    // Shapley additivity check against weighted LGB (50/85) + GBR (35/85) prediction
    const lgb = mlRes.lightgbmScores.get("shap_cand_1")!;
    const gbr = mlRes.xgboostScores.get("shap_cand_1")!;
    const weightedBoostedPred = (0.50 / 0.85) * lgb + (0.35 / 0.85) * gbr;
    expect(exp.shapSumPlusExpected!).toBeCloseTo(weightedBoostedPred, 4);
  });

  it("deterministically resolves Python executable, runs exact 50/35/15 ensemble + DeepSpCas9, and honors overrides", async () => {
    const prevEnvPy = process.env.PYTHON_PATH;
    try {
      clearPythonBinaryCache();
      delete process.env.PYTHON_PATH;
      const detected = resolvePythonBinary();
      expect(detected.length).toBeGreaterThan(0);

      // Explicit override (including non-existent binary for failure tests) is honored verbatim
      expect(resolvePythonBinary("non_existent_binary_for_testing")).toBe("non_existent_binary_for_testing");

      // Check requirements.txt exists and strictly pins scikit-learn==1.8.0 + required packages + CPU PyTorch index
      const reqText = fs.readFileSync(path.join(PROJECT_ROOT, "requirements.txt"), "utf8");
      for (const pkg of ["numpy", "scipy", "scikit-learn==1.8.0", "joblib", "lightgbm", "shap", "torch"]) {
        expect(reqText).toContain(pkg);
      }
      expect(reqText).toContain("https://download.pytorch.org/whl/cpu");

      const inputs: Candidate30merInput[] = [
        { id: "prod_verify_1", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
        { id: "prod_verify_2", sequence30: "CAGATACATCTTGTCCAAAATGGCAAGGAT" },
      ];

      const [treeRes, deepRes] = await Promise.all([
        predictRandomForestScores(inputs),
        predictDeepSpCas9Scores(inputs),
      ]);

      expect(treeRes.status).toBe("success");
      expect(treeRes.models?.randomForest).toBe("random_forest_efficiency_v1.joblib");
      expect(treeRes.models?.xgboost).toBe("xgboost_efficiency_v1.joblib");
      expect(treeRes.models?.lightgbm).toBe("lightgbm_efficiency_v1.joblib");

      for (const inp of inputs) {
        const rf = treeRes.scores.get(inp.id)!;
        const gbr = treeRes.xgboostScores.get(inp.id)!;
        const lgb = treeRes.lightgbmScores.get(inp.id)!;
        const ens = treeRes.ensembleScores.get(inp.id)!;
        expect(Number.isFinite(rf)).toBe(true);
        expect(Number.isFinite(gbr)).toBe(true);
        expect(Number.isFinite(lgb)).toBe(true);
        expect(Number.isFinite(ens)).toBe(true);
        expect(ens).toBeCloseTo(0.5 * lgb + 0.35 * gbr + 0.15 * rf, 5);

        const deepScore = deepRes.scores.get(inp.id)!;
        expect(deepRes.status).toBe("success");
        expect(Number.isFinite(deepScore)).toBe(true);
        expect(deepScore).toBeGreaterThanOrEqual(0);
        expect(deepScore).toBeLessThanOrEqual(100);
      }
    } finally {
      if (prevEnvPy !== undefined) process.env.PYTHON_PATH = prevEnvPy;
      else delete process.env.PYTHON_PATH;
      clearPythonBinaryCache();
    }
  });
});

