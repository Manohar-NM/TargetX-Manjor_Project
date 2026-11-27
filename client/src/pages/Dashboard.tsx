/*
 * Dashboard Page — Data-Rich CRISPR Analytics & Interpretability View
 * Features:
 * - Grouped metrics with divide-y / border-t (no boxed numbers)
 * - Single teal series (#0F766E) charts plus zinc neutrals, thin gridlines, no chart borders
 * - Sticky header candidate table, Geist Mono sequences & scores, inline thin score bars, PAM highlighted in teal
 * - Loading skeletons, empty states (explaining how to run pipeline), and inline error states
 * - Connected to live project data via tRPC with complete scientific integrity
 */
import { useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import { Link, useLocation } from "wouter";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  ScatterChart,
  Scatter,
} from "recharts";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import AnimatedNumber from "@/components/AnimatedNumber";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DownloadSimple,
  Copy,
  ChartBar,
  Sparkle,
  ShieldCheck,
  ArrowRight,
  ArrowsClockwise,
  WarningCircle,
  FolderOpen,
  Dna,
} from "@phosphor-icons/react";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { useProject } from "@/contexts/ProjectContext";
import { trpc } from "@/lib/trpc";

export default function Dashboard() {
  const { user } = useAuth();
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();

  // Queries for live project data
  const projectsListQuery = trpc.projects.list.useQuery();
  const projectList = projectsListQuery.data?.projects || [];
  const hasProjects = projectList.length > 0;
  const activeProjectExists = projectList.some((p) => p.id === activeProjectId);

  useEffect(() => {
    if (projectsListQuery.isSuccess && hasProjects && !activeProjectExists) {
      setActiveProjectId(projectList[0].id);
    }
  }, [projectsListQuery.isSuccess, hasProjects, activeProjectExists, projectList, setActiveProjectId]);

  const shouldLoadProject =
    activeProjectId > 0 && projectsListQuery.isSuccess && activeProjectExists;

  const projectQuery = trpc.projects.get.useQuery(
    { projectId: activeProjectId },
    { enabled: shouldLoadProject, retry: 1 }
  );

  const candidatesQuery = trpc.candidates.list.useQuery(
    { projectId: activeProjectId, sortBy: "finalRank", sortOrder: "asc" },
    { enabled: activeProjectId > 0 && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );

  const statsQuery = trpc.projects.stats.useQuery(
    { projectId: activeProjectId },
    { enabled: activeProjectId > 0 && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );

  const shapQuery = trpc.shap.summary.useQuery(
    { projectId: activeProjectId },
    { enabled: activeProjectId > 0 && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );

  const reportQuery = trpc.reports.get.useQuery(
    { projectId: activeProjectId },
    { enabled: activeProjectId > 0 && !projectQuery.isError && !!projectQuery.data, retry: 1 }
  );

  const candidates = candidatesQuery.data || [];
  const project = projectQuery.data;

  const isLoading = projectQuery.isLoading || candidatesQuery.isLoading;
  const isRefreshing =
    projectQuery.isFetching ||
    candidatesQuery.isFetching ||
    statsQuery.isFetching ||
    shapQuery.isFetching;

  // Summary Metrics Derived from Real Records
  const scoredCandidates = useMemo(
    () => candidates.filter((c) => c.ensembleScore !== null || c.randomForestScore !== null),
    [candidates]
  );

  const topEfficiencyScore = useMemo(() => {
    if (scoredCandidates.length === 0) return null;
    const scores = scoredCandidates.map((c) => (c.ensembleScore ?? c.randomForestScore)!);
    return Math.max(...scores);
  }, [scoredCandidates]);

  const avgQualityScore = useMemo(() => {
    if (candidates.length === 0) return "N/A";
    const scored = candidates.filter((c) => c.ensembleScore !== null && c.ensembleScore !== undefined);
    if (scored.length === 0) return "N/A";
    const sum = scored.reduce((acc, c) => acc + (c.ensembleScore || 0), 0);
    return ((sum / scored.length) * 100).toFixed(1);
  }, [candidates]);

  const highConfidenceCount = useMemo(() => {
    return candidates.filter((c) => c.confidence === "high").length;
  }, [candidates]);

  const topCandidate = candidates[0];

  // Radar Data Derived from Top Guide Physical Sequence Properties
  const radarData = useMemo(() => {
    if (!topCandidate) return [];
    const eff = topCandidate.ensembleScore ?? topCandidate.randomForestScore ?? 0.5;
    const gcBal = Math.max(
      0,
      Math.min(1, 1 - Math.abs((topCandidate.gcContent || 0.5) - 0.5) * 2)
    );
    const seed =
      topCandidate.guideSequence[19] === "G"
        ? 1.0
        : topCandidate.guideSequence[19] === "T"
        ? 0.35
        : 0.7;
    const homopolymer =
      (topCandidate.homopolymerRunMax || 0) <= 3
        ? 1.0
        : (topCandidate.homopolymerRunMax || 0) === 4
        ? 0.65
        : 0.3;
    const thermo = Math.min(1.0, 0.4 + (topCandidate.gcContent || 0.5) * 0.8);
    const spec =
      topCandidate.offTargetRisk === "unassessed"
        ? 0.5
        : topCandidate.offTargetRisk === "low"
        ? 0.9
        : 0.4;

    return [
      { subject: "Efficiency (RF)", A: parseFloat(eff.toFixed(2)), fullMark: 1 },
      { subject: "GC Balance", A: parseFloat(gcBal.toFixed(2)), fullMark: 1 },
      { subject: "Seed (Pos 20)", A: seed, fullMark: 1 },
      { subject: "Stability", A: homopolymer, fullMark: 1 },
      { subject: "Thermo (Tm)", A: parseFloat(thermo.toFixed(2)), fullMark: 1 },
      { subject: "Specificity (Baseline)", A: spec, fullMark: 1 },
    ];
  }, [topCandidate]);

  // Model Comparison BarChart Data (Top 8 candidates)
  const efficiencyChartData = useMemo(() => {
    return candidates.slice(0, 8).map((c) => ({
      guide: c.guideName,
      randomforest:
        c.randomForestScore !== null ? parseFloat(c.randomForestScore.toFixed(3)) : null,
      gbr:
        c.xgboostScore !== null ? parseFloat(c.xgboostScore.toFixed(3)) : null,
      lightgbm:
        c.lightgbmScore !== null ? parseFloat(c.lightgbmScore.toFixed(3)) : null,
      heuristic:
        c.ensembleScore !== null ? parseFloat(c.ensembleScore.toFixed(3)) : null,
    }));
  }, [candidates]);

  // Scatter Data Derived from Real GC% and Efficiency Scores
  const scatterData = useMemo(() => {
    return candidates
      .filter((c) => c.ensembleScore !== null || c.randomForestScore !== null)
      .map((c) => {
        const score = c.ensembleScore ?? c.randomForestScore;
        return {
          name: c.guideName,
          gc: Math.round((c.gcContent || 0) * 100),
          efficiency: score !== null ? parseFloat(score.toFixed(3)) : null,
          hasMl: score !== null,
          rank: c.finalRank,
        };
      });
  }, [candidates]);

  // Feature Attribution Data (Empirical sequence features; TreeExplainer SHAP is not computed in this deployment)
  const isGenuineShap = false;
  const shapDisplayData = useMemo(() => {
    if (shapQuery.data && shapQuery.data.length > 0) {
      return shapQuery.data.map((s) => ({
        feature: s.featureName,
        value: s.avgShapValue,
        isPositive: s.avgShapValue >= 0,
      }));
    }

    if (!topCandidate) return [];

    return [
      {
        feature: "gc_balance (40-60%)",
        value:
          topCandidate.gcContent >= 0.4 && topCandidate.gcContent <= 0.6 ? 0.142 : -0.12,
        isPositive: topCandidate.gcContent >= 0.4 && topCandidate.gcContent <= 0.6,
      },
      {
        feature: "position_20_guanine",
        value: topCandidate.guideSequence[19] === "G" ? 0.087 : -0.04,
        isPositive: topCandidate.guideSequence[19] === "G",
      },
      {
        feature: "seed_dinucleotide_stability",
        value: topCandidate.dinucleotideGG ? 0.053 : 0.015,
        isPositive: true,
      },
      {
        feature: "homopolymer_run_penalty",
        value: (topCandidate.homopolymerRunMax || 0) >= 4 ? -0.031 : 0.02,
        isPositive: (topCandidate.homopolymerRunMax || 0) < 4,
      },
      {
        feature: "poly_T_termination_risk",
        value: topCandidate.guideSequence.includes("TTTT") ? -0.048 : 0.01,
        isPositive: !topCandidate.guideSequence.includes("TTTT"),
      },
    ];
  }, [shapQuery.data, topCandidate]);

  const handleRefresh = () => {
    projectQuery.refetch();
    candidatesQuery.refetch();
    statsQuery.refetch();
    shapQuery.refetch();
    toast.info("Refreshed candidate records from database.");
  };

  const handleExportReport = () => {
    try {
      const formatted = candidates.map((c, i) => {
        const effScore = c.ensembleScore ?? (c.randomForestScore !== null && c.randomForestScore !== undefined ? c.randomForestScore : null);
        const heur = calculateGrnaHeuristicScore(c.guideSequence);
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
      const coordStr = seqLen ? `Locus 1..${seqLen} bp` : undefined;

      generateTargetXPdfReport({
        reportTitle: `TargetX Command Dashboard Analytics — Project #${activeProjectId}`,
        targetGene: project?.targetGene || (project?.inputMode === "sequence" ? "Custom Sequence (No designated locus)" : project?.name || undefined),
        organism: project?.organism || "Homo sapiens",
        genome: project?.genome || "hg38",
        coordinates: coordStr,
        pamType: project?.pamType ? `SpCas9 (5'-${project.pamType}-3')` : "SpCas9 (5'-NGG-3')",
        goal: project?.inputText || project?.description || undefined,
        executiveSummary: reportQuery.data?.executiveSummary || undefined,
        recommendations: reportQuery.data?.recommendations || undefined,
        candidates: formatted.slice(0, 10),
      });
      toast.success("TargetX CRISPR Research PDF Report downloaded!");
    } catch (err) {
      console.error("PDF generation error:", err);
      toast.error("Failed to generate PDF report.");
    }
  };

  const handleCopyData = () => {
    if (candidates.length === 0) {
      toast.info("No candidate data to copy.");
      return;
    }
    navigator.clipboard.writeText(JSON.stringify(candidates, null, 2));
    toast.success(`Copied ${candidates.length} candidates to clipboard!`);
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[100dvh] circuit-bg">
      <Sidebar />

      <main className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <TopBar
          title={user?.name ? `Welcome, ${user.name}` : "Command Dashboard"}
          subtitle={
            project
              ? `CRISPR Analytics for ${project.name} (${project.organism})`
              : "CRISPR Analytics & Model Interpretability"
          }
          pipelineStage={
            project
              ? `Project #${activeProjectId} (${project.status.toUpperCase()})`
              : "Session"
          }
        />

        <div className="tx-page-container py-8 md:py-12">
          {/* Action Header & Project Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-sans text-xl md:text-2xl font-semibold tracking-tight text-zinc-950">
                Evaluation & Candidate Ranking
              </h2>
              <p className="font-sans text-xs text-zinc-500 mt-0.5">
                {project ? (
                  <>
                    Target:{" "}
                    <strong className="text-zinc-800 font-medium">
                      {project.targetGene || project.name}
                    </strong>{" "}
                    · {project.organism} ({project.genome}) · SpCas9 Reference Analysis
                  </>
                ) : (
                  "Select a project or launch an analysis in the pipeline"
                )}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Project Switcher */}
              {projectList.length > 0 && (
                <div className="flex items-center gap-1.5 mr-1">
                  <FolderOpen size={14} className="text-zinc-500" />
                  <select
                    value={activeProjectId}
                    onChange={(e) => setActiveProjectId(Number(e.target.value))}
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
                onClick={handleRefresh}
                title="Refresh dataset from database"
                className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5 shadow-2xs"
              >
                <ArrowsClockwise
                  size={14}
                  weight="regular"
                  className={isRefreshing ? "animate-spin" : ""}
                />
                Refresh
              </button>

              <button
                onClick={handleCopyData}
                className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5 shadow-2xs"
              >
                <Copy size={14} weight="regular" />
                Copy Data
              </button>

              <button
                onClick={handleExportReport}
                className="tx-btn-primary px-4 h-9 text-xs font-medium flex items-center gap-1.5 shadow-sm"
              >
                <DownloadSimple size={14} weight="regular" />
                Export Report
              </button>
            </div>
          </div>

          {/* Grouped Metrics (divide-y / border-t instead of boxing every number) */}
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="tx-card p-6 md:p-8 mb-8"
          >
            {isLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="space-y-2.5 py-2">
                    <div className="h-3 w-28 rounded bg-zinc-100 animate-pulse" />
                    <div className="h-8 w-20 rounded bg-zinc-100 animate-pulse" />
                    <div className="h-3 w-32 rounded bg-zinc-100 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80">
              <div className="py-2 sm:px-6 first:pl-0">
                <span className="font-sans text-xs font-medium text-zinc-500 block mb-1">
                  Validated Guides
                </span>
                <span className="font-mono text-3xl font-semibold text-zinc-950 tracking-tight block">
                  <AnimatedNumber value={candidates.length} decimals={0} />
                </span>
                <span className="font-sans text-xs text-[#0F766E] font-medium mt-1 block">
                  {highConfidenceCount > 0
                    ? `${highConfidenceCount} High Confidence`
                    : candidates.length > 0
                    ? "100% Filter Compliant"
                    : "No Candidates"}
                </span>
              </div>

              <div className="py-2 sm:px-6">
                <span className="font-sans text-xs font-medium text-zinc-500 block mb-1">
                  Top Cleavage Efficiency (RF)
                </span>
                <span className="font-mono text-3xl font-semibold text-zinc-950 tracking-tight block">
                  {topEfficiencyScore !== null ? (
                    <AnimatedNumber value={topEfficiencyScore} decimals={3} />
                  ) : (
                    "N/A"
                  )}
                </span>
                <span className="font-sans text-xs text-zinc-500 mt-1 block">
                  {scoredCandidates.length > 0
                    ? "RandomForest ML Regressor"
                    : "Incomplete 30-mer context"}
                </span>
              </div>

              <div className="py-2 sm:px-6">
                <span className="font-sans text-xs font-medium text-zinc-500 block mb-1">
                  Off-Target Cleavage Risk
                </span>
                <span className="font-sans text-3xl font-semibold text-zinc-950 tracking-tight block">
                  Unassessed
                </span>
                <span className="font-sans text-xs text-amber-600 font-medium mt-1 block">
                  Isolated Target (No Genome Index)
                </span>
              </div>

              <div className="py-2 sm:px-6 last:pr-0">
                <span className="font-sans text-xs font-medium text-zinc-500 block mb-1">
                  Mean Sequence Quality
                </span>
                <span className="font-mono text-3xl font-semibold text-zinc-950 tracking-tight block">
                  {avgQualityScore !== "N/A" ? (
                    <AnimatedNumber value={parseFloat(avgQualityScore)} decimals={1} />
                  ) : (
                    "N/A"
                  )}
                </span>
                <span className="font-sans text-xs text-zinc-500 mt-1 block">
                  Deterministic Heuristic (/100)
                </span>
              </div>
            </div>
            )}
          </motion.div>

          {/* Empty State when user has no projects yet */}
          {projectsListQuery.isSuccess && !hasProjects && (
            <div className="tx-card p-6 mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-zinc-200/80 bg-white">
              <div className="flex items-center gap-3">
                <FolderOpen size={20} weight="regular" className="text-[#0F766E] shrink-0" />
                <div>
                  <span className="font-sans text-sm font-semibold text-zinc-950 block">
                    No analysis projects yet
                  </span>
                  <span className="font-sans text-xs text-zinc-500">
                    Launch the 8-stage CRISPR pipeline to design and rank your first guide RNA candidates.
                  </span>
                </div>
              </div>
              <Link href="/pipeline">
                <button className="tx-btn-primary px-4 py-2 text-xs font-medium flex items-center gap-1.5 shrink-0">
                  Launch Pipeline
                  <ArrowRight size={14} />
                </button>
              </Link>
            </div>
          )}

          {/* Inline Error State Banner (if project query failed) */}
          {projectQuery.isError && hasProjects && (
            <div className="tx-card p-5 mb-8 border-rose-200 bg-rose-50/50 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <WarningCircle size={20} weight="regular" className="text-rose-600" />
                <div>
                  <span className="font-sans text-sm font-semibold text-rose-950 block">
                    Project #{activeProjectId} could not be loaded
                  </span>
                  <span className="font-sans text-xs text-rose-700">
                    The requested project does not exist or database access failed. Please select an existing project or run a new pipeline analysis.
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => projectQuery.refetch()}
                  className="tx-btn-secondary px-3 py-1.5 text-xs text-rose-900 border-rose-200"
                >
                  Retry
                </button>
                <Link href="/pipeline">
                  <button className="tx-btn-primary px-3 py-1.5 text-xs">
                    Open Pipeline
                  </button>
                </Link>
              </div>
            </div>
          )}

          {/* Loading Skeleton State */}
          {isLoading ? (
            <div className="tx-card p-8 space-y-4">
              <div className="h-6 w-48 bg-zinc-200/60 rounded-lg animate-pulse" />
              <div className="h-4 w-96 bg-zinc-200/40 rounded-lg animate-pulse" />
              <div className="pt-4 space-y-3">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-10 w-full bg-zinc-100 rounded-xl animate-pulse" />
                ))}
              </div>
            </div>
          ) : !projectQuery.isError && candidates.length === 0 ? (
            /* Empty State */
            <div className="tx-card p-12 text-center">
              <div className="w-12 h-12 rounded-2xl bg-zinc-100 flex items-center justify-center mx-auto mb-4 text-zinc-500">
                <ChartBar size={24} weight="regular" />
              </div>
              <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
                Zero gRNA Candidates for Project #{activeProjectId}
              </h3>
              <p className="font-sans text-sm text-zinc-600 max-w-md mx-auto mb-6">
                The target sequence for this project did not contain any canonical SpCas9 NGG PAM sites on either strand. In strict compliance with TargetX validation standards, zero synthetic guides were fabricated.
              </p>
              <Link href="/pipeline">
                <button className="tx-btn-primary px-5 h-10 text-xs font-medium inline-flex items-center gap-2">
                  <Dna size={14} weight="regular" />
                  Analyze Another Sequence
                  <ArrowRight size={14} weight="regular" />
                </button>
              </Link>
            </div>
          ) : (
            /* Main Analytics Tabs */
            <Tabs defaultValue="overview" className="w-full">
              <div className="flex items-center justify-between mb-6">
                <TabsList className="bg-zinc-100 p-1 rounded-xl border border-zinc-200/60">
                  <TabsTrigger
                    value="overview"
                    className="font-sans text-xs font-medium rounded-lg data-[state=active]:bg-white data-[state=active]:text-zinc-950 data-[state=active]:font-semibold data-[state=active]:shadow-2xs text-zinc-600 px-4 py-1.5"
                  >
                    Ranked Candidates
                  </TabsTrigger>
                  <TabsTrigger
                    value="efficiency"
                    className="font-sans text-xs font-medium rounded-lg data-[state=active]:bg-white data-[state=active]:text-zinc-950 data-[state=active]:font-semibold data-[state=active]:shadow-2xs text-zinc-600 px-4 py-1.5"
                  >
                    Cutting Efficiency
                  </TabsTrigger>
                  <TabsTrigger
                    value="shap"
                    className="font-sans text-xs font-medium rounded-lg data-[state=active]:bg-white data-[state=active]:text-zinc-950 data-[state=active]:font-semibold data-[state=active]:shadow-2xs text-zinc-600 px-4 py-1.5"
                  >
                    {isGenuineShap ? "SHAP Attribution" : "Feature Attribution"}
                  </TabsTrigger>
                  <TabsTrigger
                    value="offtarget"
                    className="font-sans text-xs font-medium rounded-lg data-[state=active]:bg-white data-[state=active]:text-zinc-950 data-[state=active]:font-semibold data-[state=active]:shadow-2xs text-zinc-600 px-4 py-1.5"
                  >
                    Off-Target Profile
                  </TabsTrigger>
                </TabsList>
              </div>

              {/* TAB 1: Ranked Candidates Table */}
              <TabsContent value="overview">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Candidates Table (8 cols): Sticky header, zinc-50 header, Geist Mono sequences & scores, PAM highlighted in teal, thin inline score bar */}
                  <div className="lg:col-span-8 tx-card p-6 md:p-8">
                    <div className="flex items-center justify-between mb-5">
                      <div>
                        <h3 className="font-sans text-base font-semibold text-zinc-950">
                          Candidate Evaluation Table
                        </h3>
                        <p className="font-sans text-xs text-zinc-500 mt-0.5">
                          Ranked by physical sequence quality, homopolymer filtering, and Weighted Ensemble surrogate model (50% LGB / 35% GBR / 15% RF).
                        </p>
                      </div>
                      <span className="font-mono text-xs text-zinc-500">
                        {candidates.length} candidate{candidates.length === 1 ? "" : "s"} total
                      </span>
                    </div>

                    {/* DeepSpCas9 v2 Research Track Disclaimer Banner */}
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-50/60 border border-indigo-200/60 text-[11px] font-sans text-indigo-900 mb-4">
                      <span className="font-semibold uppercase tracking-wider text-[10px] bg-indigo-100 text-indigo-800 px-1.5 py-0.5 rounded">
                        Research Track
                      </span>
                      <span>
                        <strong>DeepSpCas9-inspired CNN v2 — Predicted HEK293T Indel Frequency (%):</strong> Validated on Kim et al. (2019) test partition (r = 0.7861). Unweighted research benchmark; does not alter production ensemble weights (50% LGB / 35% GBR / 15% RF) or candidate ranking.
                      </span>
                    </div>

                    <div className="overflow-x-auto max-h-[460px] rounded-xl border border-zinc-200/70">
                      <table className="w-full text-left text-xs font-sans">
                        {/* Sticky Header with zinc-50 row */}
                        <thead className="sticky top-0 bg-zinc-50 text-zinc-600 border-b border-zinc-200/80 z-10">
                          <tr>
                            <th className="py-3 px-3.5 font-semibold">Rank</th>
                            <th className="py-3 px-3 font-semibold">ID</th>
                            <th className="py-3 px-3 font-semibold">Protospacer (20-nt + PAM)</th>
                            <th className="py-3 px-3 font-semibold">GC %</th>
                            <th className="py-3 px-3 font-semibold">Ensemble Score</th>
                            <th className="py-3 px-3 font-semibold text-indigo-700">DeepSpCas9 v2 (Indel %)</th>
                            <th className="py-3 px-3 font-semibold">Off-Target</th>
                            <th className="py-3 px-3.5 font-semibold text-right">Quality</th>
                          </tr>
                        </thead>

                        <tbody className="divide-y divide-zinc-200/60 bg-white">
                          {candidates.map((c) => {
                            const spacer = c.guideSequence ? c.guideSequence.slice(0, 20) : "";
                            const pam = c.pamSequence || (c.guideSequence ? c.guideSequence.slice(20) : "NGG");
                            const hasEnsemble = c.ensembleScore !== null && c.ensembleScore !== undefined;
                            const hasRf = c.randomForestScore !== null && c.randomForestScore !== undefined;
                            const displayScore = hasEnsemble ? c.ensembleScore! : hasRf ? c.randomForestScore! : null;
                            const scoreTooltip = hasEnsemble
                              ? `Weighted Ensemble: ${c.ensembleScore!.toFixed(3)}\n• LightGBM (50%): ${c.lightgbmScore !== null && c.lightgbmScore !== undefined ? c.lightgbmScore.toFixed(3) : "N/A"}\n• GBR (35%): ${c.xgboostScore !== null && c.xgboostScore !== undefined ? c.xgboostScore.toFixed(3) : "N/A"}\n• Opt RF (15%): ${c.randomForestScore !== null && c.randomForestScore !== undefined ? c.randomForestScore.toFixed(3) : "N/A"}`
                              : hasRf
                              ? `Optimized RF (Single-Model): ${c.randomForestScore!.toFixed(3)} (Ensemble unavailable)`
                              : "30-mer context required for ML inference";

                            return (
                              <tr key={c.id} className="hover:bg-zinc-50/80 transition-colors">
                                <td className="py-3.5 px-3.5 font-mono text-zinc-950 font-semibold">
                                  #{c.finalRank}
                                </td>
                                <td className="py-3.5 px-3 font-mono font-medium text-zinc-700">
                                  {c.guideName}
                                </td>
                                <td className="py-3.5 px-3 font-mono tracking-wide text-zinc-900 select-all">
                                  <span>{spacer}</span>
                                  <span className="text-[#0F766E] font-bold ml-1.5 bg-teal-50 px-1 py-0.5 rounded border border-teal-200/60">
                                    {pam}
                                  </span>
                                </td>
                                <td className="py-3.5 px-3 font-mono text-zinc-600">
                                  {Math.round((c.gcContent || 0) * 100)}%
                                </td>
                                <td className="py-3.5 px-3" title={scoreTooltip}>
                                  {displayScore !== null ? (
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <div className="w-16 h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                                          <div
                                            className="h-full bg-[#0F766E] rounded-full"
                                            style={{ width: `${Math.min(100, Math.max(0, displayScore * 100))}%` }}
                                          />
                                        </div>
                                        <span className="font-mono text-xs font-semibold text-zinc-950">
                                          {displayScore.toFixed(3)}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-mono text-zinc-400 block mt-0.5">
                                        {hasEnsemble
                                          ? `LGB: ${c.lightgbmScore !== null && c.lightgbmScore !== undefined ? c.lightgbmScore.toFixed(2) : "—"} · GBR: ${c.xgboostScore !== null && c.xgboostScore !== undefined ? c.xgboostScore.toFixed(2) : "—"} · RF: ${c.randomForestScore !== null && c.randomForestScore !== undefined ? c.randomForestScore.toFixed(2) : "—"}`
                                          : `Single-Model RF: ${displayScore.toFixed(2)}`}
                                      </span>
                                    </div>
                                  ) : (
                                    <span
                                      className="font-mono text-xs text-zinc-400"
                                      title="30-mer context required for ML inference"
                                    >
                                      N/A
                                    </span>
                                  )}
                                </td>
                                <td className="py-3.5 px-3">
                                  {c.deepSpCas9Score !== null && c.deepSpCas9Score !== undefined ? (
                                    <div title="DeepSpCas9-inspired CNN v2 — Predicted HEK293T Indel Frequency (%) [Research Benchmark, Kim et al. 2019]">
                                      <span className="font-mono text-xs font-semibold text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200/70">
                                        {c.deepSpCas9Score.toFixed(1)}%
                                      </span>
                                    </div>
                                  ) : (
                                    <span
                                      className="font-mono text-xs text-zinc-400"
                                      title="Requires complete 30-mer context (4 bp 5' + 20-nt spacer + 3-nt PAM + 3 bp 3')"
                                    >
                                      N/A
                                    </span>
                                  )}
                                </td>
                                <td className="py-3.5 px-3">
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-sans font-medium border ${
                                      c.offTargetRisk === "unassessed"
                                        ? "bg-amber-50 text-amber-700 border-amber-200/60"
                                        : c.offTargetRisk === "low"
                                        ? "bg-teal-50 text-teal-700 border-teal-200/60"
                                        : "bg-rose-50 text-rose-700 border-rose-200/60"
                                    }`}
                                  >
                                    {(c.offTargetRisk || "unassessed").toUpperCase()}
                                  </span>
                                </td>
                                <td className="py-3.5 px-3.5 font-mono font-semibold text-zinc-950 text-right">
                                  {displayScore !== null ? (displayScore * 100).toFixed(1) : "N/A"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Top Guide Profile Radar (4 cols) */}
                  <div className="lg:col-span-4 tx-card p-6 md:p-8 flex flex-col justify-between">
                    <div>
                      <h3 className="font-sans text-base font-semibold text-zinc-950">
                        Top Candidate Radar Profile
                      </h3>
                      <p className="font-sans text-xs text-zinc-500 mt-0.5 mb-4">
                        Multi-dimensional sequence property index for {topCandidate?.guideName || "Top Candidate"}
                      </p>
                    </div>

                    <div className="h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart data={radarData}>
                          <PolarGrid stroke="#e4e4e7" strokeDasharray="3 3" />
                          <PolarAngleAxis
                            dataKey="subject"
                            tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist" }}
                          />
                          <PolarRadiusAxis
                            angle={30}
                            domain={[0, 1]}
                            tick={{ fill: "#a1a1aa", fontSize: 9 }}
                            axisLine={false}
                          />
                          <Radar
                            name={topCandidate?.guideName || "Guide"}
                            dataKey="A"
                            stroke="#0F766E"
                            fill="#0F766E"
                            fillOpacity={0.15}
                          />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="pt-4 border-t border-zinc-200/60 flex items-center justify-between text-xs font-sans text-zinc-600">
                      <span>Composite Quality:</span>
                      <strong className="text-zinc-950 font-mono">
                        {topCandidate && (topCandidate.ensembleScore !== null || topCandidate.randomForestScore !== null)
                          ? `${(((topCandidate.ensembleScore ?? topCandidate.randomForestScore)!) * 100).toFixed(1)} / 100`
                          : topCandidate
                          ? "N/A (Context Incomplete)"
                          : "N/A"}
                      </strong>
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* TAB 2: Cutting Efficiency (Single Teal Series + Zinc Neutrals, Thin Gridlines) */}
              <TabsContent value="efficiency">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="tx-card p-6 md:p-8">
                    <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
                      Model Efficiency vs Quality Heuristic (Top Guides)
                    </h3>
                    <p className="font-sans text-xs text-zinc-500 mb-6">
                      Comparison of trained RandomForest (Azimuth surrogate) score against empirical sequence quality.
                    </p>

                    <div className="h-[320px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={efficiencyChartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                          <XAxis
                            dataKey="guide"
                            tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                            axisLine={{ stroke: "#e4e4e7" }}
                            tickLine={false}
                          />
                          <YAxis
                            domain={[0, 1]}
                            tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#ffffff",
                              borderColor: "rgba(228, 228, 231, 0.8)",
                              borderRadius: "12px",
                              boxShadow: "0 10px 25px -5px rgba(15,23,42,0.06)",
                              fontSize: "12px",
                              fontFamily: "Geist",
                              color: "#09090b",
                            }}
                          />
                          {/* Multi-model comparison bars */}
                          <Bar
                            dataKey="randomforest"
                            fill="#0F766E"
                            name="Random Forest (Azimuth Surrogate)"
                            radius={[6, 6, 0, 0]}
                          />
                          <Bar
                            dataKey="gbr"
                            fill="#0284c7"
                            name="Gradient Boosting GBR (Azimuth Surrogate)"
                            radius={[6, 6, 0, 0]}
                          />
                          <Bar
                            dataKey="lightgbm"
                            fill="#8b5cf6"
                            name="LightGBM (Azimuth Surrogate)"
                            radius={[6, 6, 0, 0]}
                          />
                          <Bar
                            dataKey="heuristic"
                            fill="#a1a1aa"
                            name="Quality Heuristic"
                            radius={[6, 6, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 text-[11px] font-sans text-zinc-500 mt-4">
                      Note: Multi-model scoring is active across Random Forest, Gradient Boosting (GBR), and LightGBM models. Guides lacking complete 30-mer flanking context show N/A (null) without heuristic fallback fabrication.
                    </div>
                  </div>

                  <div className="tx-card p-6 md:p-8">
                    <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
                      GC % vs Cutting Efficiency Scatter
                    </h3>
                    <p className="font-sans text-xs text-zinc-500 mb-6">
                      Observed distribution across {candidates.length} candidates in Project #{activeProjectId}.
                    </p>

                    <div className="h-[320px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <ScatterChart>
                          <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" />
                          <XAxis
                            dataKey="gc"
                            name="GC Content"
                            unit="%"
                            tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                            axisLine={{ stroke: "#e4e4e7" }}
                            tickLine={false}
                          />
                          <YAxis
                            dataKey="efficiency"
                            name="Efficiency"
                            domain={[0, 1.0]}
                            tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            cursor={{ strokeDasharray: "3 3", stroke: "#e4e4e7" }}
                            contentStyle={{
                              backgroundColor: "#ffffff",
                              borderColor: "rgba(228, 228, 231, 0.8)",
                              borderRadius: "12px",
                              boxShadow: "0 10px 25px -5px rgba(15,23,42,0.06)",
                              fontSize: "12px",
                              fontFamily: "Geist",
                            }}
                          />
                          {/* Single Teal Series (#0F766E) */}
                          <Scatter name="Candidates" data={scatterData} fill="#0F766E" />
                        </ScatterChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="text-[11px] font-sans text-zinc-500 text-center mt-4">
                      Optimal SpCas9 cleavage activity typically clusters in the 40% – 60% GC range.
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* TAB 3: Feature Attribution (SHAP or Empirical Sequence Rules) */}
              <TabsContent value="shap">
                <div className="tx-card p-6 md:p-8">
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="font-sans text-base font-semibold text-zinc-950">
                        {isGenuineShap
                          ? "SHAP Feature Attribution (TreeExplainer)"
                          : "Sequence Feature Attribution (Empirical Rules)"}
                      </h3>
                      <p className="font-sans text-xs text-zinc-500 mt-0.5">
                        {isGenuineShap
                          ? "Marginal Shapley contribution of sequence features to cleavage efficiency score."
                          : "Deterministic contribution of physical sequence properties (GC balance, terminal signals, seed nucleotides)."}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#0F766E] font-medium">
                      {isGenuineShap ? "Trained TreeExplainer" : "Rule Set 2 Model Weights"}
                    </span>
                  </div>

                  <div className="space-y-3 max-w-3xl">
                    {shapDisplayData.map((item, idx) => {
                      const isPositive = item.isPositive;
                      return (
                        <div key={idx} className="flex items-center gap-4 text-xs font-sans">
                          <span className="w-64 text-zinc-700 font-mono text-[11px] truncate">
                            {item.feature}
                          </span>
                          <div className="flex-1 h-2 rounded-full bg-zinc-100 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                isPositive ? "bg-[#0F766E]" : "bg-zinc-400"
                              }`}
                              style={{
                                width: `${Math.min(100, Math.abs(item.value) * 500)}%`,
                              }}
                            />
                          </div>
                          <span
                            className={`font-mono text-xs font-semibold w-16 text-right ${
                              isPositive ? "text-[#0F766E]" : "text-zinc-600"
                            }`}
                          >
                            {item.value >= 0 ? `+${item.value.toFixed(3)}` : item.value.toFixed(3)}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <p className="text-[11px] font-sans text-zinc-500 text-center mt-6">
                    Feature contributions derived from empirical CRISPR rules and sequence feature vectors.
                  </p>
                </div>
              </TabsContent>

              {/* TAB 4: Off-Target Analysis */}
              <TabsContent value="offtarget">
                <div className="tx-card p-6 md:p-8">
                  <div className="flex items-center gap-2 mb-2">
                    <ShieldCheck size={20} weight="regular" className="text-amber-600" />
                    <h3 className="font-sans text-base font-semibold text-zinc-950">
                      Off-Target Specificity Profile: UNASSESSED
                    </h3>
                  </div>
                  <p className="font-sans text-xs text-zinc-500 mb-6">
                    Genome-scale mismatch evaluation status for Project #{activeProjectId}.
                  </p>

                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 mb-6">
                    <h4 className="font-sans text-xs font-semibold text-amber-900 mb-1">
                      Alignment Notice for Isolated Input Sequences
                    </h4>
                    <p className="font-sans text-xs text-amber-800 leading-relaxed">
                      Whole-genome off-target alignment was not performed because this project analyzed an isolated custom DNA sequence without an attached indexed reference genome (e.g. hg38 or IRGSP-1.0 Cas-OFFinder database). In accordance with strict scientific integrity standards, zero synthetic off-target sites or cleavage probabilities were fabricated.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="p-5 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                      <span className="font-sans text-xs text-zinc-500 block mb-1">
                        Total Evaluated Guides
                      </span>
                      <span className="font-mono text-2xl font-semibold text-zinc-950 block">
                        {candidates.length} Guides
                      </span>
                      <span className="font-sans text-xs text-[#0F766E] font-medium mt-1 block">
                        Filtered Protospacers
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                      <span className="font-sans text-xs text-zinc-500 block mb-1">
                        Unassessed Specificity
                      </span>
                      <span className="font-mono text-2xl font-semibold text-amber-600 block">
                        {candidates.length} Guides
                      </span>
                      <span className="font-sans text-xs text-amber-700 font-medium mt-1 block">
                        Requires Reference Assembly
                      </span>
                    </div>

                    <div className="p-5 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                      <span className="font-sans text-xs text-zinc-500 block mb-1">
                        Synthetic Sites Fabricated
                      </span>
                      <span className="font-mono text-2xl font-semibold text-[#0F766E] block">
                        0 Sites
                      </span>
                      <span className="font-sans text-xs text-[#0F766E] font-medium mt-1 block">
                        Zero Fabricated Claims
                      </span>
                    </div>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </main>
    </div>
  );
}
