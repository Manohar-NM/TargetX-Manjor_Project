import {
  formatStageDuration,
  formatStageStatusLabel,
  formatStageTimestamp,
  getPipelineStageDisplayState,
  PipelineProgressSummary,
  PipelineStageRecordLike,
} from "./phase1DisplayHelpers";

export interface StageCheckpointSpec {
  id: string;
  label: string;
  instrumented: boolean;
}

export interface StageStudioSpec {
  order: number;
  key: string;
  title: string;
  shortLabel: string;
  methodologyTag: string;
  methodBasis: string;
  observabilityScope: string;
  plannedCheckpoints: StageCheckpointSpec[];
}

export interface StudioTraceItem {
  label: string;
  value: string;
  tone?: "default" | "teal" | "amber" | "rose" | "mono";
}

export interface BiologicalHandoffStep {
  order: number;
  shortLabel: string;
  artifactLabel: string;
  status: string;
  statusLabel: string;
}

export type OperationStepStatus = "pending" | "running" | "completed" | "warning" | "failed";

export interface StageOperationStep {
  id: string;
  name: string;
  detail: string;
  status: OperationStepStatus;
  statusLabel: "Pending" | "Running" | "Completed" | "Warning" | "Failed";
  resultText?: string;
  instrumented: boolean;
}

export interface StageCandidateContextSummary {
  count: number;
  minPos?: number | null;
  maxPos?: number | null;
}

export interface StageExecutionTrace {
  order: number;
  spec: StageStudioSpec;
  status: string;
  statusLabel: string;
  isRunning: boolean;
  isComplete: boolean;
  isPartial: boolean;
  isError: boolean;
  isUnassessed: boolean;
  startedAtLabel: string | null;
  completedAtLabel: string | null;
  durationLabel: string | null;
  backendSummary: string | null;
  errorDetail: string | null;
  inputItems: StudioTraceItem[];
  methodSummary: string;
  methodBullets: string[];
  outputItems: StudioTraceItem[];
  rejectedPreview: Array<{ guideName?: string; reason?: string; exonSpan?: string }>;
  alerts: Array<{ level: "amber" | "rose"; title: string; detail: string }>;
  operations: StageOperationStep[];
  hasGranularOperationTracking: boolean;
  observabilityNote: string;
  rawOutputData: Record<string, unknown> | null;
}

export interface StudioProjectLike {
  id?: number;
  name?: string | null;
  organism?: string | null;
  genome?: string | null;
  pamType?: string | null;
  inputMode?: string | null;
  inputText?: string | null;
  targetGene?: string | null;
  targetSequence?: string | null;
  status?: string | null;
  createdAt?: Date | string | null;
}

/**
 * Generates a deterministic, refresh-stable unique Run ID directly from persisted project metadata.
 */
export function formatProjectRunId(project?: StudioProjectLike | null, projectIdFallback?: number | null): string | null {
  const id = project?.id ?? projectIdFallback;
  if (!id || !Number.isFinite(id) || id <= 0) return null;
  if (project?.createdAt) {
    const d = new Date(project.createdAt);
    if (!Number.isNaN(d.getTime())) {
      const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
      const hms = d.toISOString().slice(11, 19).replace(/:/g, "");
      return `TX-${id}-${ymd}-${hms}`;
    }
  }
  return `TX-${id}`;
}

/**
 * Resolves the target projectId deterministically from route path param, query string (?projectId=), or persisted activeProjectId.
 */
export function resolveRequestedProjectId(
  searchString: string,
  routeParamId?: string | number | null,
  fallbackActiveId?: number | null
): number | null {
  if (routeParamId !== undefined && routeParamId !== null && String(routeParamId).trim() !== "") {
    const parsedRoute = Number(routeParamId);
    if (Number.isInteger(parsedRoute) && parsedRoute > 0) return parsedRoute;
  }
  if (searchString) {
    const clean = searchString.startsWith("?") ? searchString : `?${searchString}`;
    const qVal = new URLSearchParams(clean).get("projectId");
    if (qVal) {
      const parsedQuery = Number(qVal);
      if (Number.isInteger(parsedQuery) && parsedQuery > 0) return parsedQuery;
    }
  }
  if (fallbackActiveId && Number.isInteger(fallbackActiveId) && fallbackActiveId > 0) {
    return fallbackActiveId;
  }
  return null;
}

