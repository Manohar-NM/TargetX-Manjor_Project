import { useState, useEffect, useMemo } from "react";
import { useLocation } from "wouter";
import { useProject } from "@/contexts/ProjectContext";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import {
  buildOffTargetNoticeContext,
  buildShapAttributionDisplay,
  getPipelineStageDisplayState,
} from "@/lib/phase1DisplayHelpers";
import {
  formatProjectRunId,
  resolveRequestedProjectId,
} from "@/lib/executionStudioHelpers";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export interface SelectedOffTargetCandidate {
  id: number;
  guideName: string;
  guideSequence: string;
  offTargetRisk: string;
  totalOfftargetSites: number;
}

export function useResultsState(routeProjectId?: string) {
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedOffTargetCandidate, setSelectedOffTargetCandidate] =
    useState<SelectedOffTargetCandidate | null>(null);

  const resolvedProjectId = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return resolveRequestedProjectId(search, routeProjectId, activeProjectId);
  }, [routeProjectId, activeProjectId]);

  useEffect(() => {
    if (resolvedProjectId && resolvedProjectId !== activeProjectId) {
      setActiveProjectId(resolvedProjectId);
    }
  }, [resolvedProjectId, activeProjectId, setActiveProjectId]);

  const hasExplicitUrlProject = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    const qs = new URLSearchParams(search).get("projectId");
    return Boolean(routeProjectId || (qs && /^\d+$/.test(qs)));
  }, [routeProjectId]);

  const projectsListQuery = trpc.projects.list.useQuery({ limit: 100 });
  const projectList = projectsListQuery.data?.projects || [];

  const projectQuery = trpc.projects.get.useQuery(
    { projectId: resolvedProjectId! },
    { enabled: resolvedProjectId !== null && resolvedProjectId > 0, retry: 1 }
  );

  useEffect(() => {
    if (
      !hasExplicitUrlProject &&
      projectQuery.isError &&
      projectsListQuery.isSuccess &&
      projectList.length > 0 &&
      resolvedProjectId !== projectList[0].id
    ) {
      setActiveProjectId(projectList[0].id);
    }
  }, [
    hasExplicitUrlProject,
    projectQuery.isError,
    projectsListQuery.isSuccess,
    projectList,
    resolvedProjectId,
    setActiveProjectId,
  ]);

  const stagesQuery = trpc.pipeline.getStages.useQuery(
    { projectId: resolvedProjectId! },
    { enabled: resolvedProjectId !== null && !projectQuery.isError && !!projectQuery.data }
  );
  const candidatesQuery = trpc.candidates.list.useQuery(
    { projectId: resolvedProjectId!, sortBy: "finalRank", sortOrder: "asc", limit: 1000 },
    { enabled: resolvedProjectId !== null && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );
  const shapQuery = trpc.shap.summary.useQuery(
    { projectId: resolvedProjectId! },
    { enabled: resolvedProjectId !== null && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );
  const reportQuery = trpc.reports.get.useQuery(
    { projectId: resolvedProjectId! },
    { enabled: resolvedProjectId !== null && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );

  const project = projectQuery.data;
  const candidates = candidatesQuery.data || [];
  const stages = stagesQuery.data || [];

  const stageMap = useMemo(() => {
    const map = new Map<number, (typeof stages)[number]>();
    for (const s of stages) map.set(s.stageOrder, s);
    return map;
  }, [stages]);

  const stage1 = stageMap.get(1);
  const stage3 = stageMap.get(3);
  const stage4 = stageMap.get(4);
  const stage1Data = (stage1?.outputData as Record<string, any> | null) || null;
  const stage3Data = (stage3?.outputData as Record<string, any> | null) || null;
  const stage4State = getPipelineStageDisplayState(stage4);
  const stage3State = getPipelineStageDisplayState(stage3);

  const genomicCoordsVerified = useMemo(() => {
    if (typeof stage3State.genomicCoordinatesVerified === "boolean") {
      return stage3State.genomicCoordinatesVerified;
    }
    return Boolean(candidates[0]?.chromosome);
  }, [stage3State.genomicCoordinatesVerified, candidates]);

  const runId = useMemo(
    () => formatProjectRunId(project as any, resolvedProjectId),
    [project, resolvedProjectId]
  );

  const topCandidate = candidates[0];
  const shapDisplay = useMemo(
    () => buildShapAttributionDisplay(shapQuery.data as any, topCandidate),
    [shapQuery.data, topCandidate]
  );
  const offTargetNotice = useMemo(
    () => buildOffTargetNoticeContext(project, stageMap.get(5), candidates),
    [project, stageMap, candidates]
  );

  const candidateOffTargetsQuery = trpc.offtarget.listForCandidate.useQuery(
    {
      candidateId: selectedOffTargetCandidate?.id ?? 0,
      projectId: resolvedProjectId ?? 0,
    },
    {
      enabled:
        Boolean(selectedOffTargetCandidate) &&
        Boolean(resolvedProjectId) &&
        selectedOffTargetCandidate!.id > 0,
    }
  );

  const filteredCandidates = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.guideName.toLowerCase().includes(q) ||
        c.guideSequence.toLowerCase().includes(q) ||
        String(c.finalRank || "").includes(q)
    );
  }, [candidates, searchFilter]);

  const meanMetrics = useMemo(() => {
    const avg = (vals: Array<number | null | undefined>, digits: number) => {
      const nums = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.length > 0
        ? (nums.reduce((s, v) => s + v, 0) / nums.length).toFixed(digits)
        : "N/A";
    };
    return {
      heuristic: avg(
        candidates.map((c) => (c as any).heuristicScore ?? calculateGrnaHeuristicScore(c.guideSequence)),
        1
      ),
      ensemble: avg(candidates.map((c) => c.ensembleScore), 3),
      deepSpCas9: avg(candidates.map((c) => c.deepSpCas9Score), 1),
      mlScoredCount: candidates.filter((c) => c.ensembleScore !== null && c.ensembleScore !== undefined).length,
    };
  }, [candidates]);

  const reportResults = (reportQuery.data?.results as Record<string, any> | null) || null;
  const isLoading = projectQuery.isLoading || candidatesQuery.isLoading;

  const handleProjectSelect = (newId: number) => {
    setActiveProjectId(newId);
    setLocation(`/results?projectId=${newId}`);
  };

  const handleExportPdf = () => {
    try {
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

      const seqLen = project?.targetSequence?.length;
      const topChr = candidates[0]?.chromosome;
      const coordStr = genomicCoordsVerified
        ? `${topChr || stage1Data?.chromosome || "Reference"} (${project?.genome || "Verified"} Exon Coordinates)`
        : project?.targetGene
        ? `Sequence-Relative 1..${seqLen || "N"} bp (Genomic Coordinates Unverified)`
        : seqLen
        ? `Locus 1..${seqLen} bp (Custom Sequence)`
        : undefined;

      generateTargetXPdfReport({
        reportTitle:
          reportQuery.data?.reportTitle ||
          `TargetX Analysis Results Report — Project #${resolvedProjectId}`,
        targetGene:
          project?.targetGene ||
          (project?.inputMode === "sequence"
            ? "Custom Sequence (No designated locus)"
            : project?.name || undefined),
        organism: project?.organism || "Homo sapiens",
        genome: project?.genome || "hg38",
        coordinates: coordStr,
        chromosome: genomicCoordsVerified ? topChr || stage1Data?.chromosome || undefined : undefined,
        pamType: project?.pamType ? `SpCas9 (5'-${project.pamType}-3')` : "SpCas9 (5'-NGG-3')",
        goal: project?.inputText || project?.description || undefined,
        executiveSummary: reportQuery.data?.executiveSummary || undefined,
        recommendations: reportQuery.data?.recommendations || undefined,
        reportResults,
        shapSummary: (shapQuery.data as any[]) || [],
        genomicCoordinatesVerified: genomicCoordsVerified,
        candidates: formatted.slice(0, 10),
      });
      toast.success("TargetX CRISPR Research PDF Report downloaded!");
    } catch (err) {
      console.error("PDF generation error:", err);
      toast.error("Failed to generate PDF report.");
    }
  };

  const handleCopyJson = () => {
    if (candidates.length === 0) {
      toast.info("No candidates to copy.");
      return;
    }
    navigator.clipboard.writeText(JSON.stringify(candidates, null, 2));
    toast.success(`Copied ${candidates.length} candidates to clipboard!`);
  };

  return {
    resolvedProjectId,
    searchFilter,
    setSearchFilter,
    selectedOffTargetCandidate,
    setSelectedOffTargetCandidate,
    projectsListQuery,
    projectList,
    projectQuery,
    stagesQuery,
    candidatesQuery,
    shapQuery,
    reportQuery,
    project,
    candidates,
    stageMap,
    stage1Data,
    stage3Data,
    stage4State,
    genomicCoordsVerified,
    runId,
    topCandidate,
    shapDisplay,
    offTargetNotice,
    candidateOffTargetsQuery,
    filteredCandidates,
    meanMetrics,
    reportResults,
    isLoading,
    handleProjectSelect,
    handleExportPdf,
    handleCopyJson,
    navigate: setLocation,
  };
}

export type ResultsState = ReturnType<typeof useResultsState>;
