import fs from "fs";
import os from "os";
import path from "path";
import type {
  GrnaCandidate,
  OffTargetSite,
  PipelineStage,
  Project,
  Report,
  ShapResult,
} from "../../drizzle/schema";

interface LocalDbData {
  nextIds: {
    projects: number;
    pipelineStages: number;
    grnaCandidates: number;
    offTargetSites: number;
    shapResults: number;
    reports: number;
  };
  projects: Project[];
  pipelineStages: PipelineStage[];
  grnaCandidates: GrnaCandidate[];
  offTargetSites: OffTargetSite[];
  shapResults: ShapResult[];
  reports: Report[];
}

const STORE_PATH = path.join(os.tmpdir(), "targetx-local-db.json");
const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");

function createEmptyData(): LocalDbData {
  return {
    nextIds: {
      projects: 1,
      pipelineStages: 1,
      grnaCandidates: 1,
      offTargetSites: 1,
      shapResults: 1,
      reports: 1,
    },
    projects: [],
    pipelineStages: [],
    grnaCandidates: [],
    offTargetSites: [],
    shapResults: [],
    reports: [],
  };
}

function hydrateDates<T extends Record<string, unknown>>(row: T, keys: string[]): T {
  const copy = { ...row } as Record<string, unknown>;
  for (const k of keys) {
    if (copy[k] && typeof copy[k] === "string") {
      copy[k] = new Date(copy[k] as string);
    }
  }
  return copy as T;
}

function loadData(): LocalDbData {
  if (isTestEnv) return createEmptyData();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8")) as LocalDbData;
      return {
        nextIds: parsed.nextIds ?? createEmptyData().nextIds,
        projects: (parsed.projects ?? []).map((p) =>
          hydrateDates(p, ["createdAt", "updatedAt"])
        ),
        pipelineStages: (parsed.pipelineStages ?? []).map((s) =>
          hydrateDates(s, ["startedAt", "completedAt"])
        ),
        grnaCandidates: (parsed.grnaCandidates ?? []).map((c) =>
          hydrateDates(c, ["createdAt"])
        ),
        offTargetSites: parsed.offTargetSites ?? [],
        shapResults: parsed.shapResults ?? [],
        reports: (parsed.reports ?? []).map((r) => hydrateDates(r, ["generatedAt"])),
      };
    }
  } catch {
    // Fall back to empty store
  }
  return createEmptyData();
}

const store: LocalDbData = loadData();

function persist(): void {
  if (isTestEnv) return;
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(store), "utf-8");
  } catch {
    // Non-fatal
  }
}