export const STAGE_STUDIO_SPECS: StageStudioSpec[] = [
  {
    order: 0,
    key: "ai_understanding",
    title: "Input Validation & Parsing",
    shortLabel: "Input Parse",
    methodologyTag: "Sanitization / Entity NLP",
    methodBasis:
      "Validates strict canonical nucleotides (A, C, G, T) for sequence inputs or resolves biological target symbol, organism, and reference assembly in NLP/gene mode.",
    observabilityScope: "Stage-level snapshot (executes synchronously in Node before polling tick).",
    plannedCheckpoints: [
      { id: "sanitize_or_nlp", label: "FASTA strip / NLP entity mapping", instrumented: false },
      { id: "pam_dispatch", label: "Lock SpCas9 (NGG) scanning target", instrumented: false },
    ],
  },
  {
    order: 1,
    key: "gene_id",
    title: "Gene ID & Locus Resolution",
    shortLabel: "Locus & Exons",
    methodologyTag: "Annotation & Exon Structure",
    methodBasis:
      "Maps gene accessions (MSU/RAP-DB/NCBI/Ensembl) and verifies exon-intron boundary annotations. Marks genomic coordinates explicitly as unverified when exon maps are absent.",
    observabilityScope: "Stage-level snapshot (database metadata update + locus outputData).",
    plannedCheckpoints: [
      { id: "accession_lookup", label: "Resolve database accessions & assembly", instrumented: false },
      { id: "exon_verify", label: "Verify exon annotations vs sequence-relative", instrumented: false },
    ],
  },
  {
    order: 2,
    key: "pam_detection",
    title: "Bidirectional PAM Scanning",
    shortLabel: "PAM Scan",
    methodologyTag: "5'-NGG-3' / 5'-CCN-3' Scan",
    methodBasis:
      "Scans both sense (+) 5'-NGG-3' and antisense (-) 5'-CCN-3' strands across the sanitized DNA sequence to locate every candidate SpCas9 protospacer adjacent motif.",
    observabilityScope: "Stage-level snapshot (in-memory bidirectional scan).",
    plannedCheckpoints: [
      { id: "sense_scan", label: "Sense (+) 5'-NGG-3' motif detection", instrumented: false },
      { id: "antisense_scan", label: "Antisense (-) reverse-complement extraction", instrumented: false },
    ],
  },
  {
    order: 3,
    key: "grna_generation",
    title: "gRNA Pool & Genomic Validation",
    shortLabel: "gRNA & Exons",
    methodologyTag: "Exon-Boundary Geometry & Heuristic",
    methodBasis:
      "Extracts 20-nt spacers + 30-mer flanking windows, computes deterministic physical rules (0-100 heuristic score & finalRank), and rejects candidates crossing exon-intron junctions when verified exons exist.",
    observabilityScope: "Stage-level snapshot (rejection counts & coordinate flags persisted).",
    plannedCheckpoints: [
      { id: "window_extract", label: "Extract 20-nt spacers & 30-mer windows", instrumented: false },
      { id: "exon_junction_filter", label: "Reject exon-junction spanning guides", instrumented: false },
    ],
  },
  {
    order: 4,
    key: "efficiency",
    title: "ML Efficiency & Surrogate Scoring",
    shortLabel: "ML Efficiency",
    methodologyTag: "Azimuth Ensemble + DeepSpCas9 v2",
    methodBasis:
      "Runs Python Azimuth surrogate ensemble (50% LightGBM + 35% GBR + 15% RandomForest) and DeepSpCas9 v2 HEK293T CNN-BLSTM on eligible 30-mer windows, persisting candidate scores & 30 features to MySQL.",
    observabilityScope:
      "Coarse stage-level status (~10-15s Python + MySQL batch). Individual Python subprocess checkpoints await Phase 2 event streaming.",
    plannedCheckpoints: [
      { id: "azimuth_ensemble", label: "Python Azimuth tree ensemble (LGB/GBR/RF)", instrumented: false },
      { id: "deepspcas9_v2", label: "DeepSpCas9 v2 HEK293T surrogate", instrumented: false },
      { id: "mysql_candidates", label: "Persist candidate rows & 30 features", instrumented: false },
    ],
  },
  {
    order: 5,
    key: "offtarget",
    title: "Off-Target Risk Gate",
    shortLabel: "Off-Target Gate",
    methodologyTag: "Genome Alignment Integrity Check",
    methodBasis:
      "Checks whether an indexed whole-genome off-target alignment database (e.g., Cas-OFFinder mismatch index) is attached. Explicitly marks off-target risk UNASSESSED rather than fabricating synthetic counts.",
    observabilityScope: "Stage-level honesty gate (verified UNASSESSED outputData).",
    plannedCheckpoints: [
      { id: "index_check", label: "Verify genome mismatch index availability", instrumented: false },
    ],
  },
  {
    order: 6,
    key: "explainability",
    title: "Feature Attribution (Explainability)",
    shortLabel: "Attribution",
    methodologyTag: "TreeSHAP (85% Boosted Scope)",
    methodBasis:
      "Runs shap.TreeExplainer across normalized LightGBM (50%) + GBR (35%) predictions—explicitly disclosing Random Forest (15%) exclusion—or falls back explicitly to deterministic heuristic rules if tree scores are absent.",
    observabilityScope:
      "Coarse stage-level status (~15-20s TreeSHAP + MySQL batch). Per-candidate SHAP streaming awaits Phase 2 event instrumentation.",
    plannedCheckpoints: [
      { id: "treeshap_run", label: "shap.TreeExplainer on LGB + GBR subset", instrumented: false },
      { id: "shap_persist", label: "Persist shapResults attribution rows", instrumented: false },
    ],
  },
  {
    order: 7,
    key: "ranking",
    title: "Synthesis & Research Report",
    shortLabel: "Report",
    methodologyTag: "Dual-Track Report Persistence",
    methodBasis:
      "Preserves deterministic Sequence Quality Heuristic ordering (finalRank), compiles auxiliary ML Ensemble and DeepSpCas9 rankings alongside disclosures, and persists the structured research report to MySQL.",
    observabilityScope: "Stage-level completion & persisted report verification.",
    plannedCheckpoints: [
      { id: "rank_summary", label: "Compile heuristic vs ML auxiliary rankings", instrumented: false },
      { id: "report_db", label: "Persist structured report to MySQL", instrumented: false },
    ],
  },
];

function asRecord(val: unknown): Record<string, any> {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, any>) : {};
}

