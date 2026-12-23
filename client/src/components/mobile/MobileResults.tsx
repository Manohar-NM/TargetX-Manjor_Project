import type { ResultsState } from "@/hooks/useResultsState";
import { DASHBOARD_RANKING_DESCRIPTION } from "@/lib/phase1DisplayHelpers";
import { calculateGrnaHeuristicScore } from "@/lib/generatePdfReport";
import CandidateAnalyticsCharts from "@/components/CandidateAnalyticsCharts";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import MobileBottomNav from "./MobileBottomNav";
import {
  ArrowLeft,
  ArrowSquareOut,
  CheckCircle,
  Copy,
  Dna,
  DownloadSimple,
  FileText,
  FolderOpen,
  MagnifyingGlass,
  ShieldCheck,
  Sparkle,
  WarningCircle,
} from "@phosphor-icons/react";

/**
 * APK-only Results & Summary view rendered on "/results" when isNativeApk() is true.
 * Displays latest persisted results, summary statistics, candidate cards, and native PDF export.
 */
export default function MobileResults({
  resolvedProjectId,
  searchFilter,
  setSearchFilter,
  selectedOffTargetCandidate,
  setSelectedOffTargetCandidate,
  projectList,
  projectQuery,
  candidatesQuery,
  reportQuery,
  project,
  candidates,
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
  navigate,
}: ResultsState) {
  return (
    <div className="apk-shell min-h-[100dvh] circuit-bg flex flex-col pb-24">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 backdrop-blur-md apk-safe-top">
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() =>
                navigate(
                  resolvedProjectId
                    ? `/pipeline/execution?projectId=${resolvedProjectId}`
                    : "/home"
                )
              }
              aria-label="Back"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-zinc-200/80 bg-white text-zinc-800 flex items-center justify-center shrink-0 hover:bg-zinc-50"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="font-sans text-sm font-semibold text-zinc-950 truncate leading-tight">
                Analysis Results
              </h1>
              <span className="font-mono text-[10px] text-zinc-500 block truncate leading-tight">
                {project ? `Project #${project.id} (${project.status.toUpperCase()})` : "Results"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={!project || candidates.length === 0}
            className="tx-btn-primary min-h-[44px] px-3 text-xs font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <DownloadSimple size={15} />
            PDF
          </button>
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 space-y-4">
        {/* Project Switcher & Export Card */}
        <section className="tx-card p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {project && (
              <Badge
                variant="outline"
                className="font-mono text-[10px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
              >
                Project #{project.id}
              </Badge>
            )}
            {runId && (
              <Badge
                variant="outline"
                className="font-mono text-[10px] bg-zinc-50 border-zinc-200 text-zinc-700"
              >
                Run {runId}
              </Badge>
            )}
          </div>

          <div>
            <h2 className="font-sans text-base font-semibold text-zinc-950 leading-snug">
              {project?.name || "Persisted Analysis Results"}
            </h2>
            {project && (
              <p className="font-sans text-xs text-zinc-600 mt-1">
                Target: <strong className="text-zinc-900">{project.targetGene || project.name}</strong>{" "}
                · {project.organism} ({project.genome}) · PAM: {project.pamType}
              </p>
            )}
          </div>

          {projectList.length > 0 && (
            <div className="flex items-center gap-2">
              <FolderOpen size={16} className="text-zinc-500 shrink-0" />
              <select
                aria-label="Select persisted project"
                value={resolvedProjectId ?? ""}
                onChange={(e) => handleProjectSelect(Number(e.target.value))}
                className="w-full min-h-[44px] bg-white border border-zinc-200/80 text-zinc-800 font-sans text-xs rounded-xl px-3 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
              >
                {projectList.map((p) => (
                  <option key={p.id} value={p.id}>
                    #{p.id} — {p.name} ({p.organism})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={!project || candidates.length === 0}
              className="tx-btn-primary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <DownloadSimple size={15} />
              Download PDF
            </button>
            <button
              type="button"
              onClick={handleCopyJson}
              className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5"
            >
              <Copy size={15} />
              Copy JSON
            </button>
          </div>
        </section>

        {projectQuery.isError ? (
          <div className="tx-card p-6 text-center space-y-3">
            <WarningCircle size={28} className="text-rose-600 mx-auto" />
            <h3 className="font-sans text-base font-semibold text-zinc-950">
              Unable to Load Project #{resolvedProjectId}
            </h3>
            <p className="font-sans text-xs text-zinc-600">
              {projectQuery.error?.message || "Project not found or requires authentication."}
            </p>
            <button
              type="button"
              onClick={() => navigate("/pipeline")}
              className="tx-btn-primary w-full min-h-[44px] px-4 text-xs font-medium"
            >
              Go to Pipeline Setup
            </button>
          </div>
        ) : isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="tx-card p-5 animate-pulse h-24 bg-white/80" />
            ))}
          </div>
        ) : (
          <>
            {/* Execution Summary Statistics */}
            <section className="tx-card p-4 space-y-3">
              <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500 block">
                Execution Summary Statistics
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-sans text-[10px] uppercase tracking-wider text-zinc-500 block">
                    Evaluated Guides
                  </span>
                  <span className="font-mono text-xl font-semibold text-zinc-950 mt-0.5 block">
                    {candidates.length}
                  </span>
                </div>
                <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-sans text-[10px] uppercase tracking-wider text-zinc-500 block">
                    Mean Heuristic
                  </span>
                  <span className="font-mono text-xl font-semibold text-zinc-950 mt-0.5 block">
                    {meanMetrics.heuristic}
                  </span>
                </div>
                <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-sans text-[10px] uppercase tracking-wider text-zinc-500 block">
                    Azimuth Ensemble
                  </span>
                  <span className="font-mono text-xl font-semibold text-[#0F766E] mt-0.5 block">
                    {meanMetrics.ensemble}
                  </span>
                </div>
                <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-sans text-[10px] uppercase tracking-wider text-zinc-500 block">
                    DeepSpCas9 v2 Mean
                  </span>
                  <span className="font-mono text-xl font-semibold text-indigo-900 mt-0.5 block">
                    {meanMetrics.deepSpCas9 !== "N/A" ? `${meanMetrics.deepSpCas9}%` : "N/A"}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70 flex items-center justify-between gap-2">
                <div>
                  <span className="font-sans text-[10px] uppercase tracking-wider text-zinc-500 block">
                    Genomic Validation
                  </span>
                  <span className="font-sans text-xs text-zinc-600">
                    {genomicCoordsVerified
                      ? `${stage1Data?.locus || candidates[0]?.chromosome || "Reference"} · ${stage3Data?.rejectedExonJunctionCount ?? 0} junction rejected`
                      : "Sequence-relative coordinates only"}
                  </span>
                </div>
                <span
                  className={`font-mono text-xs font-semibold inline-flex items-center gap-1 shrink-0 ${
                    genomicCoordsVerified ? "text-[#0F766E]" : "text-amber-700"
                  }`}
                >
                  {genomicCoordsVerified ? (
                    <>
                      <CheckCircle size={15} weight="fill" />
                      Verified
                    </>
                  ) : (
                    <>
                      <WarningCircle size={15} weight="fill" />
                      UNVERIFIED
                    </>
                  )}
                </span>
              </div>
            </section>

            {/* Off-Target Assessment & Genomic Methodology */}
            <section
              className={`tx-card p-4 space-y-2 ${
                offTargetNotice.tone === "teal"
                  ? "border-teal-200/80"
                  : offTargetNotice.tone === "rose"
                  ? "border-rose-200/80"
                  : "border-amber-200/80"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    size={17}
                    className={
                      offTargetNotice.tone === "teal"
                        ? "text-[#0F766E]"
                        : offTargetNotice.tone === "rose"
                        ? "text-rose-600"
                        : "text-amber-600"
                    }
                  />
                  <h3 className="font-sans text-xs font-semibold text-zinc-950">
                    Off-Target Assessment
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
              <p className="font-sans text-xs font-semibold text-zinc-900">
                {offTargetNotice.heading}
              </p>
              <p className="font-sans text-xs text-zinc-600 leading-relaxed">
                {offTargetNotice.body}
              </p>
            </section>

            <section className="tx-card p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Dna size={17} className="text-[#0F766E]" />
                  <h3 className="font-sans text-xs font-semibold text-zinc-950">
                    Ranking Methodology
                  </h3>
                </div>
                {stage4State.isPartial && (
                  <Badge
                    variant="outline"
                    className="bg-amber-50 border-amber-200 text-amber-800 font-mono text-[10px]"
                  >
                    ML PARTIAL
                  </Badge>
                )}
              </div>
              <p className="font-sans text-xs text-zinc-600 leading-relaxed">
                {DASHBOARD_RANKING_DESCRIPTION}
              </p>
            </section>

            {/* Analytics Charts */}
            <CandidateAnalyticsCharts
              id="analytics-charts"
              projectId={resolvedProjectId}
              candidates={candidates}
              isLoading={candidatesQuery.isLoading}
              isError={candidatesQuery.isError}
              errorMessage={candidatesQuery.error?.message}
              onRetry={() => candidatesQuery.refetch()}
            />

            {/* Candidate Cards List */}
            <section className="tx-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-sans text-sm font-semibold text-zinc-950">
                  Ranked gRNA Candidates ({filteredCandidates.length})
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      resolvedProjectId
                        ? `/pipeline/execution?projectId=${resolvedProjectId}`
                        : "/pipeline/execution"
                    )
                  }
                  className="min-h-[44px] px-2.5 text-xs font-medium text-[#0F766E] flex items-center gap-1"
                >
                  <ArrowSquareOut size={14} />
                  Trace
                </button>
              </div>

              <div className="relative">
                <MagnifyingGlass
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                />
                <Input
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filter guide ID, rank, or sequence..."
                  className="min-h-[44px] pl-9 text-xs bg-white border-zinc-200/80 rounded-xl"
                />
              </div>

              {filteredCandidates.length === 0 ? (
                <div className="p-6 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-center text-xs text-zinc-600">
                  No candidate guide RNAs match your filter.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredCandidates.map((c) => {
                    const spacer = c.guideSequence ? c.guideSequence.slice(0, 20) : "";
                    const pam = c.pamSequence || "NGG";
                    const heur =
                      (c as any).heuristicScore ?? calculateGrnaHeuristicScore(c.guideSequence);
                    const coordLabel =
                      c.chromosome && c.startPosition && c.endPosition
                        ? `${c.chromosome}:${c.startPosition}-${c.endPosition} (${c.strand || "+"})`
                        : c.startPosition && c.endPosition
                        ? `Seq ${c.startPosition}-${c.endPosition} (${c.strand || "+"})`
                        : "Unverified";
                    const risk = (c.offTargetRisk || "unassessed").toLowerCase();
                    const siteCnt = c.totalOfftargetSites ?? 0;
                    const pillClass =
                      risk === "low"
                        ? "bg-teal-50 text-[#0F766E] border-teal-200/80"
                        : risk === "medium"
                        ? "bg-amber-50 text-amber-800 border-amber-200/80"
                        : risk === "high"
                        ? "bg-rose-50 text-rose-800 border-rose-200/80"
                        : "bg-amber-50 text-amber-800 border-amber-200/70";

                    return (
                      <div
                        key={c.id}
                        className="p-3.5 rounded-2xl bg-zinc-50/80 border border-zinc-200/80 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs font-semibold text-zinc-950">
                              #{c.finalRank}
                            </span>
                            <span className="font-mono text-xs font-medium text-zinc-700 truncate">
                              {c.guideName}
                            </span>
                          </div>
                          {risk === "unassessed" ? (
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
                              className={`min-h-[44px] px-2.5 rounded-full text-[10px] font-mono font-semibold border ${pillClass}`}
                            >
                              {risk.toUpperCase()} · {siteCnt} sites
                            </button>
                          )}
                        </div>

                        <div className="font-mono text-xs text-zinc-900 bg-white px-2.5 py-2 rounded-xl border border-zinc-200/70 overflow-x-auto whitespace-nowrap select-all">
                          <span>{spacer}</span>
                          <span className="text-[#0F766E] font-bold ml-1.5 bg-teal-50 px-1 py-0.5 rounded border border-teal-200/60">
                            {pam}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                          <div>
                            <span className="text-zinc-500 block font-sans text-[10px]">
                              Heuristic
                            </span>
                            <strong className="text-zinc-950">{heur}/100</strong>
                          </div>
                          <div>
                            <span className="text-zinc-500 block font-sans text-[10px]">
                              Azimuth
                            </span>
                            <strong className="text-[#0F766E]">
                              {c.ensembleScore !== null && c.ensembleScore !== undefined
                                ? c.ensembleScore.toFixed(3)
                                : "N/A"}
                            </strong>
                          </div>
                          <div>
                            <span className="text-zinc-500 block font-sans text-[10px]">
                              DeepSpCas9
                            </span>
                            <strong className="text-indigo-900">
                              {c.deepSpCas9Score !== null && c.deepSpCas9Score !== undefined
                                ? c.deepSpCas9Score.toFixed(1)
                                : "N/A"}
                            </strong>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500 pt-1 border-t border-zinc-200/60">
                          <span className="truncate">{coordLabel}</span>
                          <span className="shrink-0 ml-2">
                            GC {Math.round((c.gcContent || 0) * 100)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Expanded Off-Target Alignments Drawer */}
              {selectedOffTargetCandidate && (
                <div className="p-4 rounded-2xl bg-white border border-zinc-200/90 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs font-semibold text-zinc-950 block truncate">
                        Off-Targets: {selectedOffTargetCandidate.guideName}
                      </span>
                      <span className="font-sans text-[11px] text-zinc-500 block">
                        Risk: {selectedOffTargetCandidate.offTargetRisk.toUpperCase()} ·{" "}
                        {selectedOffTargetCandidate.totalOfftargetSites} sites
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOffTargetCandidate(null)}
                      className="tx-btn-secondary min-h-[44px] px-3 text-xs"
                    >
                      Close
                    </button>
                  </div>

                  {candidateOffTargetsQuery.isLoading ? (
                    <p className="text-xs font-mono text-zinc-500">Loading off-target sites...</p>
                  ) : (candidateOffTargetsQuery.data || []).length === 0 ? (
                    <p className="text-xs font-sans text-[#0F766E]">
                      Zero off-target sites detected within configured mismatch limits.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {(candidateOffTargetsQuery.data || []).map((site) => (
                        <div
                          key={site.id}
                          className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/70 font-mono text-[11px]"
                        >
                          <div className="flex justify-between text-zinc-900 font-semibold">
                            <span>
                              {site.chromosome}:{site.position.toLocaleString()} ({site.strand})
                            </span>
                            <span className="uppercase">{site.severity}</span>
                          </div>
                          <div className="text-zinc-600 mt-0.5">
                            {site.mismatchCount} mm · PAM {site.pamSequence || "NGG"} · CFD{" "}
                            {typeof site.cleavageProbability === "number"
                              ? site.cleavageProbability.toFixed(3)
                              : "—"}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* SHAP Attribution & Executive Report */}
            <section className="tx-card p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkle size={17} className="text-[#0F766E]" />
                  <div>
                    <h3 className="font-sans text-sm font-semibold text-zinc-950">
                      {shapDisplay.title}
                    </h3>
                    <p className="font-sans text-[11px] text-zinc-500">{shapDisplay.subtitle}</p>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className="font-mono text-[10px] text-[#0F766E] border-teal-200 bg-teal-50/70 shrink-0"
                >
                  {shapDisplay.badge}
                </Badge>
              </div>

              <div className="space-y-2">
                {shapDisplay.rows.map((item, idx) => (
                  <div key={idx} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-zinc-700 truncate pr-2">{item.feature}</span>
                      <span
                        className={`font-semibold ${
                          item.isPositive ? "text-[#0F766E]" : "text-zinc-600"
                        }`}
                      >
                        {item.value >= 0 ? `+${item.value.toFixed(3)}` : item.value.toFixed(3)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-zinc-100 overflow-hidden">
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
                  </div>
                ))}
              </div>
            </section>

            {/* Persisted Scientific Report Summary */}
            <section className="tx-card p-4 space-y-3">
              <div className="flex items-center gap-2">
                <FileText size={17} className="text-[#0F766E]" />
                <h3 className="font-sans text-sm font-semibold text-zinc-950">
                  {reportQuery.data?.reportTitle || "Persisted Scientific Summary"}
                </h3>
              </div>
              {reportQuery.data?.methodology && (
                <p className="font-mono text-[11px] text-[#0F766E]">
                  {reportQuery.data.methodology}
                </p>
              )}
              {reportQuery.data?.executiveSummary && (
                <p className="font-sans text-xs text-zinc-700 leading-relaxed">
                  {reportQuery.data.executiveSummary}
                </p>
              )}
              {reportQuery.data?.recommendations && (
                <div className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/70 font-sans text-xs text-zinc-700 leading-relaxed">
                  <strong className="text-zinc-950">Recommendations: </strong>
                  {reportQuery.data.recommendations}
                </div>
              )}
              {reportResults?.topByMlEnsemble?.[0] && (
                <div className="p-3 rounded-xl bg-teal-50/60 border border-teal-200/70 text-xs font-sans text-zinc-800">
                  <span className="font-semibold block text-[#0F766E] mb-0.5">
                    Cross-Metric Top Guide
                  </span>
                  <span className="font-mono text-[11px] block">
                    Heuristic #1: {topCandidate?.guideName || "—"} · Azimuth #1:{" "}
                    {reportResults.topByMlEnsemble[0].guideName} (
                    {reportResults.topByMlEnsemble[0].ensembleScore})
                  </span>
                </div>
              )}
            </section>
          </>
        )}
      </main>

      <MobileBottomNav />
    </div>
  );
}
