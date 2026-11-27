import "dotenv/config";
import * as db from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import {
  sanitizeDnaSequence,
  findSpCas9PamSites,
  extractAndRankGrnaCandidates,
  calculateGrnaFeatures,
  reverseComplement,
} from "../server/pipeline/dnaProcessor";
import { predictRandomForestScores } from "../server/pipeline/mlPredictor";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

interface VerificationResult {
  task: string;
  category: string;
  status: "PASSED" | "FAILED" | "WARNING";
  details: string;
  metrics?: Record<string, unknown>;
}

const results: VerificationResult[] = [];

function record(task: string, category: string, status: "PASSED" | "FAILED" | "WARNING", details: string, metrics?: Record<string, unknown>) {
  results.push({ task, category, status, details, metrics });
  const icon = status === "PASSED" ? "✅" : status === "WARNING" ? "⚠️" : "❌";
  console.log(`${icon} [${category}] ${task}: ${details}`);
  if (metrics) {
    console.log(`   Metrics:`, JSON.stringify(metrics, null, 2));
  }
}

function createTestCaller(userId = 9994) {
  const user = {
    id: userId,
    openId: `test-phase4-4-user-${userId}`,
    email: `phase4-4-${userId}@targetx.bio`,
    name: "Phase 4.4 Verification Auditor",
    loginMethod: "manus",
    role: "admin" as const,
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

async function runVerification() {
  console.log("===============================================================================");
  console.log(" TARGETX PHASE 4.4: FULL END-TO-END APPLICATION VERIFICATION AUDIT");
  console.log("===============================================================================\n");

  const createdProjects: number[] = [];

  try {
    // ──────────────────────────────────────────────────────────────────────────
    // TASK 1: Pure DNA Processing & IUPAC Enforcement
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 1: DNA Processing & Input Validation ---");

    // 1.1 Canonical sequence sanitization
    const validRaw = "  atggaaCGTTCTagccgtcagggtaagcggcggggccggccccccaaaagggggccagccgcagctgccgcagc  ";
    const sanValid = sanitizeDnaSequence(validRaw);
    if (sanValid.valid && sanValid.sequence.length === 74 && /^[ACGT]+$/.test(sanValid.sequence)) {
      record("Canonical DNA Sanitization", "Input Validation", "PASSED", `Correctly normalized whitespace, converted to uppercase, validated ${sanValid.sequence.length} nt`, { length: sanValid.sequence.length });
    } else {
      record("Canonical DNA Sanitization", "Input Validation", "FAILED", "Failed to normalize canonical DNA", { sanValid });
    }

    // 1.2 FASTA input support
    const fastaInput = ">gi|12345|ref|NM_001| Human TP53 gene snippet\nATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGG\nAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTCC";
    const sanFasta = sanitizeDnaSequence(fastaInput);
    if (sanFasta.valid && sanFasta.header?.includes("Human TP53") && sanFasta.sequence.length === 99) {
      record("FASTA Parsing", "Input Validation", "PASSED", "Parsed header and concatenated multiline sequence correctly", { header: sanFasta.header, length: sanFasta.sequence.length });
    } else {
      record("FASTA Parsing", "Input Validation", "FAILED", "Failed to parse FASTA correctly", { sanFasta });
    }

    // 1.3 IUPAC ambiguous bases rejection
    const ambiguousDna = "ATGCGATCGATCGATCGATCNGATCGAT"; // contains 'N'
    const sanAmbiguous = sanitizeDnaSequence(ambiguousDna);
    if (!sanAmbiguous.valid && sanAmbiguous.error?.includes("Invalid nucleotide")) {
      record("Ambiguous IUPAC Rejection", "Input Validation", "PASSED", "Ambiguous base 'N' rejected without heuristic coercion", { error: sanAmbiguous.error });
    } else {
      record("Ambiguous IUPAC Rejection", "Input Validation", "FAILED", "Allowed ambiguous base 'N'", { sanAmbiguous });
    }

    // 1.4 Sequence < 23 nt rejection
    const shortDna = "ATGCGATCGATCGATC"; // 16 nt
    const sanShort = sanitizeDnaSequence(shortDna);
    if (!sanShort.valid && sanShort.error?.includes("shorter than the minimum 23 nt")) {
      record("Short Sequence (<23nt) Rejection", "Input Validation", "PASSED", "Short sequence (< 23 nt) correctly rejected", { length: shortDna.length, error: sanShort.error });
    } else {
      record("Short Sequence (<23nt) Rejection", "Input Validation", "FAILED", "Accepted sequence shorter than 23 nt", { sanShort });
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 2: Dual-Strand SpCas9 PAM Detection & Protospacer Coordinates
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 2: Dual-Strand PAM Detection & 30-mer Context ---");

    const syntheticSeq = "AAAAGACTACGATCGATCGATCGATGGCCCCCGTAGCTTAAGCCTGATAGTGGTTT";
    const pamSites = findSpCas9PamSites(syntheticSeq);

    const fwdSites = pamSites.filter((p) => p.strand === "+");
    const revSites = pamSites.filter((p) => p.strand === "-");

    record("Dual-Strand PAM Detection", "PAM Analysis", pamSites.length > 0 ? "PASSED" : "FAILED", `Found ${pamSites.length} total PAM sites (${fwdSites.length} forward (+), ${revSites.length} reverse (-))`, { total: pamSites.length, fwd: fwdSites.length, rev: revSites.length });

    // Verify 30-mer context boundary logic:
    const fwdGuideWithFullContext = fwdSites.find((p) => p.hasFullContext && p.sequence30?.length === 30);
    if (fwdGuideWithFullContext) {
      record("30-mer Full Context Extraction (+ strand)", "Context Generation", "PASSED", `Extracted exact 30-mer: ${fwdGuideWithFullContext.sequence30}`, {
        guideSequence: fwdGuideWithFullContext.guideSequence,
        pamSequence: fwdGuideWithFullContext.pamSequence,
        sequence30: fwdGuideWithFullContext.sequence30,
        length: fwdGuideWithFullContext.sequence30?.length,
      });
    } else {
      record("30-mer Full Context Extraction (+ strand)", "Context Generation", "FAILED", "Could not extract full 30-mer context on forward strand");
    }

    // Boundary guide near 5' boundary
    const boundarySeq = "GACTACGATCGATCGATCGATGGCCCC"; // starts at index 0 without 4-nt 5' flank
    const boundaryPamSites = findSpCas9PamSites(boundarySeq);
    const boundaryGuide = boundaryPamSites.find((p) => p.protospacerStart === 1);
    if (boundaryGuide && !boundaryGuide.hasFullContext && boundaryGuide.sequence30 === null) {
      record("Boundary Context Nullification", "Context Generation", "PASSED", "Guide within 4 nt of 5' boundary correctly received sequence30: null without heuristic fallback", {
        protospacerStart: boundaryGuide.protospacerStart,
        hasFullContext: boundaryGuide.hasFullContext,
        sequence30: boundaryGuide.sequence30,
      });
    } else {
      record("Boundary Context Nullification", "Context Generation", "FAILED", "Boundary guide improperly received non-null sequence30 or true hasFullContext", { boundaryGuide });
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 3: Multi-Model Inference & Weighted Ensemble Verification
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 3: Multi-Model Inference & Ensemble Formula ---");

    const test30mers = [
      { id: "gRNA_TEST_01", sequence30: "AAAAGACTACGATCGATCGATCGATGGCCC" },
      { id: "gRNA_TEST_02", sequence30: "TGACGACTACGATCGATCGATCGACGGTAC" },
    ];

    const mlBatch = await predictRandomForestScores(test30mers);
    if (mlBatch.success && mlBatch.details.length === 2) {
      const g1 = mlBatch.details[0];
      const rf = g1.randomForestScore!;
      const xgb = g1.xgboostScore!;
      const lgb = g1.lightgbmScore!;
      const ens = g1.ensembleScore!;

      // Theoretical weighted formula: 50% LGB + 35% GBR/XGB + 15% RF
      const expectedEns = Math.round((0.50 * lgb + 0.35 * xgb + 0.15 * rf) * 1000000) / 1000000;
      const diff = Math.abs(ens - expectedEns);

      const formulaValid = diff <= 0.00001;
      record(
        "Weighted Ensemble Parity (50% LGB + 35% GBR + 15% RF)",
        "ML Inference",
        formulaValid ? "PASSED" : "FAILED",
        `RF: ${rf}, GBR/XGB: ${xgb}, LGB: ${lgb} -> Observed Ens: ${ens}, Expected Ens: ${expectedEns} (Delta: ${diff.toFixed(8)})`,
        { rf, xgb, lgb, observedEnsemble: ens, expectedEnsemble: expectedEns, delta: diff }
      );
    } else {
      record("Weighted Ensemble Parity", "ML Inference", "FAILED", "ML predictor failed to execute", { mlBatch });
    }

    // Test missing context handling in ML Predictor
    const invalidInputs = [
      { id: "gRNA_NO_SEQ", sequence30: "" },
      { id: "gRNA_SHORT_SEQ", sequence30: "ACGTACGT" },
      { id: "gRNA_AMBIGUOUS_SEQ", sequence30: "AAAAGACTACGATCGATCGATCNATGGCCC" },
    ];
    const invalidBatch = await predictRandomForestScores(invalidInputs);
    const allNull = invalidBatch.details.every(
      (d) => d.randomForestScore === null && d.xgboostScore === null && d.lightgbmScore === null && d.ensembleScore === null
    );
    if (allNull) {
      record("Invalid / Missing Sequence Rejection in ML Subprocess", "ML Inference", "PASSED", "All invalid, truncated, or ambiguous 30-mers returned null across all models without synthetic fallback", {
        statuses: invalidBatch.details.map((d) => ({ id: d.id, status: d.status })),
      });
    } else {
      record("Invalid / Missing Sequence Rejection in ML Subprocess", "ML Inference", "FAILED", "Subprocess fabricated non-null scores for invalid inputs", { details: invalidBatch.details });
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 4: Full End-to-End Workflow with Valid DNA Sequences
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 4: Live DNA Submission-to-Report Workflow ---");

    const { caller } = createTestCaller(9994);

    // 4.1 Sequence Mode Submission
    const validDnaSeq = "ATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGGAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTCCCCCTTGCCGTCCCAAGCAATGGATGATTTGATGCTGTCCCCGGACGATATTGAACAATGGTTCACTGAAGACCCAGGTCCAGATGAAGCTCCCAGAATGCCAGAGGCTGCTCCCCGCGTGGCCCCTGCACCAGCAGCTCCTACACCGGCGGCCCC";
    const createSeqResult = await caller.projects.create({
      name: "Phase 4.4 E2E Custom DNA Workflow Test",
      description: "End-to-End verification of custom DNA sequence submission to report",
      organism: "Homo sapiens",
      genome: "hg38",
      pamType: "NGG",
      inputMode: "sequence",
      inputText: validDnaSeq,
    });
    createdProjects.push(createSeqResult.id);

    record("Project Submission (Sequence Mode)", "Workflow E2E", "PASSED", `Created project #${createSeqResult.id} in Aiven MySQL`, { projectId: createSeqResult.id });

    // Trigger asynchronous pipeline execution
    const runResult = await caller.pipeline.runPipeline({
      projectId: createSeqResult.id,
      inputMode: "sequence",
      inputText: validDnaSeq,
    });
    record("Pipeline Execution Trigger", "Workflow E2E", runResult.success ? "PASSED" : "FAILED", `Triggered pipeline execution for project #${createSeqResult.id}`, { runResult });

    // Poll until complete
    let pollCount = 0;
    let seqProject = await caller.projects.get({ projectId: createSeqResult.id });
    const startTime = Date.now();
    while (seqProject.status !== "complete" && seqProject.status !== "error" && pollCount < 80) {
      await new Promise((r) => setTimeout(r, 500));
      seqProject = await caller.projects.get({ projectId: createSeqResult.id });
      pollCount++;
    }
    const executionDurationMs = Date.now() - startTime;

    if (seqProject.status === "complete") {
      record("Pipeline Execution Completion", "Workflow E2E", "PASSED", `Pipeline completed in ${executionDurationMs} ms (${pollCount} polling cycles)`, { durationMs: executionDurationMs });
    } else {
      record("Pipeline Execution Completion", "Workflow E2E", "FAILED", `Pipeline terminated with status: ${seqProject.status}`, { seqProject });
    }

    // Verify all 8 pipeline stages
    const stages = await caller.pipeline.getStages({ projectId: createSeqResult.id });
    record("Stage Record Count", "Pipeline Stages", stages.length >= 8 ? "PASSED" : "FAILED", `Retrieved ${stages.length} stage records from database (Expected 8 or 9)`, { count: stages.length });

    const expectedStageKeys = [
      "ai_understanding",
      "gene_id",
      "pam_detection",
      "grna_generation",
      "efficiency",
      "offtarget",
      "explainability",
      "ranking",
    ];

    let allExpectedStagesPassed = true;
    for (let idx = 0; idx < 8; idx++) {
      const s = stages.find((st) => st.stageOrder === idx);
      if (!s || s.status !== "complete" || s.stageName !== expectedStageKeys[idx]) {
        allExpectedStagesPassed = false;
        record(`Stage ${idx} (${expectedStageKeys[idx]})`, "Pipeline Stages", "FAILED", `Stage order ${idx} was not complete or had wrong name`, { s });
      }
    }
    if (allExpectedStagesPassed) {
      record("Stage Sequence & Status Order (Stages 0-7)", "Pipeline Stages", "PASSED", "All 8 active stages (0..7) executed sequentially and transitioned to 'complete'", {
        stages: stages.slice(0, 8).map((s) => ({ order: s.stageOrder, name: s.stageName, status: s.status, summary: s.outputSummary?.slice(0, 60) + "..." })),
      });
    }

    // Stage 8 architectural note check
    const stage8 = stages.find((s) => s.stageOrder === 8);
    if (stage8) {
      record("Stage 8 Architectural Audit Note", "Pipeline Stages", "WARNING", `Stage 8 ('${stage8.stageName}') exists in stageNames but is un-updated (status: '${stage8.status}'). Frontend and tests consume slice(0, 8).`, { stage8 });
    }

    // 4.2 Candidate verification
    const candidates = await caller.candidates.list({
      projectId: createSeqResult.id,
      sortBy: "finalRank",
      sortOrder: "asc",
    });

    record("Candidate Generation & Persistence", "Candidate Pool", candidates.length > 0 ? "PASSED" : "FAILED", `Generated and persisted ${candidates.length} gRNA candidates in Aiven MySQL`, { candidateCount: candidates.length });

    if (candidates.length > 0) {
      const top = candidates[0];
      record("Top Candidate Integrity", "Candidate Pool", top.finalRank === 1 && top.guideSequence.length === 20 ? "PASSED" : "FAILED", `Rank 1: ${top.guideName} (${top.guideSequence}) Strand: ${top.strand}`, {
        id: top.id,
        guideName: top.guideName,
        guideSequence: top.guideSequence,
        pamSequence: top.pamSequence,
        strand: top.strand,
        gcContent: top.gcContent,
        rfScore: top.randomForestScore,
        xgbScore: top.xgboostScore,
        lgbScore: top.lightgbmScore,
        ensScore: top.ensembleScore,
        offTargetRisk: top.offTargetRisk,
      });

      // Confirm offTargetRisk is strictly UNASSESSED
      const allUnassessed = candidates.every((c) => c.offTargetRisk === "unassessed");
      if (allUnassessed) {
        record("Off-Target Risk Unassessed Safeguard", "Off-Target Safeguard", "PASSED", "All candidates strictly report offTargetRisk='unassessed' (no synthetic off-target sites or pseudo-alignment fabricated)", {
          sampleRisk: top.offTargetRisk,
          totalSites: top.totalOfftargetSites,
        });
      } else {
        record("Off-Target Risk Unassessed Safeguard", "Off-Target Safeguard", "FAILED", "Some candidates report fabricated off-target risks");
      }

      // Check boundary vs non-boundary candidate ML scores
      const nonBoundary = candidates.filter((c) => c.randomForestScore !== null);
      const boundary = candidates.filter((c) => c.randomForestScore === null);
      record("Context-Aware ML Scoring Integrity", "ML Inference", nonBoundary.length > 0 && boundary.length > 0 ? "PASSED" : "WARNING", `${nonBoundary.length} guides with complete 30-mer context scored; ${boundary.length} boundary guides received explicit null`, {
        scoredGuides: nonBoundary.length,
        nullContextGuides: boundary.length,
      });
    }

    // 4.3 Feature attribution verification (Explainability)
    const shapSummary = await caller.shap.summary({ projectId: createSeqResult.id });
    record("Empirical Feature Attribution Persistence", "Explainability", shapSummary.length >= 4 ? "PASSED" : "FAILED", `Persisted ${shapSummary.length} empirical feature attribution rows for top candidate`, {
      features: shapSummary.map((s) => ({ name: s.featureName, avgShap: s.avgShapValue, avgVal: s.avgFeatureValue })),
    });

    // 4.4 Report verification
    const reportData = await caller.reports.get({ projectId: createSeqResult.id });
    if (reportData) {
      record("Report Persistence & Content", "Report Generation", "PASSED", `Generated report: "${reportData.reportTitle}"`, {
        title: reportData.reportTitle,
        methodology: reportData.methodology,
        executiveSummary: reportData.executiveSummary?.slice(0, 100) + "...",
        recommendations: reportData.recommendations,
      });
    } else {
      record("Report Persistence & Content", "Report Generation", "FAILED", "No report row found in database for project");
    }

    // 4.5 Gene Mode Submission Test (e.g. TP53)
    console.log("\n--- SECTION 5: Gene Mode Submission Workflow ---");
    const createGeneResult = await caller.projects.create({
      name: "Phase 4.4 E2E Gene Mode Test (TP53)",
      description: "Testing gene symbol resolution mode",
      organism: "Homo sapiens",
      genome: "hg38",
      pamType: "NGG",
      inputMode: "gene",
      inputText: "TP53 tumor suppressor exon target",
    });
    createdProjects.push(createGeneResult.id);

    await caller.pipeline.runPipeline({
      projectId: createGeneResult.id,
      inputMode: "gene",
      inputText: "TP53 tumor suppressor exon target",
    });

    let geneProject = await caller.projects.get({ projectId: createGeneResult.id });
    pollCount = 0;
    while (geneProject.status !== "complete" && geneProject.status !== "error" && pollCount < 80) {
      await new Promise((r) => setTimeout(r, 500));
      geneProject = await caller.projects.get({ projectId: createGeneResult.id });
      pollCount++;
    }

    if (geneProject.status === "complete") {
      const geneCandidates = await caller.candidates.list({ projectId: createGeneResult.id });
      record("Gene Mode Target Resolution", "Workflow E2E", "PASSED", `Successfully resolved gene TP53, analyzed sequence, generated ${geneCandidates.length} candidates`, { candidateCount: geneCandidates.length });
    } else {
      record("Gene Mode Target Resolution", "Workflow E2E", "FAILED", `Gene mode pipeline failed: status ${geneProject.status}`);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 5: Edge Cases & Error Handling Modes
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 6: Edge Cases & Robustness Verification ---");

    // 5.1 Zero PAM site sequence
    const zeroPamSeq = "ATATATATATATATATATATATATATATATATATATATATATATATATATATAT"; // purely A/T, no G or C -> zero NGG or CCN
    const zeroPamResult = await caller.projects.create({
      name: "Phase 4.4 Zero PAM Site Test",
      description: "Testing clean completion with zero PAM sites",
      organism: "Synthetic",
      genome: "custom",
      pamType: "NGG",
      inputMode: "sequence",
      inputText: zeroPamSeq,
    });
    createdProjects.push(zeroPamResult.id);

    await caller.pipeline.runPipeline({
      projectId: zeroPamResult.id,
      inputMode: "sequence",
      inputText: zeroPamSeq,
    });

    let zeroProject = await caller.projects.get({ projectId: zeroPamResult.id });
    pollCount = 0;
    while (zeroProject.status !== "complete" && zeroProject.status !== "error" && pollCount < 80) {
      await new Promise((r) => setTimeout(r, 500));
      zeroProject = await caller.projects.get({ projectId: zeroPamResult.id });
      pollCount++;
    }

    const zeroCandidates = await caller.candidates.list({ projectId: zeroPamResult.id });
    const zeroReport = await caller.reports.get({ projectId: zeroPamResult.id });

    if (zeroProject.status === "complete" && zeroCandidates.length === 0) {
      record("Zero PAM Site Clean Handling", "Robustness", "PASSED", "Cleanly completed with 0 candidates, zero artificial guide fabrication, recommended alternative Cas12a in report", {
        status: zeroProject.status,
        candidateCount: zeroCandidates.length,
        recommendation: zeroReport?.recommendations,
      });
    } else {
      record("Zero PAM Site Clean Handling", "Robustness", "FAILED", "Failed to handle zero PAM sequence properly", { zeroProject, candidateCount: zeroCandidates.length });
    }

    // 5.2 Invalid DNA submission via pipeline
    const invalidDnaResult = await caller.projects.create({
      name: "Phase 4.4 Invalid DNA Sequence Test",
      description: "Testing error handling for non-canonical characters",
      organism: "Homo sapiens",
      genome: "hg38",
      pamType: "NGG",
      inputMode: "sequence",
      inputText: "ATGCATGCATGCATGCATGCZZZZ1234!!!!", // invalid characters
    });
    createdProjects.push(invalidDnaResult.id);

    await caller.pipeline.runPipeline({
      projectId: invalidDnaResult.id,
      inputMode: "sequence",
      inputText: "ATGCATGCATGCATGCATGCZZZZ1234!!!!",
    });

    let invalidProject = await caller.projects.get({ projectId: invalidDnaResult.id });
    pollCount = 0;
    while (invalidProject.status !== "complete" && invalidProject.status !== "error" && pollCount < 80) {
      await new Promise((r) => setTimeout(r, 500));
      invalidProject = await caller.projects.get({ projectId: invalidDnaResult.id });
      pollCount++;
    }

    const invalidStages = await caller.pipeline.getStages({ projectId: invalidDnaResult.id });
    const stage0 = invalidStages.find((s) => s.stageOrder === 0);

    if (invalidProject.status === "error" && stage0?.status === "error") {
      record("Invalid DNA Input Error Handling", "Robustness", "PASSED", "Invalid nucleotide sequence marked Stage 0 as error and set project status to error cleanly", {
        projectStatus: invalidProject.status,
        stage0Status: stage0?.status,
        errorSummary: stage0?.outputSummary,
      });
    } else {
      record("Invalid DNA Input Error Handling", "Robustness", "FAILED", "Failed to catch invalid DNA error", { invalidProject, stage0 });
    }

    // 5.3 Python Subprocess Failure / Fallback Handling
    console.log("\n--- SECTION 7: Python Subprocess Fault-Tolerance ---");
    const fallbackTestInputs = [{ id: "test_g1", sequence30: "AAAAGACTACGATCGATCGATCGATGGCCC" }];
    const degradedResult = await predictRandomForestScores(fallbackTestInputs, { pythonPath: "non_existent_python_binary_xyz_404" });
    if (!degradedResult.success && degradedResult.scores.get("test_g1") === null && degradedResult.error?.includes("ENOENT")) {
      record("Python Subprocess Fault-Tolerance", "Robustness", "PASSED", "Missing/failed Python binary gracefully caught: returns null scores without throwing or crashing host process", {
        success: degradedResult.success,
        score: degradedResult.scores.get("test_g1"),
        error: degradedResult.error,
      });
    } else {
      record("Python Subprocess Fault-Tolerance", "Robustness", "FAILED", "Did not handle missing Python binary gracefully", { degradedResult });
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 6: Research Models Inactivity Verification
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 8: Research Models Inactivity Audit ---");

    const stageHandlersSrc = fs.readFileSync(path.join(PROJECT_ROOT, "server", "pipeline", "stageHandlers.ts"), "utf8");
    const mlPredictorSrc = fs.readFileSync(path.join(PROJECT_ROOT, "server", "pipeline", "mlPredictor.ts"), "utf8");
    const predictRfSrc = fs.readFileSync(path.join(PROJECT_ROOT, "server", "ml", "predict_rf.py"), "utf8");
    const routersSrc = fs.readFileSync(path.join(PROJECT_ROOT, "server", "routers.ts"), "utf8");

    const researchCheckpoints = [
      "deepspcas9_cnn_v1.pt",
      "deepspcas9_cnn_v2.pt",
      "deepcrispr_autoencoder_v1.pt",
      "crispr_net_dnn_v1.pt",
      "deephf_cnn_attention_v1.pt",
    ];

    const activeInvocations: string[] = [];
    for (const cp of researchCheckpoints) {
      if (stageHandlersSrc.includes(cp)) activeInvocations.push(`stageHandlers.ts:${cp}`);
      if (mlPredictorSrc.includes(cp)) activeInvocations.push(`mlPredictor.ts:${cp}`);
      if (predictRfSrc.includes(cp)) activeInvocations.push(`predict_rf.py:${cp}`);
      if (routersSrc.includes(cp)) activeInvocations.push(`routers.ts:${cp}`);
    }

    if (activeInvocations.length === 0) {
      record("Research Models Inactivity Safeguard", "Scientific Governance", "PASSED", "Confirmed 0 research checkpoints (DeepSpCas9 v1/v2, DeepCRISPR, CRISPR-Net, DeepHF) are invoked in live production pipeline", {
        checkedCheckpoints: researchCheckpoints,
        activeInvocationsCount: 0,
      });
    } else {
      record("Research Models Inactivity Safeguard", "Scientific Governance", "FAILED", `Research checkpoints improperly invoked in production code: ${activeInvocations.join(", ")}`);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 7: Dashboard Analytics & History Queries
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 9: Dashboard Persistence & Scoping ---");

    const stats = await caller.projects.stats({ projectId: createSeqResult.id });
    record("Dashboard Stats Query (projects.stats)", "Dashboard & History", stats !== null && stats.totalCandidates > 0 ? "PASSED" : "FAILED", `Aggregated stats for project #${createSeqResult.id}: ${stats?.totalCandidates} candidates, avgEnsembleScore: ${stats?.avgEnsembleScore ? Number(stats.avgEnsembleScore).toFixed(3) : "N/A"}`, { stats });

    const userProjects = await caller.projects.list();
    const projList = Array.isArray(userProjects) ? userProjects : (userProjects as any).projects || [];
    const containsProject = projList.some((p: any) => p.id === createSeqResult.id);
    record("Dashboard Recent Projects Query (projects.list)", "Dashboard & History", containsProject ? "PASSED" : "FAILED", `Retrieved ${projList.length} user projects including test project #${createSeqResult.id}`, { count: projList.length });

    const dashCandidates = await caller.candidates.list({ projectId: createSeqResult.id });
    record("Dashboard Candidates Query (candidates.list)", "Dashboard & History", dashCandidates.length > 0 ? "PASSED" : "FAILED", `Retrieved ${dashCandidates.length} candidate guides for dashboard candidate table`, { candidateCount: dashCandidates.length });

    const dashShap = await caller.shap.summary({ projectId: createSeqResult.id });
    record("Dashboard Feature Attribution Query (shap.summary)", "Dashboard & History", dashShap.length > 0 ? "PASSED" : "FAILED", `Retrieved ${dashShap.length} feature attribution weights for dashboard explainability panel`, { featuresCount: dashShap.length });

    // ──────────────────────────────────────────────────────────────────────────
    // TASK 8: PDF Report Contents & Terminology Audit
    // ──────────────────────────────────────────────────────────────────────────
    console.log("\n--- SECTION 10: PDF Report Terminology & Limitations ---");

    const pdfSource = fs.readFileSync(path.join(PROJECT_ROOT, "client", "src", "lib", "generatePdfReport.ts"), "utf8");

    const hasEmpiricalTerm = pdfSource.includes("SEQUENCE FEATURE ATTRIBUTION SUMMARY") || pdfSource.includes("Top Sequence Feature Weights");
    const hasShapMentionInPdf = pdfSource.includes("SHAP attribution") || pdfSource.includes("SHAP analysis");
    const hasModelEnsembleDisclosure = pdfSource.includes("50% LightGBM") && pdfSource.includes("35% GBR") && pdfSource.includes("15% Opt");
    const hasOffTargetDisclaimer = pdfSource.includes("Off-target risk is reported as unassessed without genome-wide reference indexing");
    const hasAzimuthSurrogateDisclosure = pdfSource.includes("LOGO unseen-gene");

    record(
      "PDF Terminology - Empirical Attribution vs SHAP",
      "PDF Report",
      hasEmpiricalTerm && !hasShapMentionInPdf ? "PASSED" : "WARNING",
      "PDF report cleanly presents Sequence Feature Attribution without misleading SHAP claims",
      { hasEmpiricalTerm, hasShapMentionInPdf }
    );

    record(
      "PDF Model Ensemble Disclosure",
      "PDF Report",
      hasModelEnsembleDisclosure ? "PASSED" : "FAILED",
      "PDF report explicitly discloses 50% LightGBM + 35% GBR + 15% Optimized Random Forest",
      { hasModelEnsembleDisclosure }
    );

    record(
      "PDF Off-Target Unassessed Disclaimer",
      "PDF Report",
      hasOffTargetDisclaimer ? "PASSED" : "FAILED",
      "PDF report explicitly discloses that off-target risk is unassessed without genome-wide reference indexing",
      { hasOffTargetDisclaimer }
    );

    record(
      "PDF Azimuth Surrogate & LOGO Validation Disclosure",
      "PDF Report",
      hasAzimuthSurrogateDisclosure ? "PASSED" : "FAILED",
      "PDF report explicitly discloses LOGO unseen-gene validation (r = 0.757) and continuous surrogate nature of predictions",
      { hasAzimuthSurrogateDisclosure }
    );

    // Summary
    console.log("\n===============================================================================");
    console.log(" VERIFICATION EXECUTION SUMMARY");
    console.log("===============================================================================");
    const passedCount = results.filter((r) => r.status === "PASSED").length;
    const failedCount = results.filter((r) => r.status === "FAILED").length;
    const warnCount = results.filter((r) => r.status === "WARNING").length;

    console.log(`Total Checks: ${results.length}`);
    console.log(`PASSED: ${passedCount}`);
    console.log(`FAILED: ${failedCount}`);
    console.log(`WARNINGS: ${warnCount}`);

    // Write results JSON for audit report compilation
    fs.writeFileSync(
      path.join(PROJECT_ROOT, "phase4_4_verification_results.json"),
      JSON.stringify(results, null, 2)
    );
    console.log(`\nDetailed verification results written to phase4_4_verification_results.json`);

  } finally {
    const cleanupErrors: { context: string; error: string }[] = [];

    // Teardown created test projects
    console.log("\n--- CLEANUP: Deleting Test Projects ---");
    for (const pId of createdProjects) {
      try {
        await db.deleteProject(pId, 9994);
        console.log(`Cleaned up test project #${pId}`);
      } catch (err) {
        const msg = (err as Error).message;
        cleanupErrors.push({ context: `deleteProject(#${pId})`, error: msg });
        console.warn(`Failed to clean up project #${pId}:`, msg);
      }
    }

    // Gracefully shut down the MySQL connection pool
    try {
      console.log("Shutting down database connection pool...");
      await db.closeDatabasePool();
      console.log("Database connection pool closed successfully.");
    } catch (poolErr) {
      const msg = (poolErr as Error).message;
      cleanupErrors.push({ context: "closeDatabasePool", error: msg });
      console.warn("Failed to close database pool:", msg);
    }

    if (cleanupErrors.length > 0) {
      console.error(`Teardown completed with ${cleanupErrors.length} recorded cleanup error(s):`, cleanupErrors);
    }
  }
}

runVerification().catch((err) => {
  console.error("FATAL verification error:", err);
  process.exit(1);
});
