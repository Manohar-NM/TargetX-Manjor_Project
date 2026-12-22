import { describe, expect, it } from "vitest";
import {
  generateTargetXPdfReport,
  calculateGrnaHeuristicScore,
  PdfCandidateRow,
} from "../client/src/lib/generatePdfReport";
import {
  buildEfficiencyChartData,
  buildOffTargetNoticeContext,
  buildShapAttributionDisplay,
  DASHBOARD_RANKING_DESCRIPTION,
  derivePipelineProgressSummary,
  formatStageDuration,
  formatStageStatusLabel,
  formatStageTimestamp,
  getPipelineStageDisplayState,
} from "../client/src/lib/phase1DisplayHelpers";
import {
  buildBiologicalHandoffSteps,
  buildCumulativeStageSummaryCards,
  buildStageExecutionTrace,
  computeCatchUpStageTransition,
  formatProjectRunId,
  resolveRequestedProjectId,
  selectAutoFocusStageOrder,
} from "../client/src/lib/executionStudioHelpers";

describe("TargetX Phase 4.9: Research Report Integrity & Scientific Consistency", () => {
  it("computes deterministic biological heuristic score accurately without ML dependency", () => {
    // Optimal GC (50%), G at pos 20, no poly-T, no homopolymers -> 85.0
    const optimalGuide = "GTTCTAGCCGTCAGGGTAAG";
    const score1 = calculateGrnaHeuristicScore(optimalGuide);
    expect(score1).toBe(85.0);

    // Tandem repeat GGAGGAGGAGGAGGAGGAGG: GC 70% (+10), G at pos 20 (+10), no poly-T -> 70.0
    const repeatGuide = "GGAGGAGGAGGAGGAGGAGG";
    const score2 = calculateGrnaHeuristicScore(repeatGuide);
    expect(score2).toBe(70.0);

    // Guide with poly-T termination signal (TTTT) -> severe penalty (-35)
    const polyTGuide = "GTTCTAGCCGTTTTGGTAAG";
    const scorePolyT = calculateGrnaHeuristicScore(polyTGuide);
    expect(scorePolyT).toBeLessThan(score1);
  });

  it("never invents missing biological target gene information", () => {
    // When targetGene is undefined/null
    const docUnspecified = generateTargetXPdfReport({
      saveToFile: false,
      candidates: [],
    });
    // In jsPDF, doc.output() returns the raw PDF stream as string
    const pdfOutputUnspecified = docUnspecified.output();
    expect(pdfOutputUnspecified).not.toContain("OsDREB1A / TP53");
    expect(pdfOutputUnspecified).toContain("Custom Sequence");

    // When targetGene is explicitly provided
    const docExplicit = generateTargetXPdfReport({
      targetGene: "TP53",
      organism: "Homo sapiens",
      genome: "hg38",
      coordinates: "chr17:7668402..7687550",
      saveToFile: false,
    });
    const pdfOutputExplicit = docExplicit.output();
    expect(pdfOutputExplicit).toContain("TP53");
    expect(pdfOutputExplicit).toContain("chr17:7668402..7687550");
  });

  it("dynamically references real candidate IDs in wet-lab protocol, never TX-007 / TX-003", () => {
    const candidates: PdfCandidateRow[] = [
      {
        rank: 1,
        id: "gRNA_01",
        sequence: "GTTCTAGCCGTCAGGGTAAG",
        pam: "CGG",
        strand: "+",
        start: 8,
        end: 30,
        gc: 55,
        heuristicScore: 85,
        efficiency: 0.58,
      },
      {
        rank: 2,
        id: "gRNA_02",
        sequence: "ATGGAACGTTCTAGCCGTCA",
        pam: "GGG",
        strand: "+",
        start: 1,
        end: 23,
        gc: 50,
        heuristicScore: 75,
        efficiency: null,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Must NOT contain fictional TX-007 or TX-003
    expect(pdfOutput).not.toContain("TX-007");
    expect(pdfOutput).not.toContain("TX-003");

    // Must dynamically reference top candidates gRNA_01 and gRNA_02
    expect(pdfOutput).toContain("gRNA_01");
    expect(pdfOutput).toContain("gRNA_02");
  });

  it("distinguishes tandem repeat duplicate spacer sequences via distinct physical coordinates", () => {
    // Tandem (AGG)n repeat producing identical 20-nt spacers spaced by 3 bp
    const repeatCandidates: PdfCandidateRow[] = [
      {
        rank: 5,
        id: "gRNA_05",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 96,
        end: 118,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.44,
      },
      {
        rank: 6,
        id: "gRNA_06",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 99,
        end: 121,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.49,
      },
      {
        rank: 7,
        id: "gRNA_07",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 102,
        end: 124,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.50,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates: repeatCandidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Verify coordinates are rendered for each distinct locus
    expect(pdfOutput).toContain("96..118");
    expect(pdfOutput).toContain("99..121");
    expect(pdfOutput).toContain("102..124");
  });

  it("discloses ranking criteria and displays both heuristic suitability and ML continuous surrogate", () => {
    const candidates: PdfCandidateRow[] = [
      {
        rank: 3,
        id: "gRNA_03",
        sequence: "CTAGCCGTCAGGGTAAGCGG",
        pam: "CGG",
        strand: "+",
        start: 11,
        end: 33,
        gc: 65,
        heuristicScore: 70,
        efficiency: 0.57,
      },
      {
        rank: 4,
        id: "gRNA_04",
        sequence: "AGCCGTCAGGGTAAGCGGCG",
        pam: "GGG",
        strand: "+",
        start: 13,
        end: 35,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.60,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Discloses that ranking is primary by Heuristic Suitability with coordinate tie-breaking
    expect(pdfOutput).toContain("Ranking Rationale");
    expect(pdfOutput).toContain("Deterministic Sequence Quality Heuristic");

    // Both scores are present
    expect(pdfOutput).toContain("70/100");
    expect(pdfOutput).toContain("0.60");
    expect(pdfOutput).toContain("0.57");
  });

  it("labels feature attribution as Rule Set 2 linear weights and discloses non-causal interpretation", () => {
    const doc = generateTargetXPdfReport({
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Correct section title
    expect(pdfOutput).toContain("EMPIRICAL SEQUENCE FEATURE ATTRIBUTION");
    expect(pdfOutput).toContain("RULE SET 2");

    // Must not call feature weights SHAP in user-facing title
    expect(pdfOutput).not.toContain("SHAP VALUES SUMMARY");

    // Methodological disclosure
    expect(pdfOutput).toContain("Methodological Disclosure");
    expect(pdfOutput).toContain("Doench et al.");
  });

  it("includes all required scientific disclosures (surrogate metric, UNASSESSED off-target, inactive models)", () => {
    const doc = generateTargetXPdfReport({
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Azimuth surrogate metric and LOGO correlation
    expect(pdfOutput).toContain("Continuous Surrogate Metric");
    expect(pdfOutput).toContain("0.7570");
    expect(pdfOutput).toContain("0.8410");

    // Off-target status UNASSESSED
    expect(pdfOutput).toContain("UNASSESSED");

    // Inactive research models
    expect(pdfOutput).toContain("DeepSpCas9");
    expect(pdfOutput).toContain("DeepCRISPR");
  });

  it("handles zero-PAM targets without throwing errors or breaking layout", () => {
    const doc = generateTargetXPdfReport({
      candidates: [],
      targetGene: "Zero-PAM Test Region",
      goal: "Knockout attempt on non-canonical sequence",
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    expect(pdfOutput).toContain("Zero-PAM Test Region");
    expect(pdfOutput).toContain("zero synthetic candidates");
  });

  it("maps Dashboard chart series strictly without mislabeling ensembleScore as heuristic", () => {
    const chartData = buildEfficiencyChartData(
      [
        {
          guideName: "gRNA_01",
          guideSequence: "CGCGACATGATGTGCTTCGG",
          randomForestScore: 0.579,
          xgboostScore: 0.588,
          lightgbmScore: 0.559,
          ensembleScore: 0.572,
          heuristicScore: 85,
        },
      ],
      calculateGrnaHeuristicScore
    );

    expect(chartData).toHaveLength(1);
    expect(chartData[0].ensemble).toBeCloseTo(0.572, 3);
    expect(chartData[0].heuristicNormalized).toBeCloseTo(0.85, 3);
    expect((chartData[0] as any).heuristic).toBeUndefined();
    expect(DASHBOARD_RANKING_DESCRIPTION).toContain("Deterministic Sequence Quality Heuristic");
    expect(DASHBOARD_RANKING_DESCRIPTION).toContain("without altering finalRank");
  });

  it("renders accurate Dashboard off-target notice for named genes vs isolated sequences", () => {
    const geneNotice = buildOffTargetNoticeContext({
      targetGene: "OsbZIP23 (LOC_Os02g52780)",
      organism: "Oryza sativa",
      genome: "IRGSP-1.0",
      inputMode: "nlp",
    });
    expect(geneNotice.heading).toContain("OsbZIP23");
    expect(geneNotice.body).toContain("OsbZIP23");
    expect(geneNotice.body).not.toContain("isolated custom DNA sequence");

    const seqNotice = buildOffTargetNoticeContext({
      targetGene: null,
      organism: "Homo sapiens",
      genome: "GRCh38",
      inputMode: "sequence",
    });
    expect(seqNotice.body).toContain("isolated custom DNA sequence");
  });

  it("surfaces RF 15% exclusion scope in Dashboard TreeSHAP display and Pipeline partial/unverified states", () => {
    const shapModel = buildShapAttributionDisplay([
      {
        featureName: "position_20_pam_adjacent",
        avgShapValue: 0.0412,
        attributionType: "tree_shap",
        modelName: "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)",
        candidateCount: 192,
      },
    ]);
    expect(shapModel.isGenuineTreeShap).toBe(true);
    expect(shapModel.isCompleteEnsembleExplanation).toBe(false);
    expect(shapModel.title).toContain("50% LGB + 35% GBR");
    expect(shapModel.badge).toContain("RF 15% Excluded");
    expect(shapModel.scopeDisclosure).toContain("15% contribution is EXCLUDED");
    expect(shapModel.scopeDisclosure).toContain("NOT a complete-ensemble explanation");

    const partialStage = getPipelineStageDisplayState({
      status: "partial",
      error: "deepSpCas9 timeout",
      outputData: { failedModels: { deepSpCas9: "timeout" } },
    });
    expect(partialStage.isPartial).toBe(true);
    expect(partialStage.isHighlighted).toBe(true);
    expect(partialStage.failedModels).toEqual([["deepSpCas9", "timeout"]]);

    const unverifiedStage = getPipelineStageDisplayState({
      status: "complete",
      outputData: { coordinateStatus: "unverified", genomicCoordinatesVerified: false },
    });
    expect(unverifiedStage.coordinateStatus).toBe("unverified");
    expect(unverifiedStage.genomicCoordinatesVerified).toBe(false);
  });

  it("uses persisted TreeSHAP records and reports.results in PDF without printing static Rule Set 2 numbers as SHAP", () => {
    const doc = generateTargetXPdfReport({
      targetGene: "TP53 (ENSG00000141510)",
      organism: "Homo sapiens",
      genome: "GRCh38",
      genomicCoordinatesVerified: false,
      candidates: [
        {
          rank: 1,
          id: "gRNA_01",
          sequence: "GTTCTAGCCGTCAGGGTAAG",
          pam: "CGG",
          strand: "+",
          start: 10,
          end: 32,
          gc: 55,
          heuristicScore: 85,
          efficiency: 0.572,
          deepSpCas9Score: 61.5,
        },
      ],
      shapSummary: [
        {
          featureName: "gc_content_30mer",
          avgShapValue: 0.0321,
          attributionType: "tree_shap",
          candidateCount: 35,
        },
      ],
      reportResults: {
        target: { coordinateStatus: "unverified" },
        scoreDistinction: {
          azimuthWeightedEnsemble: { status: "partial", failedModels: { deepSpCas9: "timeout" } },
        },
        explainability: {
          attributionType: "tree_shap",
          explainedCandidateCount: 35,
          totalCandidateCount: 41,
        },
        topByMlEnsemble: [
          { guideName: "gRNA_08", ensembleScore: 0.701, finalRank: 8 },
        ],
      },
      saveToFile: false,
    });

    const pdfOutput = doc.output();
    expect(pdfOutput).toContain("Sequence-Relative \\(Genomic Coordinates");
    expect(pdfOutput).toContain("Unverified\\)");
    expect(pdfOutput).toContain("TREESHAP FEATURE ATTRIBUTION \\(LGB 50% + GBR 35%; RF 15% EXCLUDED\\)");
    expect(pdfOutput).toContain("gc_content_30mer");
    expect(pdfOutput).toContain("0.0321");
    expect(pdfOutput).toContain("Random Forest \\(15% ensemble weight\\) is EXCLUDED");
    expect(pdfOutput).toContain("Highest ML Ensemble candidate: gRNA_08");
    expect(pdfOutput).toContain("ML Stage Status: PARTIAL");
    // Static reference constants must NOT appear when real TreeSHAP data is persisted
    expect(pdfOutput).not.toContain("+0.142  gc_content");
    expect(pdfOutput).not.toContain("+0.087  position_1_guanine");
  });

  it("derives genuine backend pipeline progress, status labels, timestamps, and refresh state without fake timers", () => {
    const t0 = new Date("2026-11-27T10:00:00.000Z");
    const t1 = new Date("2026-11-27T10:00:02.450Z");

    expect(formatStageTimestamp(t0)).toBe("10:00:00 UTC");
    expect(formatStageTimestamp(null)).toBeNull();
    expect(formatStageDuration(t0, t1)).toBe("2.45 s");
    expect(formatStageDuration(t0, new Date(t0.getTime() + 420))).toBe("420 ms");
    expect(formatStageDuration(null, t1)).toBeNull();

    // Pending project initialization keeps 0 / 8 without fabricating progress
    const initialStages = Array.from({ length: 8 }, (_, idx) => ({
      stageOrder: idx,
      stageName: `stage_${idx}`,
      status: "pending",
      startedAt: null,
      completedAt: null,
    }));
    const initSummary = derivePipelineProgressSummary(initialStages, "running");
    expect(initSummary.overallStatus).toBe("running");
    expect(initSummary.finishedCount).toBe(0);
    expect(initSummary.stageFractionLabel).toBe("0 / 8 stages finished");

    // Mid-execution running stage exposes real backend outputSummary and exact stage count
    const midStages = [
      { stageOrder: 0, stageName: "nlp", status: "complete", outputSummary: "Parsed target TP53", startedAt: t0, completedAt: t1 },
      { stageOrder: 1, stageName: "gene_id", status: "complete", outputSummary: "Resolved locus", startedAt: t0, completedAt: t1 },
      { stageOrder: 2, stageName: "pam", status: "complete", outputSummary: "Detected 41 PAMs", startedAt: t0, completedAt: t1 },
      { stageOrder: 3, stageName: "grna", status: "complete", outputSummary: "41 candidates queued", startedAt: t0, completedAt: t1 },
      { stageOrder: 4, stageName: "efficiency", status: "running", outputSummary: "Running Python ML ensemble (RF, GBR, LGB) + DeepSpCas9 on 41 candidates...", startedAt: t1, completedAt: null },
      { stageOrder: 5, stageName: "offtarget", status: "pending", startedAt: null, completedAt: null },
      { stageOrder: 6, stageName: "explainability", status: "pending", startedAt: null, completedAt: null },
      { stageOrder: 7, stageName: "report", status: "pending", startedAt: null, completedAt: null },
    ];
    const midSummary = derivePipelineProgressSummary(midStages, "running");
    expect(midSummary.overallStatus).toBe("running");
    expect(midSummary.finishedCount).toBe(4);
    expect(midSummary.activeStageOrder).toBe(4);
    expect(midSummary.headline).toContain("Running Stage 5/8");
    expect(midSummary.currentDescription).toContain("DeepSpCas9 on 41 candidates");

    // Partial ML failure restoration from persisted DB records
    const partialStages = [
      ...midStages.slice(0, 4),
      { stageOrder: 4, stageName: "efficiency", status: "partial", outputSummary: "Scored 41 guides (partial)", error: "DeepSpCas9 inference failed" },
      { stageOrder: 5, stageName: "offtarget", status: "complete", outputData: { status: "unassessed" }, outputSummary: "Unassessed" },
      { stageOrder: 6, stageName: "explainability", status: "complete", outputSummary: "TreeSHAP saved" },
      { stageOrder: 7, stageName: "report", status: "complete", outputSummary: "Report synthesized" },
    ];
    const partialSummary = derivePipelineProgressSummary(partialStages, "complete");
    expect(partialSummary.overallStatus).toBe("partial");
    expect(partialSummary.partialCount).toBe(1);
    expect(partialSummary.finishedCount).toBe(8);
    expect(formatStageStatusLabel("complete", "offtarget", { status: "unassessed" })).toBe("Unassessed");
    expect(formatStageStatusLabel("partial", "efficiency")).toBe("Partial");

    // Failed stage error propagation
    const failedStages = [
      { stageOrder: 0, stageName: "nlp", status: "error", outputSummary: "Failed", error: "Invalid nucleotides detected in sequence" },
      ...initialStages.slice(1),
    ];
    const errorSummary = derivePipelineProgressSummary(failedStages, "error");
    expect(errorSummary.overallStatus).toBe("error");
    expect(errorSummary.lastError).toBe("Invalid nucleotides detected in sequence");
    expect(errorSummary.activeStageOrder).toBe(0);
  });

  it("drives Scientific Execution Studio auto-focus, biological data-handoff, and Input->Method->Output traces without hardcoding", () => {
    const t0 = new Date("2026-11-27T16:14:39.000Z");
    const t1 = new Date("2026-11-27T16:14:51.000Z");

    const runningStages = [
      { stageOrder: 0, stageName: "ai_understanding", status: "complete", outputData: { mode: "sequence", length: 249, pamType: "NGG" }, startedAt: t0, completedAt: t0 },
      { stageOrder: 1, stageName: "gene_id", status: "complete", outputData: { symbol: "Custom DNA", locus: "seq:1-249", sequenceLength: 249, genomicCoordinatesVerified: false }, startedAt: t0, completedAt: t0 },
      { stageOrder: 2, stageName: "pam_detection", status: "complete", outputData: { totalPamCount: 35, forwardCount: 21, reverseCount: 14 }, startedAt: t0, completedAt: t0 },
      { stageOrder: 3, stageName: "grna_generation", status: "complete", outputData: { candidateCount: 35, rejectedExonJunctionCount: 0, genomicCoordinatesVerified: false }, startedAt: t0, completedAt: t0 },
      { stageOrder: 4, stageName: "efficiency", status: "running", outputSummary: "Running Python Azimuth ensemble & DeepSpCas9 v2 on 29 eligible 30-mers...", startedAt: t0, completedAt: null },
      { stageOrder: 5, stageName: "offtarget", status: "pending", startedAt: null, completedAt: null },
      { stageOrder: 6, stageName: "explainability", status: "pending", startedAt: null, completedAt: null },
      { stageOrder: 7, stageName: "ranking", status: "pending", startedAt: null, completedAt: null },
    ];

    expect(selectAutoFocusStageOrder(runningStages, "running")).toBe(4);
    const handoffs = buildBiologicalHandoffSteps(runningStages, { inputMode: "sequence", targetSequence: "A".repeat(249) }, 35);
    expect(handoffs).toHaveLength(8);
    expect(handoffs[2]?.artifactLabel).toBe("35 PAMs (+21/-14)");
    expect(handoffs[3]?.artifactLabel).toBe("35 guides");
    expect(handoffs[4]?.artifactLabel).toBe("Processing...");
    expect(handoffs[5]?.artifactLabel).toBe("Awaiting");

    // Active running Stage 4 trace exposes real running state + uninstrumented checkpoint note
    const stage4RunningTrace = buildStageExecutionTrace(4, runningStages, { inputMode: "sequence" }, 35);
    expect(stage4RunningTrace.isRunning).toBe(true);
    expect(stage4RunningTrace.spec.plannedCheckpoints.every((cp) => !cp.instrumented)).toBe(true);

    // Inspecting completed Stage 1 shows unverified coordinates warning honestly
    const stage1Trace = buildStageExecutionTrace(1, runningStages, { inputMode: "sequence" }, 35);
    expect(stage1Trace.alerts.some((a) => a.title.includes("Unverified"))).toBe(true);

    // Partial + complete Stage 5 off-target disclosure
    const finishedStages = [
      ...runningStages.slice(0, 4),
      { stageOrder: 4, stageName: "efficiency", status: "partial", error: "DeepSpCas9 timed out", outputData: { eligible30merCount: 29, averageEnsembleScore: "0.521", averageRfScore: "0.510", averageXgbScore: "0.530", averageLgbScore: "0.520", averageDeepSpCas9Score: "N/A", averageHeuristicScore: "61.0", failedModels: { deepSpCas9: "timeout" } }, startedAt: t0, completedAt: t1 },
      { stageOrder: 5, stageName: "offtarget", status: "complete", outputData: { status: "unassessed", referenceRequired: "hg38" }, startedAt: t1, completedAt: t1 },
      { stageOrder: 6, stageName: "explainability", status: "complete", outputData: { isGenuineShap: true, explainedCandidateCount: 29, totalCandidateCount: 35 }, startedAt: t1, completedAt: t1 },
      { stageOrder: 7, stageName: "ranking", status: "complete", outputData: { reportTitle: "Test Report", candidatesCount: 35 }, startedAt: t1, completedAt: t1 },
    ];

    expect(selectAutoFocusStageOrder(finishedStages, "partial")).toBe(4);
    const fullyCompleteStages = finishedStages.map((s) =>
      s.stageOrder === 4 ? { ...s, status: "complete" } : s
    );
    expect(selectAutoFocusStageOrder(fullyCompleteStages, "complete")).toBe(7);

    const stage5Trace = buildStageExecutionTrace(5, finishedStages, { genome: "hg38" }, 35);
    expect(stage5Trace.isUnassessed).toBe(true);
    expect(stage5Trace.statusLabel).toBe("Unassessed");
    expect(stage5Trace.alerts[0]?.title).toContain("Off-Target Alignment Not Run");

    // Three-screen Run ID determinism & URL/route project resolution
    const runId1 = formatProjectRunId({ id: 268, createdAt: "2026-11-16T04:15:30.000Z" });
    const runId2 = formatProjectRunId({ id: 268, createdAt: new Date("2026-11-16T04:15:30.000Z") });
    expect(runId1).toBe("TX-268-20261116-041530");
    expect(runId2).toBe(runId1);
    expect(resolveRequestedProjectId("?projectId=412", undefined, 268)).toBe(412);
    expect(resolveRequestedProjectId("?projectId=412", "305", 268)).toBe(305);
    expect(resolveRequestedProjectId("", undefined, 268)).toBe(268);
  });

  it("produces truthful Scientific Stage Breakdown operations for Stages 1-5 from persisted backend data", () => {
    const t0 = new Date("2026-11-27T17:10:00.000Z");
    const t1 = new Date("2026-11-27T17:10:12.000Z");

    const riceLikeStages = [
      {
        stageOrder: 0,
        stageName: "ai_understanding",
        status: "complete",
        outputData: {
          mode: "gene",
          gene: "OsbZIP23",
          organism: "Oryza sativa",
          genome: "IRGSP-1.0",
          pam: "NGG",
          length: 1074,
        },
        startedAt: t0,
        completedAt: t0,
      },
      {
        stageOrder: 1,
        stageName: "gene_id",
        status: "complete",
        outputData: {
          symbol: "OsbZIP23",
          msuLocusId: "LOC_Os02g52780",
          rapDbId: "Os02g0766700",
          ncbiGeneId: "4330589",
          chromosome: "chr2",
          strand: "+",
          locus: "chr2:32,276,662-32,280,141 (+)",
          exonCount: 3,
          genomicCoordinatesVerified: true,
        },
        startedAt: t0,
        completedAt: t0,
      },
      {
        stageOrder: 2,
        stageName: "pam_detection",
        status: "complete",
        outputData: { totalPamCount: 200, forwardCount: 123, reverseCount: 77 },
        startedAt: t0,
        completedAt: t0,
      },
      {
        stageOrder: 3,
        stageName: "grna_generation",
        status: "complete",
        outputData: {
          initialCdsCandidates: 200,
          candidateCount: 192,
          rejectedExonJunctionCount: 8,
          rejectedAlignmentCount: 0,
          genomicCoordinatesVerified: true,
        },
        startedAt: t0,
        completedAt: t0,
      },
      {
        stageOrder: 4,
        stageName: "efficiency",
        status: "partial",
        error: "deepSpCas9: Checkpoint missing",
        outputData: {
          candidateCount: 192,
          eligible30merCount: 192,
          averageRfScore: "0.590",
          averageXgbScore: "0.571",
          averageLgbScore: "0.562",
          averageEnsembleScore: "0.569",
          averageDeepSpCas9Score: "N/A",
          failedModels: { deepSpCas9: "Checkpoint missing" },
          azimuthInSilicoSurrogateEnsemble: { scoredCount: 192 },
          deepSpCas9ResearchTrack: { status: "error", scoredCount: 0 },
        },
        startedAt: t0,
        completedAt: t1,
      },
    ];

    const s1 = buildStageExecutionTrace(0, riceLikeStages, { inputMode: "gene", inputText: "OsbZIP23" });
    expect(s1.hasGranularOperationTracking).toBe(false);
    expect(s1.operations.map((o) => o.statusLabel)).toEqual([
      "Completed",
      "Completed",
      "Completed",
      "Completed",
    ]);
    expect(s1.operations[3]?.resultText).toContain("1074 bp");

    const s2 = buildStageExecutionTrace(1, riceLikeStages, {});
    expect(s2.operations).toHaveLength(4);
    expect(s2.operations[2]?.resultText).toContain("chr2 (+ strand)");
    expect(s2.operations[3]?.statusLabel).toBe("Completed");
    expect(s2.operations[3]?.resultText).toContain("VERIFIED (3 exon(s))");

    const s3 = buildStageExecutionTrace(2, riceLikeStages, {}, { count: 192, minPos: 32276700, maxPos: 32280100 });
    expect(s3.operations[0]?.resultText).toBe("123 sense (+) sites");
    expect(s3.operations[1]?.resultText).toBe("77 antisense (-) sites");
    expect(s3.operations[2]?.resultText).toContain("200 PAM sites");
    expect(s3.operations[2]?.resultText).toContain("32276700..32280100");

    const s4 = buildStageExecutionTrace(3, riceLikeStages, {}, 192);
    expect(s4.operations[2]?.resultText).toContain("8 junction rejected");
    expect(s4.operations[3]?.resultText).toContain("192 accepted (8 rejected)");

    const s5 = buildStageExecutionTrace(4, riceLikeStages, {}, 192);
    expect(s5.operations).toHaveLength(7);
    expect(s5.operations.find((o) => o.id === "s4_rf")?.statusLabel).toBe("Completed");
    expect(s5.operations.find((o) => o.id === "s4_gbr")?.statusLabel).toBe("Completed");
    expect(s5.operations.find((o) => o.id === "s4_lgb")?.statusLabel).toBe("Completed");
    expect(s5.operations.find((o) => o.id === "s4_ensemble")?.statusLabel).toBe("Warning");
    expect(s5.operations.find((o) => o.id === "s4_deep")?.statusLabel).toBe("Warning");
    expect(s5.operations.find((o) => o.id === "s4_deep")?.resultText).toContain("Checkpoint missing");
    expect(s5.operations.find((o) => o.id === "s4_persist")?.resultText).toContain("192 candidate rows persisted");
  });

  it("computes sequential catch-up stepping for live runs and cumulative Stages 1-4 summary cards", () => {
    // 1. Live execution jumps from Stage 1 (0) -> Stage 5 (4) in backend: UI must step 0 -> 1 -> 2 -> 3 -> 4
    expect(
      computeCatchUpStageTransition({
        currentOrder: 0,
        targetOrder: 4,
        overallStatus: "running",
        followLiveStage: true,
        hasObservedLiveRun: true,
      })
    ).toEqual({
      nextStageOrder: 1,
      mode: "step",
      isCatchingUp: true,
      pendingCatchUpCount: 4,
    });

    // Continues stepping one stage at a time while Stages 2-4 catch up
    expect(
      computeCatchUpStageTransition({
        currentOrder: 2,
        targetOrder: 4,
        overallStatus: "running",
        followLiveStage: true,
        hasObservedLiveRun: true,
      })
    ).toEqual({
      nextStageOrder: 3,
      mode: "step",
      isCatchingUp: true,
      pendingCatchUpCount: 2,
    });

    // Settles cleanly on Stage 5 (4) once caught up
    expect(
      computeCatchUpStageTransition({
        currentOrder: 4,
        targetOrder: 4,
        overallStatus: "running",
        followLiveStage: true,
        hasObservedLiveRun: true,
      })
    ).toEqual({
      nextStageOrder: 4,
      mode: "idle",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    });

    // 2. Opening an already-completed historical run snaps straight to Stage 8 without replay
    expect(
      computeCatchUpStageTransition({
        currentOrder: 0,
        targetOrder: 7,
        overallStatus: "complete",
        followLiveStage: true,
        hasObservedLiveRun: false,
      })
    ).toEqual({
      nextStageOrder: 7,
      mode: "snap",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    });

    // 3. Backend error snaps immediately so the failure is surfaced without delay
    expect(
      computeCatchUpStageTransition({
        currentOrder: 1,
        targetOrder: 4,
        overallStatus: "error",
        followLiveStage: true,
        hasObservedLiveRun: true,
      })
    ).toEqual({
      nextStageOrder: 4,
      mode: "snap",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    });

    // 4. Manual pin suppresses auto-advance
    expect(
      computeCatchUpStageTransition({
        currentOrder: 2,
        targetOrder: 5,
        overallStatus: "running",
        followLiveStage: false,
        hasObservedLiveRun: true,
      })
    ).toEqual({
      nextStageOrder: 2,
      mode: "idle",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    });

    // 5. Cumulative Stages 1-4 summary cards read persisted backend outputs accurately
    const cards = buildCumulativeStageSummaryCards(
      [
        {
          stageOrder: 0,
          stageName: "ai_understanding",
          status: "complete",
          outputData: { mode: "gene", gene: "OsbZIP23", organism: "Oryza sativa", length: 1074 },
        },
        {
          stageOrder: 1,
          stageName: "gene_id",
          status: "complete",
          outputData: { symbol: "OsbZIP23", msuLocusId: "LOC_Os02g52780", exonCount: 3, genomicCoordinatesVerified: true },
        },
        {
          stageOrder: 2,
          stageName: "pam_detection",
          status: "complete",
          outputData: { totalPamCount: 200, forwardCount: 123, reverseCount: 77 },
        },
        {
          stageOrder: 3,
          stageName: "grna_generation",
          status: "complete",
          outputData: { initialCdsCandidates: 200, rejectedExonJunctionCount: 8, candidateCount: 192 },
        },
      ],
      { organism: "Oryza sativa", inputMode: "gene" },
      192
    );
    expect(cards).toHaveLength(4);
    expect(cards[0]?.metric).toBe("OsbZIP23 (1074 bp)");
    expect(cards[1]?.metric).toBe("3 Exons Verified");
    expect(cards[2]?.metric).toBe("200 NGG Sites");
    expect(cards[2]?.detail).toBe("+123 sense (+) / -77 antisense (-)");
    expect(cards[3]?.metric).toBe("192 Validated");
    expect(cards[3]?.detail).toBe("200 scanned · 8 rejected");
  });
});
