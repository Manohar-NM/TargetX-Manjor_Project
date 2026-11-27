import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { predictMultiModelScores } from "./pipeline/mlPredictor";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

describe("TargetX Phase 2.2: Scientific Generalization & LOGO Validation Suite", () => {
  // ── 1. LOGO Validation Result Integrity ──
  it("verifies Leave-One-Gene-Out (LOGO) results structure and 17 distinct gene folds", () => {
    const resultsPath = path.join(PROJECT_ROOT, "models", "logo_validation_results.json");
    expect(fs.existsSync(resultsPath)).toBe(true);

    const data = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
    expect(data.total_guides).toBe(5310);
    expect(data.unique_genes_count).toBe(17);
    expect(data.feature_dimension).toBe(128);

    const surrogateFolds = data.tasks.surrogate.folds;
    expect(surrogateFolds.length).toBe(17);

    // Confirm all 17 genes are unique and non-overlapping across folds
    const heldOutGenes = surrogateFolds.map((f: { held_out_gene: string }) => f.held_out_gene);
    const uniqueHeldOutGenes = new Set(heldOutGenes);
    expect(uniqueHeldOutGenes.size).toBe(17);

    // Sum of guides across folds must exactly equal 5,310
    const totalFoldGuides = surrogateFolds.reduce(
      (sum: number, f: { sample_count: number }) => sum + f.sample_count,
      0
    );
    expect(totalFoldGuides).toBe(5310);
  });

  // ── 2. Verified LOGO Out-Of-Fold Aggregate Metrics ──
  it("verifies LOGO out-of-fold metrics and surrogate vs experimental performance gap", () => {
    const resultsPath = path.join(PROJECT_ROOT, "models", "logo_validation_results.json");
    const data = JSON.parse(fs.readFileSync(resultsPath, "utf8"));

    const surrogateOof = data.tasks.surrogate.aggregate_oof_metrics;
    const expOof = data.tasks.experimental.aggregate_oof_metrics;

    const rfSurrogate = surrogateOof.find((m: { model: string }) => m.model === "Random Forest");
    const gbrSurrogate = surrogateOof.find((m: { model: string }) => m.model.includes("Gradient Boosting"));
    const lgbSurrogate = surrogateOof.find((m: { model: string }) => m.model === "LightGBM");
    const ensSurrogate = surrogateOof.find((m: { model: string }) => m.model === "Multi-Model Ensemble");

    // Check Task A (Surrogate) correlations
    expect(rfSurrogate.pearson_r).toBeCloseTo(0.6943, 3);
    expect(gbrSurrogate.pearson_r).toBeCloseTo(0.7507, 3);
    expect(lgbSurrogate.pearson_r).toBeCloseTo(0.7522, 3);
    expect(ensSurrogate.pearson_r).toBeCloseTo(0.7489, 3);

    // Confirm Optimized RF and Weighted Ensemble
    const optRfSurrogate = surrogateOof.find((m: { model: string }) => m.model.includes("Optimized Random Forest"));
    const weightedEnsSurrogate = surrogateOof.find((m: { model: string }) => m.model.includes("Weighted Ensemble"));
    expect(optRfSurrogate).toBeDefined();
    expect(optRfSurrogate.pearson_r).toBeCloseTo(0.7149, 3);
    expect(weightedEnsSurrogate).toBeDefined();
    expect(weightedEnsSurrogate.pearson_r).toBeCloseTo(0.7570, 3);

    // Confirm that Weighted Ensemble outperforms both individual LightGBM and equal ensemble
    expect(weightedEnsSurrogate.pearson_r).toBeGreaterThan(lgbSurrogate.pearson_r);
    expect(weightedEnsSurrogate.pearson_r).toBeGreaterThan(ensSurrogate.pearson_r);
    expect(weightedEnsSurrogate.rmse).toBeLessThan(lgbSurrogate.rmse);

    // Check Task B (Experimental Knockout) correlations
    const rfExp = expOof.find((m: { model: string }) => m.model === "Random Forest");
    const ensExp = expOof.find((m: { model: string }) => m.model === "Multi-Model Ensemble");
    const optRfExp = expOof.find((m: { model: string }) => m.model.includes("Optimized Random Forest"));
    const weightedEnsExp = expOof.find((m: { model: string }) => m.model.includes("Weighted Ensemble"));

    expect(rfExp.pearson_r).toBeCloseTo(0.4175, 3);
    expect(ensExp.pearson_r).toBeCloseTo(0.4617, 3);
    expect(optRfExp.pearson_r).toBeGreaterThan(rfExp.pearson_r);
    expect(weightedEnsExp.pearson_r).toBeGreaterThan(ensExp.pearson_r);

    // Confirm the gap between surrogate prediction and raw biological knockout
    expect(weightedEnsSurrogate.pearson_r).toBeGreaterThan(weightedEnsExp.pearson_r + 0.25);
  });

  // ── 3. Absence of Invalid Benchmark Claims in Public Interfaces ──
  it("confirms that invalidated metrics (0.6897, 0.4361, 0.8285) are removed from all public files", () => {
    const filesToCheck = [
      "client/src/pages/Home.tsx",
      "client/src/pages/About.tsx",
      "client/src/pages/Dashboard.tsx",
      "client/src/pages/Pipeline.tsx",
      "client/src/lib/generatePdfReport.ts",
      "models/model_manifest.json",
    ];

    const invalidPatterns = ["0.6897", "0.4361", "0.8285"];

    for (const relPath of filesToCheck) {
      const fullPath = path.join(PROJECT_ROOT, relPath);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, "utf8");
        for (const pattern of invalidPatterns) {
          expect(content.includes(pattern)).toBe(false);
        }
      }
    }
  });

  // ── 4. Model Manifest Integrity & Scientific Disclosures ──
  it("verifies model_manifest.json contains honest status, audit notes, and dataset provenance", () => {
    const manifestPath = path.join(PROJECT_ROOT, "models", "model_manifest.json");
    expect(fs.existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    expect(manifest.dataset_source).toContain("5,310 gRNAs analyzed");
    expect(manifest.dataset_source).toContain("5,312 designed in paper");

    // Tree models must have both within-gene and unseen-gene metrics documented
    expect(manifest.models.random_forest.architecture).toContain("n_estimators=300");
    expect(manifest.models.random_forest.within_gene_random_split.pearson_r).toBe(0.8283);
    expect(manifest.models.random_forest.unseen_gene_logo_surrogate.pearson_r).toBe(0.7149);
    expect(manifest.models.xgboost_gbr.unseen_gene_logo_surrogate.pearson_r).toBe(0.7507);
    expect(manifest.models.lightgbm.unseen_gene_logo_surrogate.pearson_r).toBe(0.7522);
    expect(manifest.models.multi_model_ensemble.unseen_gene_logo_surrogate.pearson_r).toBe(0.7570);
    expect(manifest.models.multi_model_ensemble.weights.lightgbm).toBe(0.50);
    expect(manifest.models.multi_model_ensemble.weights.gbr).toBe(0.35);
    expect(manifest.models.multi_model_ensemble.weights.random_forest).toBe(0.15);

    // Deep checkpoints must be designated as unverified research checkpoints with audit notes
    expect(manifest.models.deepspcas9_cnn.status).toBe("unverified_research_checkpoint");
    expect(manifest.models.deepspcas9_cnn.audit_note).toContain("In-sample resubstitution leakage");

    expect(manifest.models.deepcrispr_autoencoder.status).toBe("unverified_research_checkpoint");
    expect(manifest.models.deepcrispr_autoencoder.audit_note).toContain("In-sample resubstitution leakage");

    expect(manifest.models.crispr_net_dnn.status).toBe("unverified_research_checkpoint");
    expect(manifest.models.crispr_net_dnn.audit_note).toContain("In-sample resubstitution leakage");

    expect(manifest.models.ensemble_meta_model.status).toBe("unverified_synthetic_meta_regressor");
  });

  // ── 5. Missing or Invalid 30-mers Strictly Return NULL ──
  it("guarantees missing 30-mer flanking context returns null without heuristic fallback", async () => {
    const inputs = [
      { id: "cand_valid", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
      { id: "cand_missing", sequence30: "" },
      { id: "cand_short", sequence30: "ACTG" },
      { id: "cand_invalid_chars", sequence30: "AAAACTGTGAGTGZZZZZCTGCTGGGGGC" },
    ];

    const result = await predictMultiModelScores(inputs);
    expect(result.details.length).toBe(4);

    // Valid candidate should have numeric scores
    const valid = result.details.find((r) => r.id === "cand_valid");
    expect(valid).toBeDefined();
    expect(typeof valid?.randomForestScore).toBe("number");
    expect(typeof valid?.xgboostScore).toBe("number");
    expect(typeof valid?.lightgbmScore).toBe("number");
    expect(typeof valid?.ensembleScore).toBe("number");

    // Invalid or missing candidates must strictly return null for model scores
    const missing = result.details.find((r) => r.id === "cand_missing");
    expect(missing?.randomForestScore).toBeNull();
    expect(missing?.xgboostScore).toBeNull();
    expect(missing?.lightgbmScore).toBeNull();
    expect(missing?.ensembleScore).toBeNull();

    const short = result.details.find((r) => r.id === "cand_short");
    expect(short?.randomForestScore).toBeNull();
    expect(short?.xgboostScore).toBeNull();
    expect(short?.lightgbmScore).toBeNull();
    expect(short?.ensembleScore).toBeNull();

    const invalid = result.details.find((r) => r.id === "cand_invalid_chars");
    expect(invalid?.randomForestScore).toBeNull();
    expect(invalid?.xgboostScore).toBeNull();
    expect(invalid?.lightgbmScore).toBeNull();
    expect(invalid?.ensembleScore).toBeNull();
  });

  // ── 6. Mathematical Verification of 50/35/15 Weighted Ensemble ──
  it("verifies the weighted ensemble formula (50% LGB + 35% GBR + 15% RF)", async () => {
    const inputs = [
      { id: "cand_math", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
    ];

    const result = await predictMultiModelScores(inputs);
    const valid = result.details.find((r) => r.id === "cand_math");
    expect(valid).toBeDefined();

    const rf = valid!.randomForestScore!;
    const gbr = valid!.xgboostScore!;
    const lgb = valid!.lightgbmScore!;
    const ens = valid!.ensembleScore!;

    const expected = Math.round((0.50 * lgb + 0.35 * gbr + 0.15 * rf) * 1e6) / 1e6;
    expect(Math.abs(ens - expected)).toBeLessThan(1e-5);
  });
});
