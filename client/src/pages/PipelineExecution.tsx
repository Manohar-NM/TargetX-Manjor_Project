/*
 * Screen Two — TargetX Scientific Execution Studio (/pipeline/execution)
 * Dedicated live execution environment driven by persisted MySQL pipelineStages & projects state.
 * Preserves run continuity across browser refresh and never auto-redirects on completion.
 */
import { useState, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation } from "wouter";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import { Badge } from "@/components/ui/badge";
import { useProject } from "@/contexts/ProjectContext";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import {
  derivePipelineProgressSummary,
  formatStageDuration,
  formatStageStatusLabel,
  getPipelineStageDisplayState,
} from "@/lib/phase1DisplayHelpers";
import {
  buildBiologicalHandoffSteps,
  buildCumulativeStageSummaryCards,
  buildStageExecutionTrace,
  computeCatchUpStageTransition,
  formatProjectRunId,
  resolveRequestedProjectId,
  selectAutoFocusStageOrder,
  type StageOperationStep,
} from "@/lib/executionStudioHelpers";
import { subscribeProjectPipelineStream, type StreamedStagePayload } from "@/lib/pipelineStream";
import { trpc } from "@/lib/trpc";
import {
  Brain,
  Dna,
  Target,
  Flask,
  ChartBar,
  ShieldCheck,
  Sparkle,
  FileText,
  CheckCircle,
  CircleNotch,
  ArrowClockwise,
  DownloadSimple,
  Copy,
  ArrowRight,
  ArrowLeft,
  WarningCircle,
  ArrowSquareOut,
  CaretDown,
  CaretUp,
  Clock,
  Eye,
} from "@phosphor-icons/react";
import { toast } from "sonner";

const stageConfigs = [
  { id: 0, key: "ai_understanding", icon: Brain, label: "AI Parsing" },
  { id: 1, key: "gene_id", icon: Dna, label: "Gene ID" },
  { id: 2, key: "pam_detection", icon: Target, label: "PAM Scan" },
  { id: 3, key: "grna_generation", icon: Flask, label: "gRNA Pool" },
  { id: 4, key: "efficiency", icon: ChartBar, label: "Efficiency" },
  { id: 5, key: "offtarget", icon: ShieldCheck, label: "Off-target" },
  { id: 6, key: "explainability", icon: Sparkle, label: "Attribution" },
  { id: 7, key: "ranking", icon: FileText, label: "Report" },
];

