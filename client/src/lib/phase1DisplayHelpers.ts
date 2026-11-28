export interface EfficiencyChartPoint {
  guide: string;
  randomforest: number | null;
  gbr: number | null;
  lightgbm: number | null;
  ensemble: number | null;
  heuristicNormalized: number | null;
}

export interface ShapSummaryRowLike {
  featureName: string;
  avgShapValue: number;
  avgFeatureValue?: number;
  attributionType?: string | null;
  modelName?: string | null;
  candidateCount?: number;
}

export interface ShapDisplayModel {
  isGenuineTreeShap: boolean;
  isCompleteEnsembleExplanation: boolean;
  title: string;
  badge: string;
  subtitle: string;
  scopeDisclosure: string;
  rows: Array<{
    feature: string;
    value: number;
    isPositive: boolean;
  }>;
}

export function buildEfficiencyChartData(
  candidates: Array<{
    guideName: string;
    guideSequence: string;
    randomForestScore: number | null;
    xgboostScore?: number | null;
    lightgbmScore?: number | null;
    ensembleScore?: number | null;
    heuristicScore?: number | null;
  }>,
  computeHeuristic: (seq: string) => number
): EfficiencyChartPoint[] {
  return candidates.slice(0, 8).map((c) => {
    const heurRaw =
      c.heuristicScore !== null && c.heuristicScore !== undefined
        ? c.heuristicScore
        : c.guideSequence
          ? computeHeuristic(c.guideSequence)
          : null;
    return {
      guide: c.guideName,
      randomforest:
        c.randomForestScore !== null && c.randomForestScore !== undefined
          ? parseFloat(c.randomForestScore.toFixed(3))
          : null,
      gbr:
        c.xgboostScore !== null && c.xgboostScore !== undefined
          ? parseFloat(c.xgboostScore.toFixed(3))
          : null,
      lightgbm:
        c.lightgbmScore !== null && c.lightgbmScore !== undefined
          ? parseFloat(c.lightgbmScore.toFixed(3))
          : null,
      ensemble:
        c.ensembleScore !== null && c.ensembleScore !== undefined
          ? parseFloat(c.ensembleScore.toFixed(3))
          : null,
      heuristicNormalized:
        heurRaw !== null ? parseFloat((heurRaw / 100).toFixed(3)) : null,
    };
  });
}

export const DASHBOARD_RANKING_DESCRIPTION =
  "Ranked primarily by Deterministic Sequence Quality Heuristic (0-100, coordinate tie-break). Weighted ML Ensemble (50% LGB / 35% GBR / 15% RF) and DeepSpCas9 v2 (HEK293T) in-silico surrogates are reported alongside without altering finalRank.";

export function buildOffTargetNoticeContext(project?: {
  targetGene?: string | null;
  organism?: string | null;
  genome?: string | null;
  inputMode?: string | null;
} | null) {
  const isCustomSeq =
    !project ||
    project.inputMode === "sequence" ||
    !project.targetGene ||
    project.targetGene.trim() === "";
  const genomeLabel = project?.genome || "GRCh38 / IRGSP-1.0";

  if (isCustomSeq) {
    return {
      heading: "Alignment Notice for Isolated Input Sequences",
      body: `Whole-genome off-target alignment was not performed because this project analyzed an isolated custom DNA sequence without an attached indexed reference genome (e.g. ${genomeLabel} Cas-OFFinder database). In accordance with strict scientific integrity standards, zero synthetic off-target sites or cleavage probabilities were fabricated.`,
    };
  }

  return {
    heading: `Alignment Notice for ${project.targetGene} (${genomeLabel})`,
    body: `Whole-genome off-target alignment was not performed for target gene ${project.targetGene} (${project.organism || "target organism"}, ${genomeLabel}) because an indexed whole-genome off-target database (e.g. Cas-OFFinder / genome-wide mismatch index) is not attached in this phase. In accordance with strict scientific integrity standards, zero synthetic off-target sites or cleavage probabilities were fabricated.`,
  };
}