function truncateSequencePreview(raw?: string | null, max = 38): string {
  if (!raw) return "N/A";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}... (${cleaned.length} chars)` : cleaned;
}

export interface CatchUpTransition {
  nextStageOrder: number;
  mode: "idle" | "snap" | "step";
  isCatchingUp: boolean;
  pendingCatchUpCount: number;
}

export interface CumulativeStageSummaryCard {
  order: number;
  badge: string;
  title: string;
  metric: string;
  detail: string;
  status: string;
  tone: "default" | "teal" | "amber" | "rose";
}

/**
 * Computes which stage should automatically receive studio focus based strictly on persisted stage state.
 */
export function selectAutoFocusStageOrder(
  stagesData: PipelineStageRecordLike[] | undefined | null,
  overallStatus?: PipelineProgressSummary["overallStatus"]
): number {
  const sorted = [...(stagesData || [])].sort((a, b) => a.stageOrder - b.stageOrder);
  if (sorted.length === 0) return 0;

  const running = sorted.find((s) => s.status === "running");
  if (running) return running.stageOrder;

  const errStage = sorted.find((s) => s.status === "error");
  if (errStage) return errStage.stageOrder;

  const partialStage = sorted.find((s) => s.status === "partial");
  if (partialStage && overallStatus !== "running") return partialStage.stageOrder;

  if (overallStatus === "complete") return 7;

  const lastDone = [...sorted].reverse().find((s) => s.status === "complete" || s.status === "partial");
  if (lastDone) return Math.min(lastDone.stageOrder + 1, 7);

  return 0;
}

/**
 * Computes sequential UI catch-up stepping when fast deterministic stages (Stages 1-4)
 * complete between polling intervals before Stage 5+ Python ML begins.
 * Never fabricates backend state or slows backend execution.
 */
export function computeCatchUpStageTransition(input: {
  currentOrder: number;
  targetOrder: number;
  overallStatus: PipelineProgressSummary["overallStatus"];
  followLiveStage: boolean;
  hasObservedLiveRun: boolean;
}): CatchUpTransition {
  const current = Math.max(0, Math.min(7, input.currentOrder));
  const target = Math.max(0, Math.min(7, input.targetOrder));

  if (!input.followLiveStage) {
    return {
      nextStageOrder: current,
      mode: "idle",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    };
  }

  // Always reveal failures immediately
  if (input.overallStatus === "error") {
    return {
      nextStageOrder: target,
      mode: current === target ? "idle" : "snap",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    };
  }

  // Opening an already-finished historical run snaps directly without replaying stages
  if (!input.hasObservedLiveRun && input.overallStatus !== "running") {
    return {
      nextStageOrder: target,
      mode: current === target ? "idle" : "snap",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    };
  }

  if (target <= current) {
    return {
      nextStageOrder: target,
      mode: current === target ? "idle" : "snap",
      isCatchingUp: false,
      pendingCatchUpCount: 0,
    };
  }

  return {
    nextStageOrder: Math.min(current + 1, target),
    mode: "step",
    isCatchingUp: true,
    pendingCatchUpCount: target - current,
  };
}

/**
 * Builds an always-visible 4-card cumulative biological summary for Stages 1-4
 * so key inputs, gene locus status, PAM hits, and validated gRNA counts stay visible
 * when focus advances to long-running Stage 5-8 ML steps.
 */
export function buildCumulativeStageSummaryCards(
  stagesData: PipelineStageRecordLike[] | undefined | null,
  projectData?: StudioProjectLike | null,
  candidateCount = 0
): CumulativeStageSummaryCard[] {
  const map = new Map<number, PipelineStageRecordLike>();
  for (const s of stagesData || []) {
    map.set(s.stageOrder, s);
  }

  const s0 = map.get(0);
  const s1 = map.get(1);
  const s2 = map.get(2);
  const s3 = map.get(3);

  const d0 = asRecord(s0?.outputData);
  const d1 = asRecord(s1?.outputData);
  const d2 = asRecord(s2?.outputData);
  const d3 = asRecord(s3?.outputData);

  const s0Status = s0?.status || "pending";
  const seqLen = d0.length ?? projectData?.targetSequence?.length;
  const targetLabel =
    typeof d0.gene === "string"
      ? d0.gene
      : d0.mode === "sequence"
        ? "DNA Sequence"
        : projectData?.targetGene || "Target";

  const s1Status = s1?.status || "pending";
  const s1Verified = d1.genomicCoordinatesVerified === true;

  const s2Status = s2?.status || "pending";
  const totalPam = typeof d2.totalPamCount === "number" ? d2.totalPamCount : null;
  const fwdPam = typeof d2.forwardCount === "number" ? d2.forwardCount : 0;
  const revPam = typeof d2.reverseCount === "number" ? d2.reverseCount : 0;

  const s3Status = s3?.status || "pending";
  const validGuides =
    typeof d3.candidateCount === "number"
      ? d3.candidateCount
      : s3Status === "complete"
        ? candidateCount
        : null;
  const initialGuides =
    typeof d3.initialCdsCandidates === "number" ? d3.initialCdsCandidates : validGuides;
  const rejJunction =
    typeof d3.rejectedExonJunctionCount === "number" ? d3.rejectedExonJunctionCount : 0;
  const rejAlign =
    typeof d3.rejectedAlignmentCount === "number" ? d3.rejectedAlignmentCount : 0;
  const rejTotal = rejJunction + rejAlign;

  return [
    {
      order: 0,
      badge: "01",
      title: "Input & Sanitization",
      metric:
        s0Status === "complete"
          ? seqLen
            ? `${targetLabel} (${seqLen} bp)`
            : String(targetLabel)
          : s0Status === "error"
            ? "Invalid Input"
            : s0Status === "running"
              ? "Parsing..."
              : "Pending",
      detail:
        s0Status === "complete"
          ? `${d0.organism || projectData?.organism || "Custom"} · ${String(d0.mode || projectData?.inputMode || "sequence").toUpperCase()}`
          : s0?.outputSummary || "Awaiting validation",
      status: s0Status,
      tone: s0Status === "error" ? "rose" : s0Status === "complete" ? "teal" : "default",
    },
    {
      order: 1,
      badge: "02",
      title: "Gene & Exon Map",
      metric:
        s1Status === "complete"
          ? s1Verified
            ? `${d1.exonCount ?? "?"} Exons Verified`
            : "Coords Unverified"
          : s1Status === "running"
            ? "Resolving..."
            : "Pending",
      detail:
        s1Status === "complete"
          ? String(d1.msuLocusId || d1.symbol || d1.locus || "Sequence-relative")
          : "MSU / RAP-DB / assembly lookup",
      status: s1Status,
      tone:
        s1Status === "error"
          ? "rose"
          : s1Status === "complete"
            ? s1Verified
              ? "teal"
              : "amber"
            : "default",
    },
    {
      order: 2,
      badge: "03",
      title: "Dual-Strand PAMs",
      metric:
        s2Status === "complete" && totalPam !== null
          ? `${totalPam} NGG Sites`
          : s2Status === "running"
            ? "Scanning..."
            : "Pending",
      detail:
        s2Status === "complete" && totalPam !== null
          ? `+${fwdPam} sense (+) / -${revPam} antisense (-)`
          : "5'-NGG-3' & 5'-CCN-3' motifs",
      status: s2Status,
      tone:
        s2Status === "error"
          ? "rose"
          : s2Status === "complete"
            ? totalPam === 0
              ? "amber"
              : "teal"
            : "default",
    },
    {
      order: 3,
      badge: "04",
      title: "gRNA Candidates",
      metric:
        s3Status === "complete" && validGuides !== null
          ? `${validGuides} Validated`
          : s3Status === "running"
            ? "Filtering..."
            : "Pending",
      detail:
        s3Status === "complete" && validGuides !== null
          ? rejTotal > 0 && initialGuides !== null
            ? `${initialGuides} scanned · ${rejTotal} rejected`
            : "0 exon-junction rejections"
          : "20-nt spacers & exon boundary check",
      status: s3Status,
      tone: s3Status === "error" ? "rose" : s3Status === "complete" ? "teal" : "default",
    },
  ];
}

/**
 * Builds the 8-step biological data-handoff summary strictly from persisted backend stage records.
 */
export function buildBiologicalHandoffSteps(
  stagesData: PipelineStageRecordLike[] | undefined | null,
  projectData?: StudioProjectLike | null,
  candidateCount = 0
): BiologicalHandoffStep[] {
  const map = new Map<number, PipelineStageRecordLike>();
  for (const s of stagesData || []) {
    map.set(s.stageOrder, s);
  }

  return STAGE_STUDIO_SPECS.map((spec) => {
    const rec = map.get(spec.order);
    const status = rec?.status || "pending";
    const statusLabel = formatStageStatusLabel(status, spec.key, rec?.outputData);
    const data = asRecord(rec?.outputData);

    let artifactLabel = "Awaiting";
    if (status === "running") {
      artifactLabel = "Processing...";
    } else if (status === "error") {
      artifactLabel = "Halted";
    } else if (status === "complete" || status === "partial") {
      switch (spec.order) {
        case 0: {
          const sym = typeof data.gene === "string" ? data.gene : data.mode === "sequence" ? "DNA Input" : projectData?.targetGene || "Parsed";
          const len = data.length || projectData?.targetSequence?.length;
          artifactLabel = len ? `${sym} (${len} bp)` : `${sym}`;
          break;
        }
        case 1: {
          const verified = data.genomicCoordinatesVerified === true;
          const exons = data.exonCount;
          artifactLabel = verified
            ? `${exons ?? "?"} exon(s) verified`
            : data.symbol
              ? `${data.symbol} (Unverified coords)`
              : "Locus mapped";
          break;
        }
        case 2: {
          const total = data.totalPamCount;
          artifactLabel = typeof total === "number" ? `${total} PAMs (+${data.forwardCount ?? 0}/-${data.reverseCount ?? 0})` : "Scanned";
          break;
        }
        case 3: {
          const kept = typeof data.candidateCount === "number" ? data.candidateCount : candidateCount;
          const rej = typeof data.rejectedExonJunctionCount === "number" ? data.rejectedExonJunctionCount : 0;
          artifactLabel = rej > 0 ? `${kept} valid (-${rej} junction)` : `${kept} guides`;
          break;
        }
        case 4: {
          const avgEns = data.averageEnsembleScore ?? data.averageMlScore;
          const deep = data.averageDeepSpCas9Score;
          if (status === "partial") {
            artifactLabel = `Partial ML (${avgEns && avgEns !== "N/A" ? `Ens ${avgEns}` : "subset"})`;
          } else {
            artifactLabel =
              avgEns && avgEns !== "N/A"
                ? `Ens ${avgEns}${deep && deep !== "N/A" ? ` · Deep ${deep}` : ""}`
                : "Heuristics only";
          }
          break;
        }
        case 5: {
          const raw = String(data.assessmentState || data.status || "").toUpperCase();
          if (raw === "FAILED" || status === "partial") {
            artifactLabel = "Alignment failed";
          } else if (raw === "ASSESSED" || raw === "ASSESSED_WITH_HITS") {
            artifactLabel = `${data.totalOffTargetSitesFound ?? 0} off-target hit(s)`;
          } else if (raw === "ASSESSED_ZERO_HITS") {
            artifactLabel = "0 hits (Assessed)";
          } else {
            artifactLabel = "UNASSESSED";
          }
          break;
        }
        case 6: {
          const isShap = data.isGenuineShap === true;
          const cnt = data.explainedCandidateCount;
          artifactLabel = isShap
            ? `TreeSHAP (${cnt ?? "?"} guides)`
            : status === "partial"
              ? "Partial / Rule fallback"
              : `Heuristic (${cnt ?? "?"} guides)`;
          break;
        }
        case 7: {
          const cnt = typeof data.candidatesCount === "number" ? data.candidatesCount : candidateCount;
          artifactLabel = `${cnt} ranked + PDF ready`;
          break;
        }
      }
    }

    return {
      order: spec.order,
      shortLabel: spec.shortLabel,
      artifactLabel,
      status,
      statusLabel,
    };
  });
}

function opStatusLabel(status: OperationStepStatus): StageOperationStep["statusLabel"] {
  switch (status) {
    case "running":
      return "Running";
    case "completed":
      return "Completed";
    case "warning":
      return "Warning";
    case "failed":
      return "Failed";
    case "pending":
    default:
      return "Pending";
  }
}

function makeOp(
  id: string,
  name: string,
  detail: string,
  status: OperationStepStatus,
  resultText?: string,
  instrumented = false
): StageOperationStep {
  return {
    id,
    name,
    detail,
    status,
    statusLabel: opStatusLabel(status),
    resultText,
    instrumented,
  };
}

/**
 * Builds truthful stage-level operational breakdowns from actual backend implementation
 * (dnaProcessor, genomicValidator, mlPredictor, predict_rf.py, predict_deepspcas9.py, stageHandlers).
 * Never fabricates per-operation intermediate telemetry before Phase 2 event streaming.
 */
export function buildStageOperations(
  stageOrder: number,
  byOrder: Map<number, PipelineStageRecordLike>,
  projectData: StudioProjectLike | null | undefined,
  candSummary: StageCandidateContextSummary
): StageOperationStep[] {
  const stage = byOrder.get(stageOrder);
  const display = getPipelineStageDisplayState(stage);
  const baseStatus: OperationStepStatus = display.isRunning
    ? "running"
    : display.isComplete
      ? "completed"
      : display.isPartial
        ? "warning"
        : display.isError
          ? "failed"
          : "pending";

  const d0 = asRecord(byOrder.get(0)?.outputData);
  const d1 = asRecord(byOrder.get(1)?.outputData);
  const d2 = asRecord(byOrder.get(2)?.outputData);
  const d3 = asRecord(byOrder.get(3)?.outputData);
  const d4 = asRecord(byOrder.get(4)?.outputData);
  const d5 = asRecord(byOrder.get(5)?.outputData);
  const d6 = asRecord(byOrder.get(6)?.outputData);
  const d7 = asRecord(byOrder.get(7)?.outputData);

  if (stageOrder === 0) {
    const mode = String(d0.mode || projectData?.inputMode || "sequence");
    const isSeq = mode === "sequence";
    return [
      makeOp(
        "s0_input",
        "Input Received",
        `Received ${mode.toUpperCase()} payload for target resolution.`,
        display.isError ? "completed" : baseStatus,
        projectData?.inputText ? `${projectData.inputText.length} chars` : undefined
      ),
      makeOp(
        "s0_validate",
        "Required Input Validation",
        isSeq
          ? "sanitizeDnaSequence(): strips FASTA headers/whitespace, enforces canonical A/C/G/T and >=23 nt length."
          : "Verifies non-empty gene symbol or biological research prompt.",
        display.isError ? "failed" : baseStatus,
        display.isError ? display.errorDetail || stage?.outputSummary || "Validation failed" : display.isComplete ? "Canonical DNA >=23 nt OK" : undefined
      ),
      makeOp(
        "s0_parse",
        "Biological Entity Parsing",
        isSeq
          ? "Extracts FASTA header label and locks SpCas9 NGG mode."
          : "Matches keyword/accession tokens to reference gene records & detects organism/genome.",
        display.isError ? "pending" : baseStatus,
        display.isComplete
          ? isSeq
            ? `Custom DNA (${d0.header || "raw input"})`
            : `${d0.gene || projectData?.targetGene || "Target"} · ${d0.organism || projectData?.organism || ""}`
          : undefined
      ),
      makeOp(
        "s0_summary",
        "Validated Target Summary",
        "Commits target sequence length & PAM scope for locus resolution.",
        display.isError ? "pending" : baseStatus,
        display.isComplete && d0.length ? `${d0.length} bp · SpCas9 (${d0.pam || d0.pamType || "NGG"})` : undefined
      ),
    ];
  }

  if (stageOrder === 1) {
    const verified = d1.genomicCoordinatesVerified === true;
    const hasIds = Boolean(d1.msuLocusId || d1.rapDbId || d1.ncbiGeneId);
    return [
      makeOp(
        "s1_accession",
        "Gene Accession Identification",
        "Resolves MSU Locus, RAP-DB, NCBI Entrez, RefSeq/GenBank & UniProt identifiers when mapped.",
        baseStatus,
        display.isComplete
          ? hasIds
            ? [d1.msuLocusId, d1.rapDbId, d1.ncbiGeneId].filter(Boolean).join(" · ")
            : `${d1.symbol || "Custom DNA"} (sequence-only)`
          : undefined
      ),
      makeOp(
        "s1_coord_val",
        "Reference & Coordinate Validation",
        "Attaches assembly metadata and suppresses fabricated linear CDS-to-genomic arithmetic.",
        display.isComplete && !verified ? "warning" : baseStatus,
        display.isComplete ? String(d1.locus || d1.coordinateSystem || "1-based sequence-relative") : undefined
      ),
      makeOp(
        "s1_chr_strand",
        "Chromosome & Strand Information",
        "Records verified chromosome identifier and sense (+)/antisense (-) gene strand when annotated.",
        display.isComplete && !verified ? "warning" : baseStatus,
        display.isComplete
          ? d1.chromosome
            ? `${d1.chromosome} (${d1.strand || "?"} strand)`
            : "Chromosomal locus unavailable"
          : undefined
      ),
      makeOp(
        "s1_exons",
        "Exon Boundary Verification",
        "Checks curated GFF3/Ensembl Plants exon-intron intervals against spliced CDS.",
        display.isComplete ? (verified ? "completed" : "warning") : baseStatus,
        display.isComplete
          ? verified
            ? `VERIFIED (${d1.exonCount ?? "?"} exon(s))`
            : "UNVERIFIED (exon map absent)"
          : undefined
      ),
    ];
  }

  if (stageOrder === 2) {
    const totalPam = typeof d2.totalPamCount === "number" ? d2.totalPamCount : null;
    const fwd = typeof d2.forwardCount === "number" ? d2.forwardCount : null;
    const rev = typeof d2.reverseCount === "number" ? d2.reverseCount : null;
    const spanText =
      candSummary.minPos && candSummary.maxPos
        ? `Persisted guide span ${candSummary.minPos}..${candSummary.maxPos}`
        : display.isComplete
          ? "Strand counts saved; positions mapped in Stage 4/5"
          : undefined;

    return [
      makeOp(
        "s2_fwd",
        "Forward Strand (+) NGG Scan",
        "findSpCas9PamSites(): scans sense strand windows seq[i+21..i+22] === 'GG' for 5'-[20nt]-[NGG]-3'.",
        baseStatus,
        fwd !== null ? `${fwd} sense (+) sites` : undefined
      ),
      makeOp(
        "s2_rev",
        "Reverse Strand (-) CCN Scan",
        "findSpCas9PamSites(): scans top-strand 5'-CCN-3' motifs and reverse-complements 20-nt protospacers.",
        baseStatus,
        rev !== null ? `${rev} antisense (-) sites` : undefined
      ),
      makeOp(
        "s2_counts",
        "Detected PAM Counts & Positional Summary",
        "Totals bidirectional SpCas9 NGG PAM detections prior to exon-junction filtering.",
        display.isComplete && totalPam === 0 ? "warning" : baseStatus,
        totalPam !== null
          ? `${totalPam} PAM sites (${fwd ?? 0} + / ${rev ?? 0} -)${spanText ? ` · ${spanText}` : ""}`
          : undefined
      ),
    ];
  }

  if (stageOrder === 3) {
    const initCnt = typeof d3.initialCdsCandidates === "number" ? d3.initialCdsCandidates : null;
    const keptCnt = typeof d3.candidateCount === "number" ? d3.candidateCount : candSummary.count;
    const rejJunc = typeof d3.rejectedExonJunctionCount === "number" ? d3.rejectedExonJunctionCount : 0;
    const rejAlign = typeof d3.rejectedAlignmentCount === "number" ? d3.rejectedAlignmentCount : 0;
    const verifiedCoords = d3.genomicCoordinatesVerified === true;

    return [
      makeOp(
        "s3_extract",
        "20-nt Spacer & 30-mer Context Extraction",
        "Extracts 20-nt protospacer + 4-nt 5' + 3-nt PAM + 3-nt 3' flanking context (plus genomic intron/UTR flanks when exon-mapped).",
        baseStatus,
        initCnt !== null ? `${initCnt} protospacers extracted` : undefined
      ),
      makeOp(
        "s3_heuristic",
        "Biological Features & Heuristic Score Calculation",
        "Computes 30 biophysical features (GC%, Poly-T, homopolymers, Tm) and deterministic 0-100 suitability heuristic -> finalRank.",
        baseStatus,
        display.isComplete ? `Scored ${initCnt ?? keptCnt} candidate pool` : undefined
      ),
      makeOp(
        "s3_exon_val",
        "Exon-Junction & Genomic Alignment Validation",
        verifiedCoords
          ? "validateCandidatesAgainstGenome(): rejects guides spanning exon-intron boundaries and verifies 23/23 nt reference match."
          : "markCandidatesWithUnverifiedCoordinates(): disables linear genomic mapping without exon annotations.",
        display.isComplete ? (verifiedCoords ? "completed" : "warning") : baseStatus,
        display.isComplete
          ? verifiedCoords
            ? `${rejJunc} junction rejected · ${rejAlign} mismatch`
            : "Skipped (UNVERIFIED coordinates)"
          : undefined
      ),
      makeOp(
        "s3_counts",
        "Accepted & Rejected Candidate Counts",
        "Finalizes candidate pool handed to Stage 5 ML efficiency prediction.",
        display.isComplete && keptCnt === 0 ? "warning" : baseStatus,
        display.isComplete
          ? `${keptCnt} accepted (${rejJunc + rejAlign} rejected)`
          : undefined
      ),
    ];
  }

  if (stageOrder === 4) {
    const totalGuides = typeof d4.candidateCount === "number" ? d4.candidateCount : candSummary.count;
    const eligible = typeof d4.eligible30merCount === "number" ? d4.eligible30merCount : null;
    const failed = (d4.failedModels && typeof d4.failedModels === "object" ? d4.failedModels : {}) as Record<string, string>;
    const deepTrack = asRecord(d4.deepSpCas9ResearchTrack);
    const ensTrack = asRecord(d4.azimuthInSilicoSurrogateEnsemble);

    const isPendingStage = !display.isHighlighted || display.status === "pending";
    const resolveModelOp = (
      id: string,
      name: string,
      detail: string,
      failKey: string,
      scoreVal: unknown,
      scaleLabel: string
    ): StageOperationStep => {
      if (display.isRunning || isPendingStage) {
        return makeOp(id, name, detail, display.isRunning ? "running" : "pending");
      }
      if (eligible === 0 && totalGuides > 0) {
        return makeOp(id, name, detail, "warning", "Skipped (no 30-mer context)");
      }
      if (failed[failKey]) {
        return makeOp(id, name, detail, "failed", `Failed: ${failed[failKey]}`);
      }
      if (display.isError) {
        return makeOp(id, name, detail, "failed", "Aborted / NULL persisted");
      }
      if (scoreVal && scoreVal !== "N/A") {
        return makeOp(id, name, detail, "completed", `Mean: ${scoreVal}${scaleLabel}`);
      }
      return makeOp(id, name, detail, totalGuides === 0 ? "completed" : "warning", totalGuides === 0 ? "0 candidates" : "NULL (missing prediction)");
    };

    const deepStatus: OperationStepStatus = (() => {
      if (display.isRunning || isPendingStage) return display.isRunning ? "running" : "pending";
      if (eligible === 0 && totalGuides > 0) return "warning";
      if (failed.deepSpCas9 || (deepTrack.status && deepTrack.status !== "success")) return "warning";
      if (display.isError) return "failed";
      if (d4.averageDeepSpCas9Score && d4.averageDeepSpCas9Score !== "N/A") return "completed";
      return totalGuides === 0 ? "completed" : "warning";
    })();

    const ensStatus: OperationStepStatus = (() => {
      if (display.isRunning || isPendingStage) return display.isRunning ? "running" : "pending";
      if (display.isError) return "failed";
      if (display.isPartial) return "warning";
      if (eligible === 0 && totalGuides > 0) return "warning";
      return "completed";
    })();

    return [
      makeOp(
        "s4_prep",
        "30-mer Validation & 128-Dim Feature Encoding",
        "Filters canonical 30-mer flanking windows (4+20+3+3 nt) and computes 128-feature vectors in extract_features().",
        display.isRunning
          ? "running"
          : display.isError
            ? "failed"
            : display.isComplete || display.isPartial
              ? eligible === 0 && totalGuides > 0
                ? "warning"
                : "completed"
              : "pending",
        eligible !== null ? `${eligible} / ${totalGuides} eligible 30-mers` : undefined
      ),
      resolveModelOp(
        "s4_rf",
        "Random Forest Inference (15% weight)",
        "Executes random_forest_efficiency_v1.joblib via predict_rf.py subprocess.",
        "randomForest",
        d4.averageRfScore,
        ""
      ),
      resolveModelOp(
        "s4_gbr",
        "Gradient Boosting Inference (35% weight)",
        "Executes xgboost_efficiency_v1.joblib (scikit-learn GBR) via predict_rf.py.",
        "xgboost",
        d4.averageXgbScore,
        ""
      ),
      resolveModelOp(
        "s4_lgb",
        "LightGBM Inference (50% weight)",
        "Executes lightgbm_efficiency_v1.joblib via predict_rf.py.",
        "lightgbm",
        d4.averageLgbScore,
        ""
      ),
      makeOp(
        "s4_ensemble",
        "Weighted Ensemble Calculation (0.50·LGB + 0.35·GBR + 0.15·RF)",
        "Computes Azimuth in-silico surrogate ensemble; dynamically renormalizes active weights if a subset fails.",
        ensStatus,
        d4.averageEnsembleScore && d4.averageEnsembleScore !== "N/A"
          ? `Ensemble Mean: ${d4.averageEnsembleScore} (${ensTrack.scoredCount ?? eligible ?? 0}/${totalGuides} scored)`
          : display.isPartial
            ? "Partial / subset active"
            : display.isError
              ? "Failed (no ensemble scores)"
              : undefined
      ),
      makeOp(
        "s4_deep",
        "DeepSpCas9 v2 Research Inference (HEK293T)",
        "Executes deepspcas9_cnn_v2.pt PyTorch CNN-BLSTM via predict_deepspcas9.py (auxiliary benchmark; does not alter finalRank).",
        deepStatus,
        failed.deepSpCas9
          ? `Warning: ${failed.deepSpCas9}`
          : d4.averageDeepSpCas9Score && d4.averageDeepSpCas9Score !== "N/A"
            ? `Mean: ${d4.averageDeepSpCas9Score} / 100 (${deepTrack.scoredCount ?? eligible ?? 0}/${totalGuides})`
            : deepTrack.status
              ? `Status: ${deepTrack.status}`
              : undefined
      ),
      makeOp(
        "s4_persist",
        "Candidate Prediction Persistence (MySQL)",
        "Batch-inserts grnaCandidates rows with 30 sequence features, scores & offTargetRisk='unassessed'.",
        display.isRunning
          ? "running"
          : display.isComplete || display.isPartial
            ? "completed"
            : display.isError
              ? "failed"
              : "pending",
        display.isComplete || display.isPartial ? `${totalGuides} candidate rows persisted` : undefined
      ),
    ];
  }

  if (stageOrder === 5) {
    const rawState = String(d5.assessmentState || d5.status || "").toUpperCase();
    const isAssessed =
      rawState === "ASSESSED" ||
      rawState === "ASSESSED_WITH_HITS" ||
      rawState === "ASSESSED_ZERO_HITS";
    const isFailed = rawState === "FAILED" || display.isPartial || display.isError;
    const alignStatus: OperationStepStatus = isFailed
      ? "failed"
      : isAssessed
        ? "completed"
        : display.isComplete
          ? "warning"
          : baseStatus;
    return [
      makeOp(
        "s5_index",
        "Whole-Genome Off-Target Alignment",
        "Searches configured worker or locally verified FASTA (both strands, NGG PAM, <=3 mismatches) and keeps unverified genomes UNASSESSED.",
        alignStatus,
        isAssessed
          ? `${rawState}: ${d5.totalOffTargetSitesFound ?? 0} site(s) across ${d5.candidatesEvaluated ?? 0} guides (${d5.engine || "Scanner"})`
          : isFailed
            ? `Failed: ${d5.errorDetails || display.errorDetail || "Execution error"}`
            : display.isComplete
              ? `UNASSESSED (${d5.referenceRequired || projectData?.genome || "index"} required)`
              : undefined
      ),
      makeOp(
        "s5_score",
        "CFD (Doench 2016) & MIT (Hsu 2013) Scoring",
        "Computes hit-level cleavage frequency (CFD), aggregate MIT specificity, and updates MySQL offTargetSites & grnaCandidates.",
        isAssessed ? "completed" : isFailed ? "failed" : display.isComplete ? "warning" : baseStatus,
        isAssessed
          ? `${d5.onTargetRecoveredCount ?? 0} on-target recovered · ${d5.totalOffTargetSitesFound ?? 0} off-target hits scored`
          : display.isComplete
            ? "Skipped (no genomic alignments)"
            : undefined
      ),
    ];
  }

  if (stageOrder === 6) {
    const isShap = d6.isGenuineShap === true;
    return [
      makeOp(
        "s6_attrib",
        isShap ? "shap.TreeExplainer Execution (LGB + GBR)" : "Deterministic Rule Attribution",
        isShap
          ? "predict_shap.py explains normalized LightGBM (50%) + GBR (35%) predictions; RF (15%) is excluded."
          : "Applies explicit physical sequence rules when 30-mer tree scores are unavailable.",
        display.isPartial ? "warning" : baseStatus,
        display.isComplete || display.isPartial
          ? `${d6.explainedCandidateCount ?? 0} / ${d6.totalCandidateCount ?? candSummary.count} candidates explained`
          : undefined
      ),
      makeOp(
        "s6_persist",
        "Attribution Persistence (MySQL shapResults)",
        "Stores top biological feature contributions with explicit attributionType metadata.",
        display.isPartial ? "warning" : baseStatus,
        display.isComplete || display.isPartial ? String(d6.attributionType || "persisted") : undefined
      ),
    ];
  }

  return [
    makeOp(
      "s7_synth",
      "Heuristic Rank & Auxiliary Index Synthesis",
      "Preserves heuristic finalRank order while compiling separate ML Ensemble & DeepSpCas9 comparisons.",
      baseStatus,
      display.isComplete ? `${d7.candidatesCount ?? candSummary.count} candidates ranked` : undefined
    ),
    makeOp(
      "s7_report",
      "Persisted Report Creation (MySQL)",
      "Writes executive summary, methodology, score comparisons & recommendations into reports table.",
      baseStatus,
      display.isComplete ? String(d7.reportTitle || "Report saved") : undefined
    ),
  ];
}

/**
 * Computes deterministic Run ID and derives honest Input -> Execution Method -> Output trace for any stage (0..7).
 */
export function buildStageExecutionTrace(
  stageOrder: number,
  stagesData: PipelineStageRecordLike[] | undefined | null,
  projectData?: StudioProjectLike | null,
  candidatesOrSummary: number | StageCandidateContextSummary = 0
): StageExecutionTrace {
  const candSummary: StageCandidateContextSummary =
    typeof candidatesOrSummary === "number"
      ? { count: candidatesOrSummary }
      : candidatesOrSummary;
  const candidateCount = candSummary.count;

  const spec = STAGE_STUDIO_SPECS[stageOrder] || STAGE_STUDIO_SPECS[0];
  const byOrder = new Map<number, PipelineStageRecordLike>();
  for (const s of stagesData || []) {
    byOrder.set(s.stageOrder, s);
  }

  const stage = byOrder.get(stageOrder);
  const display = getPipelineStageDisplayState(stage);
  const statusLabel = formatStageStatusLabel(display.status, spec.key, stage?.outputData);
  const isUnassessed = statusLabel === "Unassessed";
  const operations = buildStageOperations(stageOrder, byOrder, projectData, candSummary);

  const d0 = asRecord(byOrder.get(0)?.outputData);
  const d1 = asRecord(byOrder.get(1)?.outputData);
  const d2 = asRecord(byOrder.get(2)?.outputData);
  const d3 = asRecord(byOrder.get(3)?.outputData);
  const d4 = asRecord(byOrder.get(4)?.outputData);
  const d5 = asRecord(byOrder.get(5)?.outputData);
  const d6 = asRecord(byOrder.get(6)?.outputData);
  const d7 = asRecord(byOrder.get(7)?.outputData);

  const inputItems: StudioTraceItem[] = [];
  const outputItems: StudioTraceItem[] = [];
  const methodBullets: string[] = [];
  const alerts: StageExecutionTrace["alerts"] = [];
  let rejectedPreview: StageExecutionTrace["rejectedPreview"] = [];

  // Build authentic per-stage Input -> Method -> Output descriptors
  if (stageOrder === 0) {
    inputItems.push(
      { label: "Input Mode", value: String(projectData?.inputMode || d0.mode || "sequence").toUpperCase() },
      {
        label: "Submitted Target",
        value: truncateSequencePreview(projectData?.inputText || projectData?.targetGene || projectData?.targetSequence),
        tone: "mono",
      },
      {
        label: "Configured Organism",
        value: `${projectData?.organism || d0.organism || "Pending"} (${projectData?.genome || d0.genome || "—"})`,
      }
    );
    methodBullets.push(
      "Deterministic nucleotide sanitizer rejects degenerate IUPAC symbols outside A, C, G, T.",
      "NLP/Gene mode resolves curated target records (e.g., OsbZIP23, OsDREB1A, TP53) without inventing pathways."
    );
    if (display.isComplete) {
      outputItems.push(
        { label: "Resolved Species", value: `${d0.organism || projectData?.organism || "Custom"} (${d0.genome || projectData?.genome || "seq"})` },
        { label: "Sequence Length", value: `${d0.length ?? projectData?.targetSequence?.length ?? "—"} bp`, tone: "mono" },
        { label: "PAM Target", value: `SpCas9 (${d0.pam || d0.pamType || "NGG"})`, tone: "teal" }
      );
      if (d0.geneDetails?.msuLocusId) {
        outputItems.push({ label: "Matched Accession", value: `${d0.geneDetails.msuLocusId}${d0.geneDetails.rapDbId ? ` · ${d0.geneDetails.rapDbId}` : ""}`, tone: "mono" });
      }
    }
  } else if (stageOrder === 1) {
    const len = d0.length ?? projectData?.targetSequence?.length;
    inputItems.push(
      { label: "Validated Target", value: String(d0.gene || d0.header || projectData?.targetGene || "Custom DNA") },
      { label: "Sanitized Sequence", value: len ? `${len} bp canonical DNA` : "Awaiting Stage 1", tone: "mono" }
    );
    methodBullets.push(
      "Matches MSU / RAP-DB / NCBI / Ensembl identifiers and attaches verified exon boundaries when available.",
      "Disables linear CDS-to-genomic arithmetic for targets lacking curated exon coordinates."
    );
    if (display.isComplete) {
      const verified = d1.genomicCoordinatesVerified === true;
      outputItems.push(
        { label: "Symbol", value: String(d1.symbol || "Target") },
        { label: "Assembly / Locus", value: String(d1.locus || "Sequence-relative"), tone: "mono" },
        {
          label: "Exon Coord Status",
          value: verified ? `Verified (${d1.exonCount ?? "?"} exons)` : "UNVERIFIED (No exon map)",
          tone: verified ? "teal" : "amber",
        }
      );
      if (!verified) {
        alerts.push({
          level: "amber",
          title: "Genomic Coordinates Unverified",
          detail:
            "Exon boundary / chromosomal reference annotations are absent for this target. Coordinates remain strictly 1-based sequence-relative and are never fabricated.",
        });
      }
    }
  } else if (stageOrder === 2) {
    const seqLen = d1.sequenceLength ?? d0.length ?? projectData?.targetSequence?.length;
    inputItems.push(
      { label: "Target Sequence", value: seqLen ? `${seqLen} bp canonical DNA` : "Awaiting Gene ID", tone: "mono" },
      { label: "Motif Rule", value: "5'-NGG-3' (SpCas9) on + and - strands" }
    );
    methodBullets.push(
      "Forward strand scans every [20nt spacer][NGG] window in 5' -> 3' orientation.",
      "Reverse strand scans 5'-CCN-3' motifs and extracts the reverse-complement 20-nt protospacer."
    );
    if (display.isComplete) {
      outputItems.push(
        { label: "Total PAM Hits", value: `${d2.totalPamCount ?? 0} motifs`, tone: "teal" },
        { label: "Strand Split", value: `+${d2.forwardCount ?? 0} sense / -${d2.reverseCount ?? 0} antisense`, tone: "mono" }
      );
      if (d2.totalPamCount === 0) {
        alerts.push({
          level: "amber",
          title: "Zero Canonical NGG PAM Sites",
          detail: "No SpCas9 PAM motifs exist in the input sequence. TargetX produces zero fabricated guides.",
        });
      }
    }
  } else if (stageOrder === 3) {
    inputItems.push(
      { label: "Raw PAM Sites", value: typeof d2.totalPamCount === "number" ? `${d2.totalPamCount} sites` : "Awaiting PAM scan" },
      {
        label: "Reference Annotation",
        value: d1.genomicCoordinatesVerified === true ? `${d1.exonCount ?? "?"} verified exons (${d1.assembly || "ref"})` : "Sequence-relative only",
      }
    );
    methodBullets.push(
      "Extracts 20-nt spacers + 30-mer flanking context (4nt + 20nt + NGG + 3nt) and assigns Heuristic Quality Score (0-100) -> finalRank.",
      "When verified exons are attached, validates each guide against genomic DNA and rejects guides spanning exon-intron junctions."
    );
    if (display.isComplete) {
      const rejJunc = Number(d3.rejectedExonJunctionCount ?? 0);
      const rejAlign = Number(d3.rejectedAlignmentCount ?? 0);
      const kept = Number(d3.candidateCount ?? candidateCount);
      outputItems.push(
        { label: "Candidates Kept", value: `${kept} guides`, tone: "teal" },
        { label: "Exon-Junction Rejected", value: `${rejJunc} excluded`, tone: rejJunc > 0 ? "amber" : "default" },
        { label: "Coord Verification", value: d3.genomicCoordinatesVerified ? "Verified Exonic" : "UNVERIFIED", tone: d3.genomicCoordinatesVerified ? "teal" : "amber" }
      );
      if (rejAlign > 0) {
        outputItems.push({ label: "Alignment Mismatches", value: `${rejAlign} excluded`, tone: "amber" });
      }
      if (Array.isArray(d3.rejectedCandidates)) {
        rejectedPreview = (d3.rejectedCandidates as Array<Record<string, any>>).slice(0, 4).map((r) => ({
          guideName: r.guideName || r.guideSequence?.slice(0, 12) || "Candidate",
          reason: r.reason || "Exon-intron junction overlap",
          exonSpan: r.exonSpan || undefined,
        }));
      }
    }
  } else if (stageOrder === 4) {
    const totalGuides = typeof d3.candidateCount === "number" ? d3.candidateCount : candidateCount;
    const eligible = d4.eligible30merCount;
    inputItems.push(
      { label: "Validated Guides", value: `${totalGuides} candidates` },
      { label: "Eligible 30-mer Windows", value: typeof eligible === "number" ? `${eligible} with 4+20+3+3 context` : "Requires full 30-nt context" }
    );
    methodBullets.push(
      "Azimuth Surrogate Ensemble: 50% LightGBM + 35% GradientBoosting + 15% RandomForest executed on 30-mer sequence features.",
      "DeepSpCas9 v2 Surrogate: HEK293T-trained PyTorch/TF CNN-BLSTM executed independently without modifying finalRank."
    );
    if (display.isComplete || display.isPartial) {
      outputItems.push(
        { label: "Ensemble Mean", value: String(d4.averageEnsembleScore ?? d4.averageMlScore ?? "N/A"), tone: "teal" },
        {
          label: "Model Means (RF / GBR / LGB)",
          value: `${d4.averageRfScore ?? "N/A"} / ${d4.averageXgbScore ?? "N/A"} / ${d4.averageLgbScore ?? "N/A"}`,
          tone: "mono",
        },
        { label: "DeepSpCas9 v2 (HEK293T)", value: d4.averageDeepSpCas9Score && d4.averageDeepSpCas9Score !== "N/A" ? `${d4.averageDeepSpCas9Score} / 100` : "N/A", tone: "mono" },
        { label: "Heuristic Mean", value: `${d4.averageHeuristicScore ?? "N/A"} / 100` }
      );
      if (display.isPartial) {
        alerts.push({
          level: "amber",
          title: `Partial Model Completion (${display.failedModels.map(([k]) => k).join(", ") || "subset failed"})`,
          detail: display.errorDetail || "One or more ML subprocesses failed; missing model predictions are preserved as NULL with no heuristic fallback.",
        });
      }
    }
  } else if (stageOrder === 5) {
    const genomeReq = d5.referenceRequired || d1.assembly || projectData?.genome || "Target Genome";
    const rawState = String(d5.assessmentState || d5.status || "").toUpperCase();
    const isAssessed =
      rawState === "ASSESSED" ||
      rawState === "ASSESSED_WITH_HITS" ||
      rawState === "ASSESSED_ZERO_HITS";
    const isFailed = rawState === "FAILED" || display.isPartial || display.isError;
    inputItems.push(
      { label: "Candidate Spacers", value: `${d5.candidatesEvaluated ?? d4.candidateCount ?? d3.candidateCount ?? candidateCount} spacers` },
      { label: "Required Reference Index", value: String(genomeReq), tone: "mono" },
      { label: "Search Config", value: `${d5.pamRule || "NGG"} PAM · <= ${d5.maxMismatches ?? 3} mismatches`, tone: "mono" }
    );
    methodBullets.push(
      "Routes to Idea B remote off-target worker if configured, or Idea A streaming low-memory (<20 MB RAM) genome scanner over SHA-256 verified local FASTA.",
      "Excludes verified on-target locus, scores genuine hits with CFD (Doench 2016) + MIT (Hsu 2013), and enforces UNASSESSED/FAILED guards when unavailable."
    );
    if (isAssessed) {
      const hitsCount = Number(d5.totalOffTargetSitesFound ?? 0);
      outputItems.push(
        {
          label: "Off-Target Status",
          value: hitsCount > 0 ? "ASSESSED — HITS DETECTED" : "ASSESSED — 0 HITS FOUND",
          tone: "teal",
        },
        { label: "Detected Off-Target Sites", value: `${hitsCount} sites`, tone: "mono" },
        { label: "On-Target Recovered", value: `${d5.onTargetRecoveredCount ?? 0} / ${d5.candidatesEvaluated ?? candidateCount}`, tone: "mono" },
        { label: "Alignment Engine", value: String(d5.engine || "Streaming Scanner") }
      );
    } else if (isFailed) {
      outputItems.push(
        { label: "Off-Target Status", value: "FAILED", tone: "rose" },
        { label: "Failure Reason", value: String(d5.errorDetails || display.errorDetail || "Engine error") }
      );
      alerts.push({
        level: "rose",
        title: "Off-Target Alignment Failed",
        detail: String(d5.errorDetails || display.errorDetail || "Worker or scanner execution failed."),
      });
    } else if (display.isComplete) {
      outputItems.push(
        { label: "Off-Target Status", value: "UNASSESSED", tone: "amber" },
        { label: "Detected Off-Target Sites", value: "Not searched (Reference unavailable)", tone: "mono" }
      );
      alerts.push({
        level: "amber",
        title: "Whole-Genome Off-Target Alignment Not Run",
        detail: `No off-target worker or indexed FASTA is attached for ${genomeReq}. Off-target specificity remains unassessed.`,
      });
    }
  } else if (stageOrder === 6) {
    const scoredCnt = d4.azimuthInSilicoSurrogateEnsemble?.scoredCount ?? d4.eligible30merCount ?? "—";
    inputItems.push(
      { label: "ML Scored Candidates", value: `${scoredCnt} candidates` },
      { label: "Booster Subset", value: "LightGBM (50%) + GBR (35%)" }
    );
    methodBullets.push(
      "Computes additive TreeSHAP feature attributions (shap.TreeExplainer) over normalized LightGBM + GBR weights (50:35).",
      "Random Forest (15% ensemble weight) is explicitly excluded from TreeSHAP scope; heuristic rules used only if 30-mer tree scores are absent."
    );
    if (display.isComplete || display.isPartial) {
      const isShap = d6.isGenuineShap === true;
      outputItems.push(
        { label: "Attribution Engine", value: isShap ? "Genuine TreeSHAP (LGB+GBR)" : "Heuristic Sequence Rules", tone: isShap ? "teal" : "amber" },
        { label: "Explained Guides", value: `${d6.explainedCandidateCount ?? 0} / ${d6.totalCandidateCount ?? candidateCount}` },
        { label: "RF 15% Scope", value: isShap ? "Excluded (Disclosed)" : "N/A (Heuristic mode)", tone: "amber" }
      );
      if (display.isPartial) {
        alerts.push({
          level: "amber",
          title: "Partial Explainability Coverage",
          detail: display.errorDetail || "TreeSHAP explanation partially available or fell back to deterministic rules for uncovered guides.",
        });
      }
    }
  } else if (stageOrder === 7) {
    const cnt = d7.candidatesCount ?? d3.candidateCount ?? candidateCount;
    inputItems.push(
      { label: "Ranked Guides", value: `${cnt} guides (by Heuristic Score)` },
      { label: "Attribution Method", value: d6.isGenuineShap ? "TreeSHAP (LGB+GBR)" : "Heuristic / Unavailable" },
      {
        label: "Off-Target Flag",
        value:
          String(d5.assessmentState || d5.status || "unassessed").toUpperCase(),
        tone:
          String(d5.status || "").toLowerCase() === "assessed"
            ? "teal"
            : String(d5.status || "").toLowerCase() === "failed"
              ? "rose"
              : "amber",
      }
    );
    methodBullets.push(
      "Orders candidates by primary Heuristic Suitability (0-100, coordinate tie-break) without re-ranking by mammalian ML surrogates.",
      "Compiles separate top-5 tables (Heuristic, Azimuth Ensemble, DeepSpCas9 v2) and saves the report JSON payload to MySQL."
    );
    if (display.isComplete) {
      outputItems.push(
        { label: "Report Title", value: String(d7.reportTitle || "TargetX Research Report") },
        { label: "Evaluated Guides", value: `${cnt} saved to MySQL`, tone: "teal" },
        { label: "Export Ready", value: "Dashboard & PDF synchronized" }
      );
    }
  }

  if (display.isError) {
    alerts.push({
      level: "rose",
      title: `Stage ${stageOrder + 1} Execution Failed`,
      detail: display.errorDetail || stage?.outputSummary || "Backend execution aborted at this stage.",
    });
  }

  return {
    order: stageOrder,
    spec,
    status: display.status,
    statusLabel,
    isRunning: display.isRunning,
    isComplete: display.isComplete,
    isPartial: display.isPartial,
    isError: display.isError,
    isUnassessed,
    startedAtLabel: formatStageTimestamp(stage?.startedAt),
    completedAtLabel: formatStageTimestamp(stage?.completedAt),
    durationLabel: formatStageDuration(stage?.startedAt, stage?.completedAt),
    backendSummary: stage?.outputSummary || null,
    errorDetail: display.errorDetail,
    inputItems,
    methodSummary: spec.methodBasis,
    methodBullets,
    outputItems,
    rejectedPreview,
    alerts,
    operations,
    hasGranularOperationTracking: false,
    observabilityNote: spec.observabilityScope,
    rawOutputData: (stage?.outputData as Record<string, unknown> | null) || null,
  };
}