export default function PipelineExecution({ params }: { params?: { projectId?: string } }) {
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();

  const resolvedProjectId = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return resolveRequestedProjectId(search, params?.projectId, activeProjectId);
  }, [params?.projectId, activeProjectId]);

  const [selectedStageOrder, setSelectedStageOrder] = useState<number>(0);
  const [followLiveStage, setFollowLiveStage] = useState<boolean>(true);
  const [workspaceExpanded, setWorkspaceExpanded] = useState<boolean>(true);
  const [showRawPayload, setShowRawPayload] = useState<boolean>(false);
  const [completionNotifiedId, setCompletionNotifiedId] = useState<number | null>(null);
  const [hasObservedLiveRun, setHasObservedLiveRun] = useState<boolean>(false);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [liveSubstageMap, setLiveSubstageMap] = useState<
    Record<string, { status: StageOperationStep["status"]; resultText?: string }>
  >({});
  const utils = trpc.useUtils();
  const prevStatusRef = useRef<string | null>(null);
  const studioRef = useRef<HTMLDivElement | null>(null);

  // Sync URL/context project ID & reset live-tracking flags cleanly on project switch
  useEffect(() => {
    prevStatusRef.current = null;
    setSelectedStageOrder(0);
    setFollowLiveStage(true);
    setHasObservedLiveRun(false);
    setSseConnected(false);
    setLiveSubstageMap({});
  }, [resolvedProjectId]);

  useEffect(() => {
    if (resolvedProjectId && resolvedProjectId !== activeProjectId) {
      setActiveProjectId(resolvedProjectId);
    }
  }, [resolvedProjectId, activeProjectId, setActiveProjectId]);

  const projectQuery = trpc.projects.get.useQuery(
    { projectId: resolvedProjectId! },
    {
      enabled: resolvedProjectId !== null,
      retry: 1,
      refetchInterval: (query) =>
        query.state.data?.status === "running" ? (sseConnected ? 2500 : 750) : false,
    }
  );

  const stagesQuery = trpc.pipeline.getStages.useQuery(
    { projectId: resolvedProjectId! },
    {
      enabled: resolvedProjectId !== null,
      refetchInterval: (query) => {
        const rows = query.state.data;
        const anyRunning = Array.isArray(rows) && rows.some((s) => s.status === "running");
        if (projectQuery.data?.status === "running" || anyRunning) {
          return sseConnected ? 2500 : 600;
        }
        return false;
      },
    }
  );

  const progressSummary = useMemo(
    () =>
      derivePipelineProgressSummary(
        stagesQuery.data as any,
        projectQuery.data?.status,
        stageConfigs.length
      ),
    [stagesQuery.data, projectQuery.data?.status]
  );

  const isRunning = progressSummary.overallStatus === "running";
  const isTerminalDone =
    progressSummary.overallStatus === "complete" || progressSummary.overallStatus === "partial";

  // Live authenticated SSE push stream: eliminates waiting for poll cycles & updates stages immediately
  useEffect(() => {
    if (!resolvedProjectId || isTerminalDone || progressSummary.overallStatus === "error") {
      return;
    }

    const hydrateStage = (s: StreamedStagePayload) => ({
      id: s.id,
      projectId: s.projectId,
      stageName: s.stageName as any,
      stageOrder: s.stageOrder,
      status: s.status,
      inputSummary: null,
      outputSummary: s.outputSummary,
      outputData: s.outputData as any,
      startedAt: s.startedAt ? new Date(s.startedAt) : null,
      completedAt: s.completedAt ? new Date(s.completedAt) : null,
      error: s.error,
    });

    const unsubscribe = subscribeProjectPipelineStream(resolvedProjectId, {
      onConnect: () => setSseConnected(true),
      onDisconnect: () => setSseConnected(false),
      onEvent: (event) => {
        if (event.type === "snapshot") {
          utils.pipeline.getStages.setData(
            { projectId: resolvedProjectId },
            event.stages.map(hydrateStage) as any
          );
          utils.projects.get.setData({ projectId: resolvedProjectId }, (prev) =>
            prev ? { ...prev, status: event.projectStatus as any } : prev
          );
          if (event.projectStatus === "running") {
            setHasObservedLiveRun(true);
          }
          return;
        }

        if (event.type === "stage_update") {
          const nextRow = hydrateStage(event.stage);
          utils.pipeline.getStages.setData({ projectId: resolvedProjectId }, (prev) => {
            const list = Array.isArray(prev) ? [...prev] : [];
            const idx = list.findIndex((row) => row.stageOrder === nextRow.stageOrder);
            if (idx >= 0) {
              list[idx] = { ...list[idx], ...nextRow };
            } else {
              list.push(nextRow as any);
              list.sort((a, b) => a.stageOrder - b.stageOrder);
            }
            return list as any;
          });
          return;
        }

        if (event.type === "substage_update") {
          const key = `${event.stageOrder}:${event.operationId}`;
          setLiveSubstageMap((prev) => ({
            ...prev,
            [key]: { status: event.status, resultText: event.resultText },
          }));
          return;
        }

        if (event.type === "project_status") {
          setLiveSubstageMap({});
          const mappedStatus = event.status === "partial" ? "complete" : event.status;
          utils.projects.get.setData({ projectId: resolvedProjectId }, (prev) =>
            prev ? { ...prev, status: mappedStatus as any } : prev
          );
          if (event.status === "complete" || event.status === "partial") {
            void Promise.all([
              utils.projects.get.invalidate({ projectId: resolvedProjectId }),
              utils.pipeline.getStages.invalidate({ projectId: resolvedProjectId }),
              utils.candidates.list.prefetch({
                projectId: resolvedProjectId,
                sortBy: "finalRank",
                sortOrder: "asc",
                limit: 500,
              }),
              utils.reports.get.prefetch({ projectId: resolvedProjectId }),
              utils.shap.summary.prefetch({ projectId: resolvedProjectId }),
            ]);
          } else if (event.status === "error") {
            void Promise.all([
              utils.projects.get.invalidate({ projectId: resolvedProjectId }),
              utils.pipeline.getStages.invalidate({ projectId: resolvedProjectId }),
            ]);
          }
        }
      },
    });

    return () => {
      unsubscribe();
      setSseConnected(false);
    };
  }, [resolvedProjectId, isTerminalDone, progressSummary.overallStatus, utils]);

  const { data: candidates = [], refetch: refetchCandidates } = trpc.candidates.list.useQuery(
    { projectId: resolvedProjectId!, sortBy: "finalRank", sortOrder: "asc", limit: 500 },
    {
      enabled: resolvedProjectId !== null && (isRunning || isTerminalDone),
      refetchInterval: isRunning ? 1500 : false,
    }
  );

  const { data: reportData, refetch: refetchReport } = trpc.reports.get.useQuery(
    { projectId: resolvedProjectId! },
    {
      enabled: resolvedProjectId !== null && isTerminalDone,
    }
  );

  const { data: shapSummaryData = [] } = trpc.shap.summary.useQuery(
    { projectId: resolvedProjectId! },
    {
      enabled: resolvedProjectId !== null && isTerminalDone,
    }
  );

  // Emit completion / failure toast strictly on genuine running -> terminal transition
  useEffect(() => {
    if (!resolvedProjectId) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = progressSummary.overallStatus;

    if (prev === "running" && isTerminalDone && completionNotifiedId !== resolvedProjectId) {
      setCompletionNotifiedId(resolvedProjectId);
      void Promise.all([refetchCandidates(), refetchReport()]).then(([candsRes]) => {
        const count = candsRes.data?.length ?? candidates.length;
        if (progressSummary.overallStatus === "partial") {
          toast.warning(`Execution completed with partial warnings (${count} candidates).`);
        } else {
          toast.success(
            count > 0
              ? `Pipeline execution complete — ${count} gRNA candidates ready.`
              : "Pipeline execution complete (0 SpCas9 PAM sites detected)."
          );
        }
      });
    } else if (prev === "running" && progressSummary.overallStatus === "error") {
      toast.error(`Execution stopped: ${progressSummary.lastError || "Backend error"}`);
    }
  }, [
    resolvedProjectId,
    progressSummary.overallStatus,
    progressSummary.lastError,
    isTerminalDone,
    completionNotifiedId,
    candidates.length,
    refetchCandidates,
    refetchReport,
  ]);

  const stageMap = useMemo(() => {
    const map = new Map<number, NonNullable<typeof stagesQuery.data>[number]>();
    if (stagesQuery.data) {
      for (const s of stagesQuery.data) {
        map.set(s.stageOrder, s);
      }
    }
    return map;
  }, [stagesQuery.data]);

  const autoFocusOrder = useMemo(
    () => selectAutoFocusStageOrder(stagesQuery.data as any, progressSummary.overallStatus),
    [stagesQuery.data, progressSummary.overallStatus]
  );

  useEffect(() => {
    if (progressSummary.overallStatus === "running") {
      setHasObservedLiveRun(true);
    }
  }, [progressSummary.overallStatus]);

  const catchUpTransition = useMemo(
    () =>
      computeCatchUpStageTransition({
        currentOrder: selectedStageOrder,
        targetOrder: autoFocusOrder,
        overallStatus: progressSummary.overallStatus,
        followLiveStage,
        hasObservedLiveRun,
      }),
    [selectedStageOrder, autoFocusOrder, progressSummary.overallStatus, followLiveStage, hasObservedLiveRun]
  );

  useEffect(() => {
    if (catchUpTransition.mode === "snap") {
      setSelectedStageOrder(catchUpTransition.nextStageOrder);
      return;
    }
    if (catchUpTransition.mode === "step") {
      const timer = window.setTimeout(() => {
        setSelectedStageOrder(catchUpTransition.nextStageOrder);
      }, 650);
      return () => window.clearTimeout(timer);
    }
  }, [catchUpTransition]);

  const handoffSteps = useMemo(
    () =>
      buildBiologicalHandoffSteps(
        stagesQuery.data as any,
        projectQuery.data as any,
        candidates.length
      ),
    [stagesQuery.data, projectQuery.data, candidates.length]
  );

  const cumulativeSummaryCards = useMemo(
    () =>
      buildCumulativeStageSummaryCards(
        stagesQuery.data as any,
        projectQuery.data as any,
        candidates.length
      ),
    [stagesQuery.data, projectQuery.data, candidates.length]
  );

  const candidateContextSummary = useMemo(() => {
    const positions = candidates
      .flatMap((c) => [c.startPosition, c.endPosition])
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return {
      count: candidates.length,
      minPos: positions.length > 0 ? Math.min(...positions) : null,
      maxPos: positions.length > 0 ? Math.max(...positions) : null,
    };
  }, [candidates]);

  const selectedStageTrace = useMemo(
    () =>
      buildStageExecutionTrace(
        selectedStageOrder,
        stagesQuery.data as any,
        projectQuery.data as any,
        candidateContextSummary
      ),
    [selectedStageOrder, stagesQuery.data, projectQuery.data, candidateContextSummary]
  );

  const runId = useMemo(
    () => formatProjectRunId(projectQuery.data as any, resolvedProjectId),
    [projectQuery.data, resolvedProjectId]
  );

  const stage1 = stageMap.get(1);
  const stage3 = stageMap.get(3);
  const stage3State = getPipelineStageDisplayState(stage3);
  const partialStages = (stagesQuery.data || []).filter((s) => s.status === "partial");

  const goToResults = () => {
    if (resolvedProjectId) {
      setActiveProjectId(resolvedProjectId);
      setLocation(`/results?projectId=${resolvedProjectId}`);
    } else {
      setLocation("/results");
    }
  };

  const downloadReport = () => {
    try {
      const proj = projectQuery.data;
      const formatted = candidates.map((c, i) => {
        const effScore =
          c.ensembleScore ??
          (c.randomForestScore !== null && c.randomForestScore !== undefined
            ? c.randomForestScore
            : null);
        const heur = (c as any).heuristicScore ?? calculateGrnaHeuristicScore(c.guideSequence);
        return {
          rank: c.finalRank || i + 1,
          id: c.guideName,
          sequence: c.guideSequence,
          pam: c.pamSequence || "NGG",
          strand: c.strand || "+",
          start: c.startPosition ?? undefined,
          end: c.endPosition ?? undefined,
          gc: Math.round((c.gcContent || 0) * 100),
          heuristicScore: heur,
          efficiency: effScore,
          risk: (c.offTargetRisk || "unassessed").toLowerCase(),
          score: heur,
          deepSpCas9Score: c.deepSpCas9Score,
        };
      });

      const resolvedLocus = (stage1?.outputData as any)?.locus as string | undefined;
      const stage3Verified = stage3State.genomicCoordinatesVerified;
      const seqLen = proj?.targetSequence?.length;
      const coordStr =
        stage3Verified === false
          ? `Sequence-Relative 1..${seqLen || "N"} bp (Genomic Coordinates Unverified)`
          : resolvedLocus || (seqLen ? `Locus 1..${seqLen} bp` : undefined);

      generateTargetXPdfReport({
        reportTitle:
          reportData?.reportTitle ||
          `TargetX Analysis Pipeline Report — Project #${resolvedProjectId}`,
        goal: proj?.inputText || proj?.description || undefined,
        targetGene:
          proj?.targetGene ||
          (proj?.inputMode === "sequence"
            ? "Custom Sequence (No designated locus)"
            : proj?.name || "Target Locus"),
        organism: proj?.organism || "Homo sapiens",
        genome: proj?.genome || "hg38",
        coordinates: coordStr,
        chromosome: stage3Verified === false ? undefined : candidates[0]?.chromosome || undefined,
        pamType: proj?.pamType ? `SpCas9 (5'-${proj.pamType}-3')` : "SpCas9 (5'-NGG-3')",
        executiveSummary: reportData?.executiveSummary || undefined,
        recommendations: reportData?.recommendations || undefined,
        reportResults: (reportData?.results as Record<string, any> | null) || null,
        shapSummary: (shapSummaryData as any[]) || [],
        genomicCoordinatesVerified: stage3Verified ?? undefined,
        candidates: formatted.slice(0, 10),
      });
      toast.success("TargetX CRISPR Research PDF Report downloaded!");
    } catch (err) {
      console.error("PDF download error:", err);
      toast.error("Failed to generate PDF report.");
    }
  };

  const copyData = () => {
    if (candidates.length === 0) {
      toast.info("No candidates generated yet to copy.");
      return;
    }
    navigator.clipboard.writeText(JSON.stringify(candidates, null, 2));
    toast.success(`Copied ${candidates.length} candidates to clipboard!`);
  };

  return (
    <div className="flex min-h-[100dvh] circuit-bg">
      <Sidebar />

      <main className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <TopBar
          title="Scientific Execution Studio"
          subtitle={
            projectQuery.data
              ? `${projectQuery.data.name}${runId ? ` · Run ${runId}` : ""}`
              : resolvedProjectId
              ? `Execution Run · Project #${resolvedProjectId}`
              : "Live Pipeline Execution"
          }
          pipelineStage={
            progressSummary.overallStatus === "running"
              ? `Stage ${Math.min(Math.max(progressSummary.activeStageOrder + 1, 1), 8)}/8`
              : progressSummary.overallStatus === "partial"
              ? "Complete (Partial)"
              : progressSummary.overallStatus === "complete"
              ? "Complete"
              : progressSummary.overallStatus === "error"
              ? "Failed"
              : "Loading"
          }
        />

        <div className="mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-12 py-8 md:py-12">
          {/* Top Journey Breadcrumb & Run Identity Card */}
          <div className="tx-card p-6 md:p-7 mb-6">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-500 mb-2">
                  <button
                    type="button"
                    onClick={() => setLocation("/pipeline")}
                    className="hover:text-zinc-900 transition-colors"
                  >
                    1. Pipeline Overview
                  </button>
                  <ArrowRight size={11} />
                  <span className="text-[#0F766E] font-semibold">
                    2. Scientific Execution Studio
                  </span>
                  <ArrowRight size={11} />
                  <button
                    type="button"
                    disabled={!isTerminalDone}
                    onClick={goToResults}
                    className={`transition-colors ${
                      isTerminalDone
                        ? "hover:text-zinc-900 text-zinc-700"
                        : "text-zinc-400 cursor-not-allowed"
                    }`}
                  >
                    3. Analysis Results
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="font-sans text-xl font-semibold text-zinc-950 tracking-tight">
                    {projectQuery.data?.name ||
                      (resolvedProjectId ? `Project #${resolvedProjectId}` : "No Active Run Selected")}
                  </h2>
                  {runId && (
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] bg-zinc-50 border-zinc-200 text-zinc-700"
                    >
                      Run ID: {runId}
                    </Badge>
                  )}
                  {resolvedProjectId && (
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
                    >
                      Project #{resolvedProjectId}
                    </Badge>
                  )}
                </div>

                {projectQuery.data && (
                  <p className="font-sans text-xs text-zinc-600 mt-1.5">
                    Target:{" "}
                    <strong className="text-zinc-900 font-medium">
                      {projectQuery.data.targetGene ||
                        (projectQuery.data.inputMode === "sequence"
                          ? `Custom DNA (${projectQuery.data.targetSequence?.length ?? projectQuery.data.inputText.length} bp)`
                          : projectQuery.data.inputText.slice(0, 72))}
                    </strong>{" "}
                    · Organism: <strong className="text-zinc-900 font-medium">{projectQuery.data.organism}</strong> ({projectQuery.data.genome}) · PAM: SpCas9 ({projectQuery.data.pamType})
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setLocation("/pipeline")}
                  className="tx-btn-secondary px-4 h-10 text-xs font-medium flex items-center gap-1.5"
                >
                  <ArrowLeft size={14} />
                  Pipeline Overview
                </button>
                {isTerminalDone && (
                  <button
                    type="button"
                    onClick={goToResults}
                    className="tx-btn-primary px-5 h-10 text-xs font-medium flex items-center gap-2 shadow-sm"
                  >
                    <ArrowSquareOut size={15} />
                    View Analysis Results
                  </button>
                )}
              </div>
            </div>
          </div>

          {!resolvedProjectId || projectQuery.isError ? (
            <div className="tx-card p-10 text-center max-w-xl mx-auto my-8">
              <WarningCircle size={28} weight="regular" className="text-amber-600 mx-auto mb-3" />
              <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
                {projectQuery.isError
                  ? `Unable to Load Project #${resolvedProjectId}`
                  : "No Active Execution Run Selected"}
              </h3>
              <p className="font-sans text-xs text-zinc-600 mb-5">
                Start a new CRISPR design run from Pipeline Overview or pick an existing run from your project list.
              </p>
              <button
                type="button"
                onClick={() => setLocation("/pipeline")}
                className="tx-btn-primary px-5 h-10 text-xs font-medium inline-flex items-center gap-2"
              >
                <ArrowLeft size={14} />
                Go to Pipeline Overview
              </button>
            </div>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-6"
            >
              {/* Completion Transition Card (Never auto-redirects away from Execution Studio) */}
              {isTerminalDone && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22 }}
                  className={`tx-card p-6 md:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-5 ${
                    progressSummary.overallStatus === "partial"
                      ? "border-amber-300"
                      : "border-[#0F766E]/35"
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                        progressSummary.overallStatus === "partial"
                          ? "bg-amber-100 text-amber-700"
                          : "bg-teal-50 text-[#0F766E]"
                      }`}
                    >
                      {progressSummary.overallStatus === "partial" ? (
                        <WarningCircle size={22} weight="fill" />
                      ) : (
                        <CheckCircle size={22} weight="fill" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h3 className="font-sans text-base font-semibold text-zinc-950 tracking-tight">
                          {progressSummary.overallStatus === "partial"
                            ? "Execution Completed with Partial Warnings"
                            : "Pipeline Execution Complete"}
                        </h3>
                        <Badge
                          variant="outline"
                          className={`font-mono text-[10px] ${
                            stage3State.genomicCoordinatesVerified === false
                              ? "bg-amber-50 border-amber-200 text-amber-800"
                              : "bg-teal-50 border-teal-200 text-[#0F766E]"
                          }`}
                        >
                          {stage3State.genomicCoordinatesVerified === false
                            ? "Coords: Unverified"
                            : "Coords: Exon-Verified"}
                        </Badge>
                        {(() => {
                          const s5 = stageMap.get(5);
                          const d5 = (s5?.outputData as Record<string, any> | null) || {};
                          const rawState = String(d5.assessmentState || d5.status || "unassessed").toUpperCase();
                          const isAssessed =
                            rawState === "ASSESSED" ||
                            rawState === "ASSESSED_WITH_HITS" ||
                            rawState === "ASSESSED_ZERO_HITS";
                          const isFailed = rawState === "FAILED" || s5?.status === "error" || s5?.status === "partial";
                          const badgeTone = isAssessed
                            ? "bg-teal-50 border-teal-200 text-[#0F766E]"
                            : isFailed
                              ? "bg-rose-50 border-rose-200 text-rose-800"
                              : "bg-amber-50 border-amber-200 text-amber-800";
                          const label = isAssessed
                            ? `Off-Target: ASSESSED (${d5.totalOffTargetSitesFound ?? 0} hits)`
                            : isFailed
                              ? "Off-Target: FAILED"
                              : "Off-Target: UNASSESSED";
                          return (
                            <Badge variant="outline" className={`font-mono text-[10px] ${badgeTone}`}>
                              {label}
                            </Badge>
                          );
                        })()}
                      </div>
                      <p className="font-sans text-xs text-zinc-600 leading-relaxed">
                        {candidates.length > 0
                          ? `Persisted ${candidates.length} ranked guide RNA candidate(s) and execution provenance in MySQL. Proceed to Analysis Results or inspect each stage below.`
                          : "Completed with 0 canonical SpCas9 NGG PAM sites (zero synthetic candidates fabricated)."}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={goToResults}
                      className="tx-btn-primary px-5 h-10 text-xs font-medium flex items-center gap-2 shadow-sm"
                    >
                      <ArrowSquareOut size={15} />
                      View Analysis Results
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWorkspaceExpanded(true);
                        setFollowLiveStage(false);
                        studioRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      className="tx-btn-secondary px-4 h-10 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Eye size={15} />
                      Explore Execution History
                    </button>
                    <button
                      type="button"
                      onClick={downloadReport}
                      className="tx-btn-secondary px-3.5 h-10 text-xs font-medium flex items-center gap-1.5"
                    >
                      <DownloadSimple size={14} />
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={copyData}
                      className="tx-btn-secondary px-3.5 h-10 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Copy size={14} />
                      JSON
                    </button>
                  </div>
                </motion.div>
              )}

              {/* Partial Stage Warning Banner */}
              {partialStages.length > 0 && (
                <div className="tx-card p-5 border-amber-300 bg-amber-50/60 flex items-start gap-3">
                  <WarningCircle size={20} weight="fill" className="text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-sans text-sm font-semibold text-amber-950 block">
                      Partial Stage Completion Warning (
                      {partialStages.map((s) => s.stageName).join(", ")})
                    </span>
                    <span className="font-sans text-xs text-amber-900 mt-1 block">
                      {partialStages
                        .map((s) => s.error || s.outputSummary)
                        .filter(Boolean)
                        .join(" | ")}
                    </span>
                  </div>
                </div>
              )}

              {/* Error Banner */}
              {progressSummary.overallStatus === "error" && (
                <div className="tx-card p-5 border-rose-200 bg-rose-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <WarningCircle size={20} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-sans text-sm font-semibold text-rose-950 block">
                        Pipeline Execution Halted
                      </span>
                      <span className="font-sans text-xs text-rose-800 mt-1 block">
                        {progressSummary.lastError ||
                          "An error occurred during backend execution."}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLocation("/pipeline")}
                    className="tx-btn-secondary px-4 h-9 text-xs text-rose-900 border-rose-200 shrink-0 flex items-center gap-1.5"
                  >
                    <ArrowClockwise size={14} />
                    Configure New Run
                  </button>
                </div>
              )}

              {/* Connected 8-Stage Spine & Compact Progress */}
              <div ref={studioRef} className="tx-card p-6 md:p-7">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                      Eight-Stage Execution Spine
                    </span>
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] bg-zinc-50 text-zinc-700 border-zinc-200"
                    >
                      {progressSummary.stageFractionLabel}
                    </Badge>
                    {(isRunning || catchUpTransition.isCatchingUp) &&
                      (followLiveStage ? (
                        catchUpTransition.isCatchingUp ? (
                          <div className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200/80 text-[11px] font-sans font-medium text-[#0F766E]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
                              Reviewing Stage {selectedStageOrder + 1} · Live Stage {autoFocusOrder + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedStageOrder(autoFocusOrder)}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white border border-[#0F766E] text-[11px] font-sans font-medium text-[#0F766E] hover:bg-teal-50 transition-colors"
                            >
                              Jump to Live (Stage {autoFocusOrder + 1})
                              <ArrowRight size={11} />
                            </button>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200/80 text-[11px] font-sans font-medium text-[#0F766E]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
                            Auto-Following Stage {autoFocusOrder + 1}
                          </span>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setFollowLiveStage(true);
                            setSelectedStageOrder(autoFocusOrder);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-[#0F766E] text-[11px] font-sans font-medium text-[#0F766E] hover:bg-teal-50 transition-colors"
                        >
                          <Eye size={12} />
                          Pinned Stage {selectedStageOrder + 1} · Follow Live
                        </button>
                      ))}
                  </div>

                  <span
                    className={`font-mono text-xs ${
                      progressSummary.overallStatus === "error"
                        ? "text-rose-700 font-semibold"
                        : progressSummary.overallStatus === "partial"
                        ? "text-amber-700 font-semibold"
                        : progressSummary.overallStatus === "running"
                        ? "text-[#0F766E] font-semibold"
                        : "text-zinc-700 font-medium"
                    }`}
                  >
                    {progressSummary.headline}
                  </span>
                </div>

                {/* Real Stage-Based Progress Bar (Zero Fake Timers) */}
                <div className="grid grid-cols-8 gap-1.5 mb-4" aria-label="Stage execution progress bar">
                  {stageConfigs.map((stage, i) => {
                    const st = stageMap.get(i)?.status || "pending";
                    const barClass =
                      st === "error"
                        ? "bg-rose-500"
                        : st === "partial"
                        ? "bg-amber-400"
                        : st === "complete"
                        ? "bg-[#0F766E]"
                        : st === "running"
                        ? "bg-[#0F766E]/65 animate-pulse"
                        : "bg-zinc-200";
                    return (
                      <div
                        key={stage.key}
                        className={`h-1.5 rounded-full transition-colors duration-200 ${barClass}`}
                        title={`${stage.label}: ${formatStageStatusLabel(
                          st,
                          stage.key,
                          stageMap.get(i)?.outputData
                        )}`}
                      />
                    );
                  })}
                </div>

                {progressSummary.currentDescription && (
                  <div className="mb-5 px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80 text-xs font-sans text-zinc-700 leading-relaxed">
                    <span className="font-semibold text-zinc-900 mr-1.5">Live Backend Status:</span>
                    {progressSummary.currentDescription}
                  </div>
                )}

                {/* Connected 8-Stage Spine Nodes */}
                <div className="overflow-x-auto pb-2">
                  <div className="min-w-[880px] flex items-stretch gap-1">
                    {stageConfigs.map((stage, i) => {
                      const stageRecord = stageMap.get(i);
                      const status = stageRecord?.status || "pending";
                      const statusLabel = formatStageStatusLabel(
                        status,
                        stage.key,
                        stageRecord?.outputData
                      );
                      const isSelected = selectedStageOrder === i;
                      const isStageRunning = status === "running";
                      const isComplete = status === "complete";
                      const isPartial = status === "partial";
                      const isError = status === "error";
                      const isUnassessed = statusLabel === "Unassessed";
                      const dur = formatStageDuration(
                        stageRecord?.startedAt,
                        stageRecord?.completedAt
                      );
                      const Icon = stage.icon;

                      return (
                        <div key={stage.key} className="flex items-center flex-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              setFollowLiveStage(false);
                              setSelectedStageOrder(i);
                              setWorkspaceExpanded(true);
                            }}
                            className={`w-full text-left p-3 rounded-2xl border transition-all duration-150 ${
                              isSelected
                                ? isError
                                  ? "bg-rose-50/70 border-rose-400 ring-2 ring-rose-200 shadow-xs"
                                  : isPartial || isUnassessed
                                  ? "bg-amber-50/70 border-amber-400 ring-2 ring-amber-200 shadow-xs"
                                  : "bg-teal-50/60 border-[#0F766E] ring-2 ring-[#0F766E]/20 shadow-xs"
                                : isError
                                ? "bg-rose-50/30 border-rose-200 hover:border-rose-300"
                                : isPartial || isUnassessed
                                ? "bg-amber-50/30 border-amber-200 hover:border-amber-300"
                                : isComplete
                                ? "bg-white border-zinc-200/80 hover:border-[#0F766E]/60 shadow-2xs"
                                : isStageRunning
                                ? "bg-teal-50/40 border-[#0F766E]/70 shadow-2xs"
                                : "bg-zinc-50/70 border-zinc-200/60 text-zinc-400 hover:border-zinc-300"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 mb-1.5">
                              <span className="font-mono text-[10px] font-semibold text-zinc-500">
                                0{i + 1}
                              </span>
                              {isError ? (
                                <WarningCircle size={14} weight="fill" className="text-rose-600 shrink-0" />
                              ) : isPartial || isUnassessed ? (
                                <WarningCircle size={14} weight="fill" className="text-amber-600 shrink-0" />
                              ) : isComplete ? (
                                <CheckCircle size={14} weight="fill" className="text-[#0F766E] shrink-0" />
                              ) : isStageRunning ? (
                                <CircleNotch size={14} className="text-[#0F766E] animate-spin shrink-0" />
                              ) : (
                                <Icon size={14} className="text-zinc-400 shrink-0" />
                              )}
                            </div>
                            <div className="font-sans text-xs font-semibold text-zinc-950 truncate">
                              {stage.label}
                            </div>
                            <div className="flex items-center justify-between gap-1 mt-1">
                              <span
                                className={`font-mono text-[9px] uppercase font-semibold ${
                                  isError
                                    ? "text-rose-700"
                                    : isPartial || isUnassessed
                                    ? "text-amber-700"
                                    : isComplete || isStageRunning
                                    ? "text-[#0F766E]"
                                    : "text-zinc-400"
                                }`}
                              >
                                {statusLabel}
                              </span>
                              {dur && (
                                <span className="font-mono text-[9px] text-zinc-400 tabular-nums">
                                  {dur}
                                </span>
                              )}
                            </div>
                          </button>

                          {i < stageConfigs.length - 1 && (
                            <ArrowRight
                              size={13}
                              weight="bold"
                              className={`mx-0.5 shrink-0 ${
                                isError
                                  ? "text-rose-400"
                                  : isPartial || isUnassessed
                                  ? "text-amber-400"
                                  : isComplete
                                  ? "text-[#0F766E]"
                                  : "text-zinc-300"
                              }`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Compact Biological Data-Handoff Visualization */}
                <div className="mt-4 pt-4 border-t border-zinc-200/70">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Biological Data Handoff Funnel
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500">
                      Select any stage or handoff pill to inspect Input → Method → Output
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {handoffSteps.map((step, idx) => {
                      const isSelected = selectedStageOrder === step.order;
                      const tone =
                        step.status === "error"
                          ? "bg-rose-50 border-rose-200 text-rose-800"
                          : step.status === "partial" || step.statusLabel === "Unassessed"
                          ? "bg-amber-50 border-amber-200 text-amber-900"
                          : step.status === "complete"
                          ? "bg-white border-zinc-200/90 text-zinc-800 hover:border-[#0F766E]"
                          : step.status === "running"
                          ? "bg-teal-50 border-[#0F766E]/60 text-[#0F766E]"
                          : "bg-zinc-50 border-zinc-200/60 text-zinc-400";
                      return (
                        <div key={step.order} className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setFollowLiveStage(false);
                              setSelectedStageOrder(step.order);
                              setWorkspaceExpanded(true);
                            }}
                            className={`px-2.5 py-1.5 rounded-xl border text-left transition-all ${tone} ${
                              isSelected ? "ring-2 ring-[#0F766E]/25 border-[#0F766E]" : ""
                            }`}
                          >
                            <span className="font-sans text-[10px] text-zinc-500 block leading-none mb-0.5">
                              {step.shortLabel}
                            </span>
                            <span className="font-mono text-[11px] font-semibold block leading-tight">
                              {step.artifactLabel}
                            </span>
                          </button>
                          {idx < handoffSteps.length - 1 && (
                            <ArrowRight size={12} className="text-zinc-300 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Cumulative Stages 1-4 Outputs Strip (Always Visible Even When Focusing Stage 5-8) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {cumulativeSummaryCards.map((card) => {
                  const isFocused = selectedStageOrder === card.order;
                  const toneCard =
                    card.tone === "rose"
                      ? "border-rose-200/90 bg-rose-50/40"
                      : card.tone === "amber"
                      ? "border-amber-200/90 bg-amber-50/40"
                      : card.tone === "teal"
                      ? "border-teal-200/80 bg-white"
                      : "border-zinc-200/80 bg-zinc-50/60";
                  const metricColor =
                    card.tone === "rose"
                      ? "text-rose-800"
                      : card.tone === "amber"
                      ? "text-amber-900"
                      : card.tone === "teal"
                      ? "text-[#0F766E]"
                      : "text-zinc-500";
                  return (
                    <button
                      key={card.order}
                      type="button"
                      onClick={() => {
                        setFollowLiveStage(false);
                        setSelectedStageOrder(card.order);
                        setWorkspaceExpanded(true);
                      }}
                      className={`tx-card p-3.5 text-left transition-all border ${toneCard} ${
                        isFocused
                          ? "ring-2 ring-[#0F766E]/25 border-[#0F766E]"
                          : "hover:border-[#0F766E]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          {card.badge} · {card.title}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-zinc-400">
                          {card.status}
                        </span>
                      </div>
                      <div className={`font-mono text-sm font-semibold truncate ${metricColor}`}>
                        {card.metric}
                      </div>
                      <div className="font-sans text-[11px] text-zinc-600 truncate mt-0.5">
                        {card.detail}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Active-Stage Scientific Workspace with Subtle Restrained Transition */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={selectedStageOrder}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className={`tx-card p-6 md:p-8 ${
                    selectedStageTrace.isError
                      ? "border-rose-300"
                      : selectedStageTrace.isPartial || selectedStageTrace.isUnassessed
                      ? "border-amber-300"
                      : selectedStageTrace.isRunning
                      ? "border-[#0F766E]/60"
                      : ""
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-zinc-200/70">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="font-mono text-xs font-semibold text-[#0F766E]">
                          STAGE {selectedStageTrace.order + 1} / 8
                        </span>
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px] bg-zinc-50 text-zinc-700 border-zinc-200"
                        >
                          {selectedStageTrace.spec.methodologyTag}
                        </Badge>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] uppercase font-semibold ${
                            selectedStageTrace.isError
                              ? "bg-rose-100 text-rose-800"
                              : selectedStageTrace.isPartial || selectedStageTrace.isUnassessed
                              ? "bg-amber-100 text-amber-800"
                              : selectedStageTrace.isComplete
                              ? "bg-teal-50 text-[#0F766E]"
                              : selectedStageTrace.isRunning
                              ? "bg-teal-100 text-[#0F766E]"
                              : "bg-zinc-100 text-zinc-500"
                          }`}
                        >
                          {selectedStageTrace.isRunning && (
                            <CircleNotch size={11} className="animate-spin" />
                          )}
                          {(selectedStageTrace.isError ||
                            selectedStageTrace.isPartial ||
                            selectedStageTrace.isUnassessed) && (
                            <WarningCircle size={11} weight="fill" />
                          )}
                          {selectedStageTrace.isComplete && !selectedStageTrace.isUnassessed && (
                            <CheckCircle size={11} weight="fill" />
                          )}
                          {selectedStageTrace.statusLabel}
                        </span>
                      </div>
                      <h3 className="font-sans text-lg font-semibold text-zinc-950 tracking-tight">
                        {selectedStageTrace.spec.title}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(selectedStageTrace.startedAtLabel || selectedStageTrace.durationLabel) && (
                        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-50 border border-zinc-200/80 font-mono text-[11px] text-zinc-600">
                          <Clock size={13} className="text-zinc-400" />
                          <span>{selectedStageTrace.startedAtLabel || "Pending"}</span>
                          {selectedStageTrace.durationLabel && (
                            <>
                              <span className="text-zinc-300">·</span>
                              <span className="font-semibold text-zinc-900">
                                {selectedStageTrace.durationLabel}
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={selectedStageOrder === 0}
                          onClick={() => {
                            setFollowLiveStage(false);
                            setSelectedStageOrder((s) => Math.max(0, s - 1));
                            setWorkspaceExpanded(true);
                          }}
                          className="tx-btn-secondary px-2.5 h-8 text-xs flex items-center gap-1 disabled:opacity-40"
                        >
                          <ArrowLeft size={13} />
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={selectedStageOrder === 7}
                          onClick={() => {
                            setFollowLiveStage(false);
                            setSelectedStageOrder((s) => Math.min(7, s + 1));
                            setWorkspaceExpanded(true);
                          }}
                          className="tx-btn-secondary px-2.5 h-8 text-xs flex items-center gap-1 disabled:opacity-40"
                        >
                          Next
                          <ArrowRight size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setWorkspaceExpanded((v) => !v)}
                          className="tx-btn-secondary px-2.5 h-8 text-xs flex items-center gap-1"
                        >
                          {workspaceExpanded ? <CaretUp size={13} /> : <CaretDown size={13} />}
                          {workspaceExpanded ? "Collapse" : "Expand"}
                        </button>
                      </div>
                    </div>
                  </div>

                  {workspaceExpanded && (
                    <div className="pt-6 space-y-5">
                      {selectedStageTrace.alerts.map((alert, idx) => (
                        <div
                          key={idx}
                          className={`p-3.5 rounded-2xl border flex items-start gap-3 text-xs ${
                            alert.level === "rose"
                              ? "bg-rose-50/70 border-rose-200 text-rose-900"
                              : "bg-amber-50/70 border-amber-200 text-amber-900"
                          }`}
                        >
                          <WarningCircle
                            size={18}
                            weight="fill"
                            className={
                              alert.level === "rose"
                                ? "text-rose-600 shrink-0 mt-0.5"
                                : "text-amber-600 shrink-0 mt-0.5"
                            }
                          />
                          <div>
                            <span className="font-semibold block">{alert.title}</span>
                            <span className="opacity-90 mt-0.5 block leading-relaxed">
                              {alert.detail}
                            </span>
                          </div>
                        </div>
                      ))}

                      {/* Scientific Stage Execution Breakdown */}
                      <div className="p-4 md:p-5 rounded-2xl bg-zinc-50/90 border border-zinc-200/70">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-700">
                              {selectedStageTrace.order === 4
                                ? "Stage 5 Model & Persistence Breakdown"
                                : `Stage ${selectedStageTrace.order + 1} Scientific Breakdown`}
                            </span>
                            <Badge
                              variant="outline"
                              className="font-mono text-[10px] bg-white border-zinc-200 text-zinc-500"
                            >
                              {selectedStageTrace.hasGranularOperationTracking
                                ? "Granular Events"
                                : "Stage-Level Backend Status"}
                            </Badge>
                          </div>
                          <span className="font-sans text-[11px] text-zinc-500">
                            {selectedStageTrace.isRunning
                              ? "Stage executing in backend; operations finalize on persisted stage update."
                              : "Operations derived strictly from persisted backend implementation & outputs."}
                          </span>
                        </div>

                        <div
                          className={`grid gap-2.5 ${
                            selectedStageTrace.order === 4
                              ? "grid-cols-1 md:grid-cols-2 lg:grid-cols-3"
                              : "grid-cols-1 md:grid-cols-2"
                          }`}
                        >
                          {selectedStageTrace.operations.map((baseOp, opIdx) => {
                            const liveOverride = selectedStageTrace.isRunning
                              ? liveSubstageMap[`${selectedStageTrace.order}:${baseOp.id}`]
                              : undefined;
                            const statusValue = liveOverride?.status ?? baseOp.status;
                            const statusLabel =
                              statusValue === "running"
                                ? "Running"
                                : statusValue === "completed"
                                  ? "Completed"
                                  : statusValue === "warning"
                                    ? "Warning"
                                    : statusValue === "failed"
                                      ? "Failed"
                                      : baseOp.statusLabel;
                            const op = {
                              ...baseOp,
                              status: statusValue,
                              statusLabel,
                              resultText: liveOverride?.resultText ?? baseOp.resultText,
                            };
                            const pillStyle =
                              op.status === "failed"
                                ? "bg-rose-100 text-rose-800 border-rose-200"
                                : op.status === "warning"
                                ? "bg-amber-100 text-amber-800 border-amber-200"
                                : op.status === "completed"
                                ? "bg-teal-50 text-[#0F766E] border-teal-200"
                                : op.status === "running"
                                ? "bg-teal-100 text-[#0F766E] border-teal-300"
                                : "bg-zinc-100 text-zinc-500 border-zinc-200";
                            const cardBorder =
                              op.status === "failed"
                                ? "border-rose-200 bg-rose-50/30"
                                : op.status === "warning"
                                ? "border-amber-200 bg-amber-50/30"
                                : op.status === "running"
                                ? "border-[#0F766E]/50 bg-teal-50/30"
                                : "border-zinc-200/80 bg-white";

                            return (
                              <div
                                key={op.id}
                                className={`p-3 rounded-xl border transition-colors ${cardBorder}`}
                              >
                                <div className="flex items-start justify-between gap-2 mb-1">
                                  <span className="font-sans text-xs font-semibold text-zinc-950 leading-snug">
                                    {opIdx + 1}. {op.name}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[9px] uppercase font-semibold shrink-0 ${pillStyle}`}
                                  >
                                    {op.status === "running" && (
                                      <CircleNotch size={10} className="animate-spin" />
                                    )}
                                    {(op.status === "failed" || op.status === "warning") && (
                                      <WarningCircle size={10} weight="fill" />
                                    )}
                                    {op.status === "completed" && (
                                      <CheckCircle size={10} weight="fill" />
                                    )}
                                    {op.statusLabel}
                                  </span>
                                </div>
                                <p className="font-sans text-[11px] text-zinc-600 leading-snug">
                                  {op.detail}
                                </p>
                                {op.resultText && (
                                  <div className="mt-1.5 px-2 py-1 rounded-lg bg-zinc-50 border border-zinc-200/70 font-mono text-[10px] text-zinc-800 break-words">
                                    {op.resultText}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                        {/* Column 1: Input */}
                        <div className="p-5 rounded-2xl bg-zinc-50/90 border border-zinc-200/70 flex flex-col">
                          <div className="flex items-center justify-between mb-3">
                            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                              1. Input Received
                            </span>
                            <ArrowRight size={14} className="text-zinc-400 hidden lg:block" />
                          </div>
                          <div className="space-y-2.5 text-xs flex-1">
                            {selectedStageTrace.inputItems.map((item, idx) => (
                              <div
                                key={idx}
                                className="p-3 rounded-xl bg-white border border-zinc-200/70"
                              >
                                <span className="text-[11px] text-zinc-500 block mb-0.5 font-sans">
                                  {item.label}
                                </span>
                                <span
                                  className={`text-zinc-900 font-medium break-words block ${
                                    item.tone === "mono" ? "font-mono text-[11px]" : "font-sans"
                                  }`}
                                >
                                  {item.value}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Column 2: Execution Method & Basis */}
                        <div className="p-5 rounded-2xl bg-zinc-50/90 border border-zinc-200/70 flex flex-col">
                          <div className="flex items-center justify-between mb-3">
                            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
                              2. Execution Method &amp; Basis
                            </span>
                            <ArrowRight size={14} className="text-[#0F766E] hidden lg:block" />
                          </div>
                          <p className="font-sans text-xs text-zinc-700 leading-relaxed mb-3">
                            {selectedStageTrace.methodSummary}
                          </p>
                          <ul className="space-y-1.5 text-xs text-zinc-600 font-sans mb-4">
                            {selectedStageTrace.methodBullets.map((b, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] mt-1.5 shrink-0" />
                                <span>{b}</span>
                              </li>
                            ))}
                          </ul>

                          <div className="mt-auto p-3 rounded-xl bg-white border border-zinc-200/80">
                            <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 block mb-1.5">
                              Observability &amp; Planned Checkpoints
                            </span>
                            <div className="space-y-1 mb-2">
                              {selectedStageTrace.spec.plannedCheckpoints.map((cp) => (
                                <div
                                  key={cp.id}
                                  className="flex items-center justify-between gap-2 text-[11px] font-sans text-zinc-700"
                                >
                                  <span className="truncate">{cp.label}</span>
                                  <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 shrink-0">
                                    Stage-level only
                                  </span>
                                </div>
                              ))}
                            </div>
                            <p className="text-[10px] font-sans text-zinc-500 leading-snug">
                              {selectedStageTrace.observabilityNote}
                            </p>
                          </div>
                        </div>

                        {/* Column 3: Persisted Output */}
                        <div className="p-5 rounded-2xl bg-zinc-50/90 border border-zinc-200/70 flex flex-col">
                          <div className="flex items-center justify-between mb-3">
                            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                              3. Persisted Output
                            </span>
                            <span className="font-mono text-[10px] text-zinc-400">
                              {selectedStageTrace.statusLabel}
                            </span>
                          </div>

                          {selectedStageTrace.isRunning ? (
                            <div className="p-4 rounded-xl bg-teal-50/80 border border-teal-200/80 text-xs text-teal-950 flex-1 flex flex-col justify-center">
                              <div className="flex items-center gap-2 font-semibold mb-1.5">
                                <CircleNotch size={16} className="animate-spin text-[#0F766E]" />
                                Executing Backend Stage...
                              </div>
                              <p className="text-teal-900/90 leading-relaxed">
                                {selectedStageTrace.backendSummary ||
                                  "Processing stage computation in backend engine..."}
                              </p>
                            </div>
                          ) : selectedStageTrace.outputItems.length > 0 ? (
                            <div className="space-y-2.5 text-xs flex-1">
                              {selectedStageTrace.outputItems.map((item, idx) => (
                                <div
                                  key={idx}
                                  className={`p-3 rounded-xl border ${
                                    item.tone === "amber"
                                      ? "bg-amber-50/80 border-amber-200/80"
                                      : item.tone === "teal"
                                      ? "bg-teal-50/60 border-teal-200/70"
                                      : "bg-white border-zinc-200/70"
                                  }`}
                                >
                                  <span className="text-[11px] text-zinc-500 block mb-0.5 font-sans">
                                    {item.label}
                                  </span>
                                  <span
                                    className={`font-semibold block break-words ${
                                      item.tone === "amber"
                                        ? "text-amber-900"
                                        : item.tone === "teal"
                                        ? "text-[#0F766E]"
                                        : "text-zinc-950"
                                    } ${item.tone === "mono" ? "font-mono text-[11px]" : "font-sans"}`}
                                  >
                                    {item.value}
                                  </span>
                                </div>
                              ))}

                              {selectedStageTrace.rejectedPreview.length > 0 && (
                                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80">
                                  <span className="font-sans text-[11px] font-semibold text-amber-900 block mb-1">
                                    Sample Rejected Guides (Exon Junctions):
                                  </span>
                                  <div className="space-y-1">
                                    {selectedStageTrace.rejectedPreview.map((rej, idx) => (
                                      <div key={idx} className="font-mono text-[10px] text-amber-800 truncate">
                                        {rej.guideName}: {rej.reason}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="p-4 rounded-xl bg-white border border-zinc-200/70 text-xs text-zinc-500 flex-1 flex items-center justify-center text-center">
                              {selectedStageTrace.isError
                                ? "Stage halted due to execution error."
                                : "Pending execution — output will appear directly from MySQL once stage completes."}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Collapsible Backend Record & Raw Telemetry */}
                      <div className="pt-2 border-t border-zinc-200/60">
                        <button
                          type="button"
                          onClick={() => setShowRawPayload((v) => !v)}
                          className="text-xs font-mono text-zinc-500 hover:text-zinc-900 flex items-center gap-1.5"
                        >
                          {showRawPayload ? <CaretUp size={12} /> : <CaretDown size={12} />}
                          {showRawPayload
                            ? "Hide Persisted Backend Stage Telemetry"
                            : "Inspect Persisted Backend Stage Telemetry & JSON Payload"}
                        </button>

                        {showRawPayload && (
                          <div className="mt-3 p-4 rounded-2xl bg-zinc-50 border border-zinc-200/80 space-y-2 text-xs">
                            <div className="font-sans text-zinc-700">
                              <span className="font-semibold text-zinc-900">Backend Summary: </span>
                              {selectedStageTrace.backendSummary ||
                                "No backend summary persisted yet."}
                            </div>
                            <div className="font-mono text-[11px] text-zinc-500">
                              Started: {selectedStageTrace.startedAtLabel || "null"} · Completed:{" "}
                              {selectedStageTrace.completedAtLabel || "null"} · Duration:{" "}
                              {selectedStageTrace.durationLabel || "—"}
                            </div>
                            {selectedStageTrace.rawOutputData && (
                              <pre className="p-3 rounded-xl bg-white border border-zinc-200/70 font-mono text-[11px] text-zinc-800 overflow-x-auto max-h-60">
                                {JSON.stringify(selectedStageTrace.rawOutputData, null, 2)}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          )}
        </div>
      </main>
    </div>
  );
}