export function buildShapAttributionDisplay(
  shapRows: ShapSummaryRowLike[] | undefined,
  topCandidate?: {
    guideSequence: string;
    gcContent: number;
    homopolymerRunMax?: number | null;
  } | null
): ShapDisplayModel {
  if (shapRows && shapRows.length > 0) {
    const hasTreeShap = shapRows.some((r) => r.attributionType === "tree_shap");
    if (hasTreeShap) {
      return {
        isGenuineTreeShap: true,
        isCompleteEnsembleExplanation: false,
        title: "TreeSHAP Feature Attribution (Boosted Subset: 50% LGB + 35% GBR)",
        badge: "shap.TreeExplainer (RF 15% Excluded)",
        subtitle:
          "Mean game-theoretic Shapley feature group contributions across eligible 30-mer candidates.",
        scopeDisclosure:
          "Scope Notice: TreeSHAP covers ONLY the normalized LightGBM (50) + GradientBoostingRegressor (35) component (weights 0.588 / 0.412, 85% of the ensemble). Random Forest's 15% contribution is EXCLUDED — this is NOT a complete-ensemble explanation.",
        rows: shapRows.map((s) => ({
          feature: s.featureName,
          value: s.avgShapValue,
          isPositive: s.avgShapValue >= 0,
        })),
      };
    }

    return {
      isGenuineTreeShap: false,
      isCompleteEnsembleExplanation: false,
      title: "Sequence Feature Attribution (Heuristic Rules — Non-SHAP)",
      badge: "Heuristic Rule Weights (Non-SHAP)",
      subtitle:
        "Persisted deterministic sequence rule contributions (not TreeSHAP game-theoretic values).",
      scopeDisclosure:
        "Attribution Notice: Displayed weights come from deterministic sequence suitability rules (non-SHAP) and do not explain the complete 3-model ML ensemble.",
      rows: shapRows.map((s) => ({
        feature: s.featureName,
        value: s.avgShapValue,
        isPositive: s.avgShapValue >= 0,
      })),
    };
  }

  const fallbackRows = topCandidate
    ? [
        {
          feature: "gc_balance (40-60%)",
          value: topCandidate.gcContent >= 0.4 && topCandidate.gcContent <= 0.6 ? 25 : -20,
          isPositive: topCandidate.gcContent >= 0.4 && topCandidate.gcContent <= 0.6,
        },
        {
          feature: "position_20_guanine",
          value: topCandidate.guideSequence[19] === "G" ? 10 : topCandidate.guideSequence[19] === "T" ? -10 : 0,
          isPositive: topCandidate.guideSequence[19] === "G",
        },
        {
          feature: "poly_T_termination_risk",
          value: topCandidate.guideSequence.includes("TTTT") ? -35 : 0,
          isPositive: !topCandidate.guideSequence.includes("TTTT"),
        },
        {
          feature: "homopolymer_run_penalty",
          value: (topCandidate.homopolymerRunMax || 0) >= 5 ? -15 : 0,
          isPositive: (topCandidate.homopolymerRunMax || 0) < 5,
        },
      ]
    : [];

  return {
    isGenuineTreeShap: false,
    isCompleteEnsembleExplanation: false,
    title: "Sequence Feature Attribution (Heuristic Rules — Non-SHAP)",
    badge: "Heuristic Rule Weights",
    subtitle:
      "Deterministic contributions from physical sequence quality rules (GC balance, Poly-T, Position 20 G, homopolymers).",
    scopeDisclosure:
      "Attribution Notice: No TreeSHAP database records were found for this project; values reflect deterministic heuristic rules rather than ML ensemble explanations.",
    rows: fallbackRows,
  };
}

