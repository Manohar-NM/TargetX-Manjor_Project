/*
 * Screen Three — TargetX Dedicated Analysis Results Page (/results)
 * Loads persisted candidates, model scores, TreeSHAP attributions, genomic verification,
 * off-target disclosures, and scientific reports directly from MySQL without re-running pipelines.
 */
import { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import { useLocation } from "wouter";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import CandidateAnalyticsCharts from "@/components/CandidateAnalyticsCharts";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useProject } from "@/contexts/ProjectContext";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import {
  buildOffTargetNoticeContext,
  buildShapAttributionDisplay,
  DASHBOARD_RANKING_DESCRIPTION,
  getPipelineStageDisplayState,
} from "@/lib/phase1DisplayHelpers";
import {
  formatProjectRunId,
  resolveRequestedProjectId,
} from "@/lib/executionStudioHelpers";
import { trpc } from "@/lib/trpc";
import {
  DownloadSimple,
  Copy,
  ShieldCheck,
  Sparkle,
  WarningCircle,
  CheckCircle,
  FolderOpen,
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  MagnifyingGlass,
  Dna,
  FileText,
} from "@phosphor-icons/react";
import { toast } from "sonner";

export default function Results({ params }: { params?: { projectId?: string } }) {
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedOffTargetCandidate, setSelectedOffTargetCandidate] = useState<{
    id: number;
    guideName: string;
    guideSequence: string;
    offTargetRisk: string;
    totalOfftargetSites: number;
  } | null>(null);

  const resolvedProjectId = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return resolveRequestedProjectId(search, params?.projectId, activeProjectId);
  }, [params?.projectId, activeProjectId]);

  useEffect(() => {
    if (resolvedProjectId && resolvedProjectId !== activeProjectId) {
      setActiveProjectId(resolvedProjectId);
    }
  }, [resolvedProjectId, activeProjectId, setActiveProjectId]);

  const hasExplicitUrlProject = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    const qs = new URLSearchParams(search).get("projectId");
    return Boolean(params?.projectId || (qs && /^\d+$/.test(qs)));
  }, [params?.projectId]);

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

  return (
    <div className="flex min-h-[100dvh] circuit-bg">
      <Sidebar />

      <main className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <TopBar
          title="Analysis Results"
          subtitle={
            project
              ? `${project.name}${runId ? ` · Run ${runId}` : ""}`
              : "Persisted CRISPR Candidate Rankings & Scientific Interpretability"
          }
          pipelineStage={
            project
              ? `Project #${project.id} (${project.status.toUpperCase()})`
              : "Results"
          }
        />

        <div className="mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-12 py-8 md:py-12">
          {/* Top Journey Breadcrumb, Project Continuity & Export Actions */}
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
                  <button
                    type="button"
                    onClick={() =>
                      setLocation(
                        resolvedProjectId
                          ? `/pipeline/execution?projectId=${resolvedProjectId}`
                          : "/pipeline/execution"
                      )
                    }
                    className="hover:text-zinc-900 transition-colors"
                  >
                    2. Execution History
                  </button>
                  <ArrowRight size={11} />
                  <span className="text-[#0F766E] font-semibold">3. Analysis Results</span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="font-sans text-xl font-semibold text-zinc-950 tracking-tight">
                    {project?.name || "Persisted Analysis Results"}
                  </h2>
                  {runId && (
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] bg-zinc-50 border-zinc-200 text-zinc-700"
                    >
                      Run ID: {runId}
                    </Badge>
                  )}
                  {project && (
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
                    >
                      Project #{project.id}
                    </Badge>
                  )}
                </div>

                {project && (
                  <p className="font-sans text-xs text-zinc-600 mt-1.5">
                    Target:{" "}
                    <strong className="text-zinc-900 font-medium">
                      {project.targetGene || project.name}
                    </strong>{" "}
                    · Organism: <strong className="text-zinc-900 font-medium">{project.organism}</strong> ({project.genome}) · PAM: SpCas9 ({project.pamType})
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {projectList.length > 0 && (
                  <div className="flex items-center gap-1.5 mr-1">
                    <FolderOpen size={14} className="text-zinc-500" />
                    <select
                      aria-label="Select completed project results"
                      value={resolvedProjectId ?? ""}
                      onChange={(e) => handleProjectSelect(Number(e.target.value))}
                      className="bg-white border border-zinc-200/80 text-zinc-800 font-sans text-xs rounded-xl px-2.5 h-9 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 shadow-2xs"
                    >
                      {projectList.map((p) => (
                        <option key={p.id} value={p.id}>
                          #{p.id} — {p.name} ({p.organism})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setLocation(
                      resolvedProjectId
                        ? `/pipeline/execution?projectId=${resolvedProjectId}`
                        : "/pipeline/execution"
                    )
                  }
                  className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5"
                >
                  <ArrowLeft size={14} />
                  Execution History
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById("analytics-charts");
                    if (el) {
                      el.scrollIntoView({ behavior: "smooth", block: "start" });
                    } else {
                      setLocation(resolvedProjectId ? `/dashboard?projectId=${resolvedProjectId}` : "/dashboard");
                    }
                  }}
                  className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5"
                >
                  <ArrowSquareOut size={14} />
                  Analytics Charts
                </button>

                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5"
                >
                  <Copy size={14} />
                  JSON
                </button>

                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={!project || candidates.length === 0}
                  className="tx-btn-primary px-4 h-9 text-xs font-medium flex items-center gap-1.5 shadow-sm disabled:opacity-50"
                >
                  <DownloadSimple size={14} />
                  PDF Report
                </button>
              </div>
            </div>
          </div>

          {projectQuery.isError ? (
            <div className="tx-card p-10 text-center max-w-xl mx-auto">
              <WarningCircle size={28} className="text-rose-600 mx-auto mb-3" />
              <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
                Unable to Load Project #{resolvedProjectId}
              </h3>
              <p className="font-sans text-xs text-zinc-600 mb-5">
                {projectQuery.error?.message || "Project not found or requires authentication."}
              </p>
              <button
                type="button"
                onClick={() => setLocation("/pipeline")}
                className="tx-btn-primary px-5 h-10 text-xs font-medium"
              >
                Return to Pipeline Overview
              </button>
            </div>
          ) : isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="tx-card p-6 animate-pulse h-28 bg-white/80" />
              ))}
            </div>
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-6"
            >
              {/* Summary Metrics Strip */}
              <div className="tx-card p-6">
                <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200/70 gap-4 lg:gap-0">
                  <div className="pr-4">
                    <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-500 block">
                      Evaluated Candidates
                    </span>
                    <span className="font-mono text-2xl font-semibold text-zinc-950 mt-1 block">
                      {candidates.length}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500">
                      Ranked by Heuristic (`finalRank`)
                    </span>
                  </div>

                  <div className="lg:px-5">
                    <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-500 block">
                      Mean Heuristic (0–100)
                    </span>
                    <span className="font-mono text-2xl font-semibold text-zinc-950 mt-1 block">
                      {meanMetrics.heuristic}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500">
                      Deterministic quality rules
                    </span>
                  </div>

                  <div className="lg:px-5">
                    <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-500 block">
                      Azimuth Surrogate Mean
                    </span>
                    <span className="font-mono text-2xl font-semibold text-[#0F766E] mt-1 block">
                      {meanMetrics.ensemble}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500">
                      50% LGB · 35% GBR · 15% RF ({meanMetrics.mlScoredCount}/{candidates.length})
                    </span>
                  </div>

                  <div className="lg:px-5">
                    <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-500 block">
                      DeepSpCas9 v2 Mean
                    </span>
                    <span className="font-mono text-2xl font-semibold text-indigo-900 mt-1 block">
                      {meanMetrics.deepSpCas9 !== "N/A" ? `${meanMetrics.deepSpCas9}%` : "N/A"}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500">
                      HEK293T surrogate track
                    </span>
                  </div>

                  <div className="lg:pl-5">
                    <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-500 block">
                      Genomic Validation
                    </span>
                    <span
                      className={`font-mono text-base font-semibold mt-1.5 inline-flex items-center gap-1.5 ${
                        genomicCoordsVerified ? "text-[#0F766E]" : "text-amber-700"
                      }`}
                    >
                      {genomicCoordsVerified ? (
                        <>
                          <CheckCircle size={16} weight="fill" />
                          Verified Exonic
                        </>
                      ) : (
                        <>
                          <WarningCircle size={16} weight="fill" />
                          UNVERIFIED
                        </>
                      )}
                    </span>
                    <span className="font-sans text-[11px] text-zinc-500 block">
                      {genomicCoordsVerified
                        ? `${stage1Data?.locus || candidates[0]?.chromosome || "Reference"} · ${stage3Data?.rejectedExonJunctionCount ?? 0} junction rejected`
                        : "Sequence-relative coordinates only"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Partial ML / Genomic / Off-Target Integrity Disclosures */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Genomic Validation & Methodology Box */}
                <div className="tx-card p-6">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <Dna size={18} className="text-[#0F766E]" />
                      <h3 className="font-sans text-sm font-semibold text-zinc-950">
                        Genomic Validation &amp; Ranking Methodology
                      </h3>
                    </div>
                    {stage4State.isPartial && (
                      <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-800 font-mono text-[10px]">
                        ML PARTIAL
                      </Badge>
                    )}
                  </div>
                  <p className="font-sans text-xs text-zinc-600 leading-relaxed mb-3">
                    {DASHBOARD_RANKING_DESCRIPTION}
                  </p>
                  <div
                    className={`p-3 rounded-xl border text-xs ${
                      genomicCoordsVerified
                        ? "bg-teal-50/50 border-teal-200/70 text-teal-950"
                        : "bg-amber-50/60 border-amber-200/80 text-amber-900"
                    }`}
                  >
                    {genomicCoordsVerified ? (
                      <>
                        <strong>Verified Exon Mapping:</strong> Guides aligned against annotated{" "}
                        {stage1Data?.assembly || project?.genome} exons (
                        {stage1Data?.exonCount ?? "curated"} exons);{" "}
                        {stage3Data?.rejectedExonJunctionCount ?? 0} exon-junction crossing guides
                        excluded.
                      </>
                    ) : (
                      <>
                        <strong>Genomic Coordinates UNVERIFIED:</strong> Chromosomal exon boundaries
                        are unavailable for this target/sequence. Positions reflect 1-based input
                        sequence coordinates only without linear fabrication.
                      </>
                    )}
                  </div>
                </div>

                {/* Off-Target Assessment Box */}
                <div
                  className={`tx-card p-6 ${
                    offTargetNotice.tone === "teal"
                      ? "border-teal-200/80"
                      : offTargetNotice.tone === "rose"
                        ? "border-rose-200/80"
                        : "border-amber-200/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <ShieldCheck
                        size={18}
                        className={
                          offTargetNotice.tone === "teal"
                            ? "text-[#0F766E]"
                            : offTargetNotice.tone === "rose"
                              ? "text-rose-600"
                              : "text-amber-600"
                        }
                      />
                      <h3 className="font-sans text-sm font-semibold text-zinc-950">
                        Off-Target Assessment Status
                      </h3>
                    </div>
                    <Badge
                      variant="outline"
                      className={`font-mono text-[10px] font-bold ${
                        offTargetNotice.tone === "teal"
                          ? "bg-teal-50 border-teal-200 text-[#0F766E]"
                          : offTargetNotice.tone === "rose"
                            ? "bg-rose-100 border-rose-200 text-rose-800"
                            : "bg-amber-100 border-amber-200 text-amber-800"
                      }`}
                    >
                      {offTargetNotice.statusLabel}
                    </Badge>
                  </div>
                  <h4
                    className={`font-sans text-xs font-semibold mb-1 ${
                      offTargetNotice.tone === "teal"
                        ? "text-zinc-950"
                        : offTargetNotice.tone === "rose"
                          ? "text-rose-950"
                          : "text-amber-950"
                    }`}
                  >
                    {offTargetNotice.heading}
                  </h4>
                  <p
                    className={`font-sans text-xs leading-relaxed ${
                      offTargetNotice.tone === "teal"
                        ? "text-zinc-600"
                        : offTargetNotice.tone === "rose"
                          ? "text-rose-900/90"
                          : "text-amber-900/90"
                    }`}
                  >
                    {offTargetNotice.body}
                  </p>
                </div>
              </div>

              {/* Dynamic Persisted Analytics Charts */}
              <CandidateAnalyticsCharts
                id="analytics-charts"
                projectId={resolvedProjectId}
                candidates={candidates}
                isLoading={candidatesQuery.isLoading}
                isError={candidatesQuery.isError}
                errorMessage={candidatesQuery.error?.message}
                onRetry={() => candidatesQuery.refetch()}
              />

              {/* Ranked gRNA Candidates Table */}
              <div className="tx-card p-6 md:p-8">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
                  <div>
                    <h3 className="font-sans text-base font-semibold text-zinc-950">
                      Final Ranked gRNA Candidates
                    </h3>
                    <p className="font-sans text-xs text-zinc-500 mt-0.5">
                      Persisted candidates with protospacer sequences, PAM motifs, coordinates, heuristic scores, and individual ML / DeepSpCas9 predictions.
                    </p>
                  </div>

                  <div className="relative w-full sm:w-64">
                    <MagnifyingGlass
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                    />
                    <Input
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      placeholder="Filter guide ID or sequence..."
                      className="pl-8 h-9 text-xs bg-white border-zinc-200/80 rounded-xl"
                    />
                  </div>
                </div>

                {candidates.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-600">
                    Zero candidate guide RNAs persisted for Project #{resolvedProjectId}.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[520px] rounded-2xl border border-zinc-200/70">
                    <table className="w-full text-left text-xs font-sans">
                      <thead className="sticky top-0 bg-zinc-50 text-zinc-600 border-b border-zinc-200/80 z-10">
                        <tr>
                          <th className="py-3 px-3.5 font-semibold">Rank</th>
                          <th className="py-3 px-3 font-semibold">ID</th>
                          <th className="py-3 px-3 font-semibold">Protospacer (20-nt + PAM)</th>
                          <th className="py-3 px-3 font-semibold">Coordinates / Strand</th>
                          <th className="py-3 px-3 font-semibold">GC %</th>
                          <th className="py-3 px-3 font-semibold">Heuristic</th>
                          <th className="py-3 px-3 font-semibold">Azimuth Ensemble (LGB · GBR · RF)</th>
                          <th className="py-3 px-3 font-semibold text-indigo-800">DeepSpCas9 v2</th>
                          <th className="py-3 px-3 font-semibold">Off-Target</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200/60 bg-white">
                        {filteredCandidates.map((c) => {
                          const spacer = c.guideSequence ? c.guideSequence.slice(0, 20) : "";
                          const pam = c.pamSequence || "NGG";
                          const heur =
                            (c as any).heuristicScore ?? calculateGrnaHeuristicScore(c.guideSequence);
                          const coordLabel =
                            c.chromosome && c.startPosition && c.endPosition
                              ? `${c.chromosome}:${c.startPosition}-${c.endPosition} (${c.strand || "+"})`
                              : c.startPosition && c.endPosition
                              ? `Seq ${c.startPosition}-${c.endPosition} (${c.strand || "+"}) [Unverified]`
                              : "Unverified";
                          const ens = c.ensembleScore;
                          return (
                            <tr key={c.id} className="hover:bg-zinc-50/80 transition-colors">
                              <td className="py-3 px-3.5 font-mono font-semibold text-zinc-950">
                                #{c.finalRank}
                              </td>
                              <td className="py-3 px-3 font-mono font-medium text-zinc-700">
                                {c.guideName}
                              </td>
                              <td className="py-3 px-3 font-mono tracking-wide text-zinc-900 whitespace-nowrap select-all">
                                <span>{spacer}</span>
                                <span className="text-[#0F766E] font-bold ml-1.5 bg-teal-50 px-1 py-0.5 rounded border border-teal-200/60">
                                  {pam}
                                </span>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-zinc-700 whitespace-nowrap">
                                {coordLabel}
                              </td>
                              <td className="py-3 px-3 font-mono text-zinc-600">
                                {Math.round((c.gcContent || 0) * 100)}%
                              </td>
                              <td className="py-3 px-3 font-mono font-medium text-zinc-800">
                                {heur}/100
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                {ens !== null && ens !== undefined ? (
                                  <div>
                                    <span className="font-mono text-xs font-semibold text-zinc-950">
                                      {ens.toFixed(3)}
                                    </span>
                                    <span className="font-mono text-[10px] text-zinc-500 block">
                                      LGB:{c.lightgbmScore !== null && c.lightgbmScore !== undefined ? c.lightgbmScore.toFixed(2) : "—"} · GBR:{c.xgboostScore !== null && c.xgboostScore !== undefined ? c.xgboostScore.toFixed(2) : "—"} · RF:{c.randomForestScore !== null && c.randomForestScore !== undefined ? c.randomForestScore.toFixed(2) : "—"}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="font-mono text-xs text-zinc-400">N/A</span>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                {c.deepSpCas9Score !== null && c.deepSpCas9Score !== undefined ? (
                                  <span className="font-mono text-xs font-semibold text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200/70">
                                    {c.deepSpCas9Score.toFixed(1)}
                                  </span>
                                ) : (
                                  <span className="font-mono text-xs text-zinc-400">N/A</span>
                                )}
                              </td>
                              <td className="py-3 px-3">
                                {(() => {
                                  const risk = (c.offTargetRisk || "unassessed").toLowerCase();
                                  const siteCnt = c.totalOfftargetSites ?? 0;
                                  const pillClass =
                                    risk === "low"
                                      ? "bg-teal-50 text-[#0F766E] border-teal-200/80 hover:bg-teal-100/70"
                                      : risk === "medium"
                                        ? "bg-amber-50 text-amber-800 border-amber-200/80 hover:bg-amber-100/70"
                                        : risk === "high"
                                          ? "bg-rose-50 text-rose-800 border-rose-200/80 hover:bg-rose-100/70"
                                          : "bg-amber-50 text-amber-800 border-amber-200/70";
                                  return risk === "unassessed" ? (
                                    <span
                                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium border ${pillClass}`}
                                    >
                                      UNASSESSED
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelectedOffTargetCandidate({
                                          id: c.id,
                                          guideName: c.guideName,
                                          guideSequence: c.guideSequence,
                                          offTargetRisk: risk,
                                          totalOfftargetSites: siteCnt,
                                        })
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border transition-colors ${pillClass}`}
                                      title="Inspect detected off-target genomic alignments"
                                    >
                                      {risk.toUpperCase()} · {siteCnt}
                                    </button>
                                  );
                                })()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {selectedOffTargetCandidate && (
                  <div className="mt-5 p-5 rounded-2xl bg-zinc-50 border border-zinc-200/80">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <span className="font-mono text-xs font-semibold text-zinc-950">
                          Off-Target Alignments — {selectedOffTargetCandidate.guideName} ({selectedOffTargetCandidate.guideSequence})
                        </span>
                        <span className="block font-sans text-[11px] text-zinc-500 mt-0.5">
                          Risk: {selectedOffTargetCandidate.offTargetRisk.toUpperCase()} ·{" "}
                          {selectedOffTargetCandidate.totalOfftargetSites} off-target locus/loci (CFD & MIT predictions are computational, not experimental proof)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedOffTargetCandidate(null)}
                        className="tx-btn-secondary px-3 h-8 text-xs"
                      >
                        Close
                      </button>
                    </div>

                    {candidateOffTargetsQuery.isLoading ? (
                      <p className="text-xs font-mono text-zinc-500">Loading persisted off-target sites...</p>
                    ) : (candidateOffTargetsQuery.data || []).length === 0 ? (
                      <p className="text-xs font-sans text-[#0F766E]">
                        Zero off-target sites detected within configured mismatch limits.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200 font-mono text-[10px] uppercase text-zinc-500">
                              <th className="py-1.5 px-2">Locus</th>
                              <th className="py-1.5 px-2">Strand</th>
                              <th className="py-1.5 px-2">PAM</th>
                              <th className="py-1.5 px-2">Mismatches</th>
                              <th className="py-1.5 px-2">CFD Score</th>
                              <th className="py-1.5 px-2">Severity</th>
                              <th className="py-1.5 px-2">Genomic Context</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200/60">
                            {(candidateOffTargetsQuery.data || []).map((site) => (
                              <tr key={site.id} className="font-mono text-[11px]">
                                <td className="py-1.5 px-2 text-zinc-900">
                                  {site.chromosome}:{site.position.toLocaleString()}
                                </td>
                                <td className="py-1.5 px-2 text-zinc-700">{site.strand}</td>
                                <td className="py-1.5 px-2 text-zinc-700">{site.pamSequence || "NGG"}</td>
                                <td className="py-1.5 px-2 text-zinc-700">
                                  {site.mismatchCount} mm
                                  {Array.isArray(site.mismatchPositions) && site.mismatchPositions.length > 0
                                    ? ` (pos ${site.mismatchPositions.join(",")})`
                                    : ""}
                                </td>
                                <td className="py-1.5 px-2 text-zinc-900">
                                  {typeof site.cleavageProbability === "number"
                                    ? site.cleavageProbability.toFixed(3)
                                    : "—"}
                                </td>
                                <td className="py-1.5 px-2 uppercase font-semibold">{site.severity}</td>
                                <td className="py-1.5 px-2 font-sans text-zinc-600">
                                  {site.genomicContext || "Intergenic"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* SHAP Attribution & Scientific Report Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* SHAP Attribution Card */}
                <div className="tx-card p-6 md:p-7">
                  <div className="flex items-start justify-between gap-2 mb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <Sparkle size={18} className="text-[#0F766E]" />
                        <h3 className="font-sans text-base font-semibold text-zinc-950">
                          {shapDisplay.title}
                        </h3>
                      </div>
                      <p className="font-sans text-xs text-zinc-500 mt-0.5">
                        {shapDisplay.subtitle}
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] text-[#0F766E] border-teal-200 bg-teal-50/70"
                    >
                      {shapDisplay.badge}
                    </Badge>
                  </div>

                  <div className="space-y-3 mb-5">
                    {shapDisplay.rows.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-3 text-xs">
                        <span className="w-52 font-mono text-[11px] text-zinc-700 truncate">
                          {item.feature}
                        </span>
                        <div className="flex-1 h-2 rounded-full bg-zinc-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              item.isPositive ? "bg-[#0F766E]" : "bg-zinc-400"
                            }`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.abs(item.value) * (shapDisplay.isGenuineTreeShap ? 1200 : 2.5)
                              )}%`,
                            }}
                          />
                        </div>
                        <span
                          className={`font-mono text-xs font-semibold w-16 text-right ${
                            item.isPositive ? "text-[#0F766E]" : "text-zinc-600"
                          }`}
                        >
                          {item.value >= 0 ? `+${item.value.toFixed(3)}` : item.value.toFixed(3)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 text-[11px] font-sans text-zinc-600 leading-relaxed">
                    {shapDisplay.scopeDisclosure}
                  </div>
                </div>

                {/* Persisted Scientific Report Summary Card */}
                <div className="tx-card p-6 md:p-7 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <FileText size={18} className="text-[#0F766E]" />
                      <h3 className="font-sans text-base font-semibold text-zinc-950">
                        {reportQuery.data?.reportTitle || "Persisted Scientific Summary"}
                      </h3>
                    </div>
                    {reportQuery.data?.methodology && (
                      <p className="font-mono text-[11px] text-[#0F766E] mb-3">
                        {reportQuery.data.methodology}
                      </p>
                    )}
                    {reportQuery.data?.executiveSummary && (
                      <p className="font-sans text-xs text-zinc-700 leading-relaxed mb-4">
                        {reportQuery.data.executiveSummary}
                      </p>
                    )}
                    {reportQuery.data?.recommendations && (
                      <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/70 font-sans text-xs text-zinc-700 leading-relaxed mb-4">
                        <strong className="text-zinc-950">Recommendations: </strong>
                        {reportQuery.data.recommendations}
                      </div>
                    )}
                  </div>

                  {reportResults?.topByMlEnsemble?.[0] && (
                    <div className="p-3.5 rounded-xl bg-teal-50/60 border border-teal-200/70 text-xs font-sans text-zinc-800">
                      <span className="font-semibold block text-[#0F766E] mb-1">
                        Cross-Metric Top Guide Reference
                      </span>
                      <span className="font-mono text-[11px] block">
                        Heuristic #1: {topCandidate?.guideName || "—"} · Azimuth Ensemble #1:{" "}
                        {reportResults.topByMlEnsemble[0].guideName} (
                        {reportResults.topByMlEnsemble[0].ensembleScore})
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </div>
      </main>
    </div>
  );
}
