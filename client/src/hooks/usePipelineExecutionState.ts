import { useState, useEffect, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import { useProject } from "@/contexts/ProjectContext";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import {
  derivePipelineProgressSummary,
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
} from "@phosphor-icons/react";
import { toast } from "sonner";

export const EXECUTION_STAGE_CONFIGS = [
  { id: 0, key: "ai_understanding", icon: Brain, label: "AI Parsing" },
  { id: 1, key: "gene_id", icon: Dna, label: "Gene ID" },
  { id: 2, key: "pam_detection", icon: Target, label: "PAM Scan" },
  { id: 3, key: "grna_generation", icon: Flask, label: "gRNA Pool" },
  { id: 4, key: "efficiency", icon: ChartBar, label: "Efficiency" },
  { id: 5, key: "offtarget", icon: ShieldCheck, label: "Off-target" },
  { id: 6, key: "explainability", icon: Sparkle, label: "Attribution" },
  { id: 7, key: "ranking", icon: FileText, label: "Report" },
];

export function usePipelineExecutionState(routeProjectId?: string) {
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();

  const resolvedProjectId = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return resolveRequestedProjectId(search, routeProjectId, activeProjectId);
  }, [routeProjectId, activeProjectId]);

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
        EXECUTION_STAGE_CONFIGS.length
      ),
    [stagesQuery.data, projectQuery.data?.status]
  );

  const isRunning = progressSummary.overallStatus === "running";
  const isTerminalDone =
    progressSummary.overallStatus === "complete" || progressSummary.overallStatus === "partial";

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

  return {
    resolvedProjectId,
    selectedStageOrder,
    setSelectedStageOrder,
    followLiveStage,
    setFollowLiveStage,
    workspaceExpanded,
    setWorkspaceExpanded,
    showRawPayload,
    setShowRawPayload,
    sseConnected,
    liveSubstageMap,
    projectQuery,
    stagesQuery,
    progressSummary,
    isRunning,
    isTerminalDone,
    candidates,
    reportData,
    shapSummaryData,
    stageMap,
    autoFocusOrder,
    catchUpTransition,
    handoffSteps,
    cumulativeSummaryCards,
    selectedStageTrace,
    runId,
    stage3State,
    partialStages,
    goToResults,
    downloadReport,
    copyData,
    navigate: setLocation,
  };
}

export type PipelineExecutionState = ReturnType<typeof usePipelineExecutionState>;