export function getPipelineStageDisplayState(stage?: {
  status?: string | null;
  outputData?: unknown;
  error?: string | null;
}) {
  const status = stage?.status || "pending";
  const outputData = (stage?.outputData && typeof stage.outputData === "object" ? stage.outputData : {}) as Record<string, any>;
  const failedModels =
    outputData.failedModels && typeof outputData.failedModels === "object"
      ? (Object.entries(outputData.failedModels) as Array<[string, string]>)
      : [];

  return {
    status,
    isComplete: status === "complete",
    isPartial: status === "partial",
    isError: status === "error",
    isRunning: status === "running",
    isHighlighted: status === "complete" || status === "partial" || status === "running" || status === "error",
    failedModels,
    errorDetail: stage?.error || (outputData.errorDetails as string | undefined) || null,
    coordinateStatus: (outputData.coordinateStatus as string | undefined) || null,
    genomicCoordinatesVerified:
      typeof outputData.genomicCoordinatesVerified === "boolean"
        ? (outputData.genomicCoordinatesVerified as boolean)
        : null,
  };
}

export interface PipelineStageRecordLike {
  stageOrder: number;
  stageName: string;
  status: string;
  outputSummary?: string | null;
  outputData?: unknown;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
  error?: string | null;
}

export interface PipelineProgressSummary {
  overallStatus: "idle" | "running" | "complete" | "partial" | "error";
  totalStages: number;
  pendingCount: number;
  runningCount: number;
  completedCount: number;
  partialCount: number;
  errorCount: number;
  finishedCount: number;
  activeStageOrder: number;
  stageFractionLabel: string;
  headline: string;
  currentDescription: string | null;
  lastError: string | null;
}

const STAGE_LABELS_BY_ORDER: Record<number, string> = {
  0: "Input Validation & Parsing",
  1: "Gene ID & Locus Resolution",
  2: "PAM Site Detection",
  3: "gRNA & Genomic Validation",
  4: "ML Efficiency Prediction",
  5: "Off-Target Check (Unassessed)",
  6: "Explainability / Attribution",
  7: "Report & Persistence",
};