export const localStore = {
  createProject(input: {
    userId: number;
    name: string;
    description?: string;
    organism: string;
    genome?: string;
    pamType?: string;
    inputMode: "nlp" | "gene" | "sequence";
    inputText: string;
    targetGene?: string;
    targetSequence?: string;
  }) {
    const now = new Date();
    const id = store.nextIds.projects++;
    const project: Project = {
      id,
      userId: input.userId,
      name: input.name,
      description: input.description || null,
      organism: input.organism,
      genome: input.genome || "hg38",
      pamType: input.pamType || "NGG",
      inputMode: input.inputMode,
      inputText: input.inputText,
      targetGene: input.targetGene || null,
      targetSequence: input.targetSequence || null,
      status: "draft",
      createdAt: now,
      updatedAt: now,
    };
    store.projects.push(project);
    persist();
    return { id };
  },

  getProjectById(projectId: number, userId?: number) {
    return store.projects.find(
      (p) => p.id === projectId && (userId === undefined || p.userId === userId)
    );
  },

  getUserProjects(userId: number, limit = 20, offset = 0) {
    const matching = store.projects
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    return {
      projects: matching.slice(offset, offset + limit),
      total: matching.length,
    };
  },

  updateProjectStatus(
    projectId: number,
    status: "draft" | "running" | "complete" | "error"
  ) {
    const project = store.projects.find((p) => p.id === projectId);
    if (project) {
      project.status = status;
      project.updatedAt = new Date();
      persist();
    }
  },

  deleteProject(projectId: number, userId: number) {
    store.projects = store.projects.filter(
      (p) => !(p.id === projectId && p.userId === userId)
    );
    persist();
  },

  createPipelineStage(input: {
    projectId: number;
    stageName: string;
    stageOrder: number;
    inputSummary?: string;
    outputSummary?: string;
    outputData?: Record<string, unknown>;
  }) {
    const id = store.nextIds.pipelineStages++;
    const stage: PipelineStage = {
      id,
      projectId: input.projectId,
      stageName: input.stageName as PipelineStage["stageName"],
      status: "pending",
      stageOrder: input.stageOrder,
      inputSummary: input.inputSummary || null,
      outputSummary: input.outputSummary || null,
      outputData: input.outputData || null,
      startedAt: new Date(),
      completedAt: null,
      error: null,
    };
    store.pipelineStages.push(stage);
    persist();
    return { id };
  },

  createPipelineStagesBatch(
    inputs: Array<{
      projectId: number;
      stageName: string;
      stageOrder: number;
      inputSummary?: string;
      outputSummary?: string;
      outputData?: Record<string, unknown>;
    }>
  ) {
    const ids: Array<{ id: number }> = [];
    for (const input of inputs) {
      const id = store.nextIds.pipelineStages++;
      const stage: PipelineStage = {
        id,
        projectId: input.projectId,
        stageName: input.stageName as PipelineStage["stageName"],
        status: "pending",
        stageOrder: input.stageOrder,
        inputSummary: input.inputSummary || null,
        outputSummary: input.outputSummary || null,
        outputData: input.outputData || null,
        startedAt: null,
        completedAt: null,
        error: null,
      };
      store.pipelineStages.push(stage);
      ids.push({ id });
    }
    persist();
    return ids;
  },

  updatePipelineStage(
    stageId: number,
    update: {
      status?: "pending" | "running" | "complete" | "partial" | "error";
      outputSummary?: string;
      outputData?: Record<string, unknown>;
      startedAt?: Date | null;
      completedAt?: Date | null;
      error?: string;
    }
  ) {
    const stage = store.pipelineStages.find((s) => s.id === stageId);
    if (!stage) return;
    if (update.status !== undefined) stage.status = update.status;
    if (update.outputSummary !== undefined) stage.outputSummary = update.outputSummary;
    if (update.outputData !== undefined) stage.outputData = update.outputData;
    if (update.startedAt !== undefined) stage.startedAt = update.startedAt;
    if (update.completedAt !== undefined) stage.completedAt = update.completedAt;
    if (update.error !== undefined) stage.error = update.error;
    persist();
  },

  getPipelineStages(projectId: number) {
    return store.pipelineStages
      .filter((s) => s.projectId === projectId)
      .sort((a, b) => a.stageOrder - b.stageOrder);
  },

  getPipelineStageById(stageId: number) {
    return store.pipelineStages.find((s) => s.id === stageId);
  },

  createGrnaCandidate(input: {
    projectId: number;
    guideName: string;
    guideSequence: string;
    pamSequence?: string;
    chromosome?: string | null;
    startPosition?: number;
    endPosition?: number;
    strand?: string;
    gcContent: number;
    features?: Record<string, number>;
    scores?: {
      xgboostScore?: number | null;
      lightgbmScore?: number | null;
      randomForestScore?: number | null;
      ensembleScore?: number | null;
      deepSpCas9Score?: number | null;
    };
    finalRank?: number;
    confidence?: "high" | "medium" | "low";
    totalOfftargetSites?: number;
    offTargetRisk?: "low" | "medium" | "high" | "unassessed";
    seedMismatchCount?: number;
  }) {
    const id = store.nextIds.grnaCandidates++;
    const f = input.features || {};
    const candidate: GrnaCandidate = {
      id,
      projectId: input.projectId,
      guideName: input.guideName,
      guideSequence: input.guideSequence,
      pamSequence: input.pamSequence || "NGG",
      chromosome: input.chromosome || null,
      startPosition: input.startPosition || null,
      endPosition: input.endPosition || null,
      strand: input.strand || "+",
      gcContent: input.gcContent,
      position1A: f.position1A ?? 0,
      position1G: f.position1G ?? 0,
      position1T: f.position1T ?? 0,
      position1C: f.position1C ?? 0,
      position2A: f.position2A ?? 0,
      position2G: f.position2G ?? 0,
      position2T: f.position2T ?? 0,
      position2C: f.position2C ?? 0,
      gcContentSkew: f.gcContentSkew ?? 0,
      firstNucleotideA: f.firstNucleotideA ?? 0,
      firstNucleotideT: f.firstNucleotideT ?? 0,
      firstNucleotideG: f.firstNucleotideG ?? 0,
      firstNucleotideC: f.firstNucleotideC ?? 0,
      dinucleotideAA: f.dinucleotideAA ?? 0,
      dinucleotideTT: f.dinucleotideTT ?? 0,
      dinucleotideGG: f.dinucleotideGG ?? 0,
      dinucleotideCC: f.dinucleotideCC ?? 0,
      dinucleotideAT: f.dinucleotideAT ?? 0,
      dinucleotideGC: f.dinucleotideGC ?? 0,
      trimerGC: f.trimerGC ?? 0,
      trimerAA: f.trimerAA ?? 0,
      trimerGG: f.trimerGG ?? 0,
      trimerTT: f.trimerTT ?? 0,
      selfComplementarity: f.selfComplementarity ?? 0,
      tm: f.tm ?? 0,
      homopolymerRunMax: f.homopolymerRunMax ?? 0,
      pamDistance: f.pamDistance ?? 0,
      hasPolyT: f.hasPolyT ?? 0,
      position20G: f.position20G ?? 0,
      heuristicScore: f.heuristicScore ?? null,
      xgboostScore: input.scores?.xgboostScore ?? null,
      lightgbmScore: input.scores?.lightgbmScore ?? null,
      randomForestScore: input.scores?.randomForestScore ?? null,
      ensembleScore: input.scores?.ensembleScore ?? null,
      deepSpCas9Score: input.scores?.deepSpCas9Score ?? null,
      finalRank: input.finalRank || 0,
      confidence: input.confidence || "medium",
      totalOfftargetSites: input.totalOfftargetSites ?? 0,
      offTargetRisk: input.offTargetRisk || "unassessed",
      seedMismatchCount: input.seedMismatchCount ?? 0,
      createdAt: new Date(),
    };
    store.grnaCandidates.push(candidate);
    persist();
    return { id };
  },

  getProjectCandidates(
    projectId: number,
    options?: {
      sortBy?: string;
      sortOrder?: "asc" | "desc";
      limit?: number;
      offset?: number;
      confidenceFilter?: "high" | "medium" | "low";
    }
  ) {
    let rows = store.grnaCandidates.filter((c) => c.projectId === projectId);
    if (options?.confidenceFilter) {
      rows = rows.filter((c) => c.confidence === options.confidenceFilter);
    }
    const dir = options?.sortOrder === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      if (options?.sortBy === "ensembleScore") {
        return ((a.ensembleScore ?? 0) - (b.ensembleScore ?? 0)) * dir;
      }
      if (options?.sortBy === "gcContent") {
        return (a.gcContent - b.gcContent) * dir;
      }
      return (a.finalRank ?? 0) - (b.finalRank ?? 0);
    });
    const offset = options?.offset ?? 0;
    const limit = options?.limit ?? 100;
    return rows.slice(offset, offset + limit);
  },

  getCandidateById(candidateId: number, projectId: number) {
    return store.grnaCandidates.find(
      (c) => c.id === candidateId && c.projectId === projectId
    );
  },

  getProjectStats(projectId: number) {
    const rows = store.grnaCandidates.filter((c) => c.projectId === projectId);
    const totalCandidates = rows.length;
    const scored = rows.filter((c) => c.ensembleScore !== null);
    const avgEnsembleScore =
      scored.length > 0
        ? scored.reduce((sum, c) => sum + (c.ensembleScore ?? 0), 0) / scored.length
        : 0;
    const avgGcContent =
      totalCandidates > 0
        ? rows.reduce((sum, c) => sum + c.gcContent, 0) / totalCandidates
        : 0;
    const highConfidence = rows.filter((c) => c.confidence === "high").length;
    const lowOfftargetRisk = rows.filter((c) => c.offTargetRisk === "low").length;
    return {
      totalCandidates,
      avgEnsembleScore,
      avgGcContent,
      highConfidence,
      lowOfftargetRisk,
    };
  },

  createOffTargetSite(input: {
    candidateId: number;
    projectId: number;
    chromosome: string;
    position: number;
    strand?: string;
    mismatchCount: number;
    mismatchPositions?: number[];
    pamSequence?: string;
    cleavageProbability?: number;
    severity?: "safe" | "caution" | "risk" | "critical";
    genomicContext?: string;
    isInCodingRegion?: boolean;
  }) {
    const id = store.nextIds.offTargetSites++;
    const site: OffTargetSite = {
      id,
      candidateId: input.candidateId,
      projectId: input.projectId,
      chromosome: input.chromosome,
      position: input.position,
      strand: input.strand || "+",
      mismatchCount: input.mismatchCount,
      mismatchPositions: input.mismatchPositions || null,
      pamSequence: input.pamSequence || null,
      cleavageProbability: input.cleavageProbability ?? 0,
      severity: input.severity || "safe",
      genomicContext: input.genomicContext || null,
      isInCodingRegion: input.isInCodingRegion ? 1 : 0,
    };
    store.offTargetSites.push(site);
    persist();
    return { id };
  },

  createOffTargetSitesBatch(
    items: Array<{
      candidateId: number;
      projectId: number;
      chromosome: string;
      position: number;
      strand?: string;
      mismatchCount: number;
      mismatchPositions?: number[];
      pamSequence?: string;
      cleavageProbability?: number;
      severity?: "safe" | "caution" | "risk" | "critical";
      genomicContext?: string;
      isInCodingRegion?: boolean;
    }>
  ) {
    const ids: number[] = [];
    for (const input of items) {
      const id = store.nextIds.offTargetSites++;
      store.offTargetSites.push({
        id,
        candidateId: input.candidateId,
        projectId: input.projectId,
        chromosome: input.chromosome.slice(0, 8),
        position: input.position,
        strand: (input.strand || "+").slice(0, 1),
        mismatchCount: input.mismatchCount,
        mismatchPositions: input.mismatchPositions || null,
        pamSequence: (input.pamSequence || "NGG").slice(0, 3),
        cleavageProbability: input.cleavageProbability ?? 0,
        severity: input.severity || "safe",
        genomicContext: input.genomicContext ? input.genomicContext.slice(0, 128) : null,
        isInCodingRegion: input.isInCodingRegion ? 1 : 0,
      });
      ids.push(id);
    }
    persist();
    return ids;
  },

  updateCandidateOffTargetSummariesBatch(
    projectId: number,
    summaries: Array<{
      candidateId: number;
      totalOfftargetSites: number;
      offTargetRisk: "low" | "medium" | "high" | "unassessed";
      seedMismatchCount: number;
    }>
  ) {
    const byId = new Map(summaries.map((s) => [s.candidateId, s]));
    for (const cand of store.grnaCandidates) {
      if (cand.projectId !== projectId) continue;
      const summary = byId.get(cand.id);
      if (summary) {
        cand.totalOfftargetSites = summary.totalOfftargetSites;
        cand.offTargetRisk = summary.offTargetRisk;
        cand.seedMismatchCount = summary.seedMismatchCount;
      }
    }
    persist();
  },

  getCandidateOffTargets(candidateId: number, projectId: number) {
    return store.offTargetSites
      .filter((o) => o.candidateId === candidateId && o.projectId === projectId)
      .sort((a, b) => (a.severity ?? "").localeCompare(b.severity ?? ""));
  },

  getOffTargetStats(projectId: number) {
    const rows = store.offTargetSites.filter((o) => o.projectId === projectId);
    const totalSites = rows.length;
    return {
      totalSites,
      safeCount: rows.filter((o) => o.severity === "safe").length,
      cautionCount: rows.filter((o) => o.severity === "caution").length,
      riskCount: rows.filter((o) => o.severity === "risk").length,
      criticalCount: rows.filter((o) => o.severity === "critical").length,
      avgMismatches:
        totalSites > 0
          ? rows.reduce((sum, o) => sum + o.mismatchCount, 0) / totalSites
          : 0,
    };
  },

  createShapResult(input: {
    candidateId: number;
    projectId: number;
    featureName: string;
    shapValue: number;
    featureValue?: number;
    contribution?: number;
    direction?: "positive" | "negative";
    attributionType?: "tree_shap" | "heuristic";
    modelName?: string | null;
  }) {
    const id = store.nextIds.shapResults++;
    const item: ShapResult = {
      id,
      candidateId: input.candidateId,
      projectId: input.projectId,
      featureName: input.featureName,
      shapValue: input.shapValue,
      featureValue: input.featureValue ?? 0,
      contribution: input.contribution ?? 0,
      direction: input.direction || "positive",
      attributionType: input.attributionType || "heuristic",
      modelName: input.modelName ?? null,
    };
    store.shapResults.push(item);
    persist();
    return { id };
  },

  getCandidateShapResults(candidateId: number, projectId: number) {
    return store.shapResults
      .filter((s) => s.candidateId === candidateId && s.projectId === projectId)
      .sort((a, b) => b.shapValue - a.shapValue);
  },

  getProjectShapSummary(projectId: number) {
    const rows = store.shapResults.filter((s) => s.projectId === projectId);
    const groups = new Map<string, { shapSum: number; featSum: number; count: number }>();
    for (const r of rows) {
      const entry = groups.get(r.featureName) ?? { shapSum: 0, featSum: 0, count: 0 };
      entry.shapSum += r.shapValue;
      entry.featSum += r.featureValue ?? 0;
      entry.count += 1;
      groups.set(r.featureName, entry);
    }
    return Array.from(groups.entries())
      .map(([featureName, g]) => ({
        featureName,
        avgShapValue: g.shapSum / g.count,
        avgFeatureValue: g.featSum / g.count,
      }))
      .sort((a, b) => b.avgShapValue - a.avgShapValue);
  },

  createReport(input: {
    projectId: number;
    reportTitle: string;
    executiveSummary?: string;
    methodology?: string;
    results?: Record<string, unknown>;
    topCandidates?: Record<string, unknown>[];
    recommendations?: string;
  }) {
    const id = store.nextIds.reports++;
    const report: Report = {
      id,
      projectId: input.projectId,
      reportTitle: input.reportTitle,
      executiveSummary: input.executiveSummary || null,
      methodology: input.methodology || null,
      results: input.results || null,
      topCandidates: input.topCandidates || null,
      recommendations: input.recommendations || null,
      generatedAt: new Date(),
    };
    store.reports.push(report);
    persist();
    return { id };
  },

  getProjectReport(projectId: number) {
    const rows = store.reports
      .filter((r) => r.projectId === projectId)
      .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime());
    return rows[0];
  },
};