export function formatStageDuration(
  startedAt?: Date | string | null,
  completedAt?: Date | string | null
): string | null {
  if (!startedAt || !completedAt) return null;
  const s = new Date(startedAt).getTime();
  const e = new Date(completedAt).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return null;
  const ms = e - s;
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatStageTimestamp(ts?: Date | string | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(11, 19) + " UTC";
}

export function formatStageStatusLabel(status?: string | null, stageName?: string | null, outputData?: unknown): string {
  const data = (outputData && typeof outputData === "object" ? outputData : {}) as Record<string, unknown>;
  if (stageName === "offtarget" && status === "complete" && data.status === "unassessed") {
    return "Unassessed";
  }
  switch (status) {
    case "running":
      return "Running";
    case "complete":
      return "Completed";
    case "partial":
      return "Partial";
    case "error":
      return "Failed";
    case "pending":
    default:
      return "Pending";
  }
}

export function derivePipelineProgressSummary(
  stagesData: PipelineStageRecordLike[] | undefined | null,
  projectStatus?: string | null,
  totalStages = 8
): PipelineProgressSummary {
  const sorted = [...(stagesData || [])].sort((a, b) => a.stageOrder - b.stageOrder);

  if (sorted.length === 0) {
    if (projectStatus === "running") {
      return {
        overallStatus: "running",
        totalStages,
        pendingCount: totalStages,
        runningCount: 0,
        completedCount: 0,
        partialCount: 0,
        errorCount: 0,
        finishedCount: 0,
        activeStageOrder: 0,
        stageFractionLabel: `0 / ${totalStages} stages finished`,
        headline: "Initializing backend pipeline stages...",
        currentDescription: "Creating persisted stage records and dispatching Stage 1.",
        lastError: null,
      };
    }
    if (projectStatus === "error") {
      return {
        overallStatus: "error",
        totalStages,
        pendingCount: 0,
        runningCount: 0,
        completedCount: 0,
        partialCount: 0,
        errorCount: 0,
        finishedCount: 0,
        activeStageOrder: 0,
        stageFractionLabel: `0 / ${totalStages} stages finished`,
        headline: "Pipeline execution failed",
        currentDescription: null,
        lastError: "Pipeline reported an execution error before stages were recorded.",
      };
    }
    return {
      overallStatus: "idle",
      totalStages,
      pendingCount: totalStages,
      runningCount: 0,
      completedCount: 0,
      partialCount: 0,
      errorCount: 0,
      finishedCount: 0,
      activeStageOrder: -1,
      stageFractionLabel: `0 / ${totalStages} stages finished`,
      headline: "Awaiting execution trigger",
      currentDescription: null,
      lastError: null,
    };
  }

  let pendingCount = 0;
  let runningCount = 0;
  let completedCount = 0;
  let partialCount = 0;
  let errorCount = 0;

  for (const s of sorted) {
    if (s.status === "running") runningCount++;
    else if (s.status === "complete") completedCount++;
    else if (s.status === "partial") partialCount++;
    else if (s.status === "error") errorCount++;
    else pendingCount++;
  }

  const finishedCount = completedCount + partialCount;
  const runningStage = sorted.find((s) => s.status === "running");
  const errorStage = sorted.find((s) => s.status === "error");
  const partialStages = sorted.filter((s) => s.status === "partial");
  const lastFinished = [...sorted].reverse().find((s) => s.status === "complete" || s.status === "partial");

  let overallStatus: PipelineProgressSummary["overallStatus"] = "idle";
  if (errorStage || projectStatus === "error") {
    overallStatus = "error";
  } else if (runningStage || projectStatus === "running") {
    overallStatus = "running";
  } else if (sorted.length >= totalStages && finishedCount >= totalStages) {
    overallStatus = partialCount > 0 ? "partial" : "complete";
  } else if (projectStatus === "complete") {
    overallStatus = partialCount > 0 ? "partial" : "complete";
  } else if (finishedCount > 0) {
    overallStatus = "running";
  }

  const activeStageOrder = runningStage
    ? runningStage.stageOrder
    : errorStage
      ? errorStage.stageOrder
      : overallStatus === "complete" || overallStatus === "partial"
        ? totalStages
        : lastFinished
          ? Math.min(lastFinished.stageOrder + 1, totalStages - 1)
          : 0;

  let headline = "Awaiting execution trigger";
  let currentDescription: string | null = null;
  let lastError: string | null = null;

  if (overallStatus === "error") {
    const label = errorStage ? STAGE_LABELS_BY_ORDER[errorStage.stageOrder] || errorStage.stageName : "Pipeline";
    headline = `Failed at Stage ${(errorStage?.stageOrder ?? 0) + 1}/${totalStages}: ${label}`;
    lastError = errorStage?.error || errorStage?.outputSummary || "Unhandled execution error.";
    currentDescription = lastError;
  } else if (overallStatus === "running") {
    if (runningStage) {
      const label = STAGE_LABELS_BY_ORDER[runningStage.stageOrder] || runningStage.stageName;
      headline = `Running Stage ${runningStage.stageOrder + 1}/${totalStages}: ${label}`;
      currentDescription = runningStage.outputSummary || `Executing ${label}...`;
    } else {
      headline = `Processing (${finishedCount} / ${totalStages} stages completed)...`;
      currentDescription = lastFinished?.outputSummary || "Advancing to next backend stage...";
    }
  } else if (overallStatus === "partial") {
    headline = `Completed with partial stage warnings (${completedCount}/${totalStages} full, ${partialCount} partial)`;
    currentDescription =
      partialStages.map((s) => s.error || s.outputSummary).filter(Boolean).join(" | ") ||
      lastFinished?.outputSummary ||
      null;
  } else if (overallStatus === "complete") {
    headline = `All ${totalStages} backend stages completed`;
    currentDescription = lastFinished?.outputSummary || null;
  }

  return {
    overallStatus,
    totalStages,
    pendingCount,
    runningCount,
    completedCount,
    partialCount,
    errorCount,
    finishedCount,
    activeStageOrder,
    stageFractionLabel: `${finishedCount} / ${totalStages} stages finished`,
    headline,
    currentDescription,
    lastError,
  };
}
