import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartBar, Dna, Sparkle, WarningCircle } from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import {
  buildCandidateAnalyticsData,
  type PersistedCandidateRow,
} from "@/lib/analyticsChartHelpers";

interface CandidateAnalyticsChartsProps {
  id?: string;
  projectId: number | null;
  candidates: PersistedCandidateRow[];
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

const tooltipStyle = {
  backgroundColor: "#ffffff",
  borderColor: "rgba(228, 228, 231, 0.9)",
  borderRadius: "12px",
  boxShadow: "0 10px 25px -5px rgba(15, 23, 42, 0.08)",
  fontSize: "12px",
  fontFamily: "Geist, sans-serif",
  color: "#09090b",
};

export default function CandidateAnalyticsCharts({
  id,
  projectId,
  candidates,
  isLoading = false,
  isError = false,
  errorMessage,
  onRetry,
}: CandidateAnalyticsChartsProps) {
  const [sliceSize, setSliceSize] = useState<number>(12);

  const effectiveSlice = useMemo(() => {
    if (candidates.length <= 12) return Math.max(1, candidates.length);
    return Math.min(sliceSize, candidates.length);
  }, [candidates.length, sliceSize]);

  const analytics = useMemo(
    () =>
      buildCandidateAnalyticsData(candidates, {
        mlSliceLimit: effectiveSlice,
        deepSpCas9SliceLimit: Math.min(20, Math.max(effectiveSlice, 16)),
      }),
    [candidates, effectiveSlice]
  );

  if (isLoading) {
    return (
      <section id={id} className="tx-card p-6 md:p-8" aria-label="Analytics Charts Loading">
        <div className="flex items-center justify-between mb-6">
          <div className="space-y-2">
            <div className="h-5 w-56 rounded bg-zinc-100 animate-pulse" />
            <div className="h-3.5 w-80 rounded bg-zinc-100 animate-pulse" />
          </div>
          <div className="h-8 w-36 rounded-xl bg-zinc-100 animate-pulse" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-[320px] rounded-2xl border border-zinc-200/70 bg-zinc-50/70 animate-pulse"
            />
          ))}
        </div>
      </section>
    );
  }

  if (isError) {
    return (
      <section id={id} className="tx-card p-8 border-rose-200 bg-rose-50/40" aria-label="Analytics Charts Error">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <WarningCircle size={22} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="font-sans text-base font-semibold text-rose-950">
                Unable to Load Candidate Analytics Charts
              </h3>
              <p className="font-sans text-xs text-rose-700 mt-1">
                {errorMessage ||
                  "Failed to retrieve persisted gRNA candidate records from the backend database."}
              </p>
            </div>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="tx-btn-secondary px-4 h-9 text-xs font-medium text-rose-900 border-rose-200 shrink-0"
            >
              Retry Query
            </button>
          )}
        </div>
      </section>
    );
  }

  if (candidates.length === 0) {
    return (
      <section id={id} className="tx-card p-10 text-center" aria-label="Analytics Charts Empty State">
        <div className="w-12 h-12 rounded-2xl bg-zinc-100 flex items-center justify-center mx-auto mb-4 text-zinc-500">
          <ChartBar size={24} weight="regular" />
        </div>
        <h3 className="font-sans text-base font-semibold text-zinc-950 mb-1">
          No Candidate Analytics Available{projectId ? ` for Project #${projectId}` : ""}
        </h3>
        <p className="font-sans text-xs text-zinc-600 max-w-lg mx-auto leading-relaxed">
          Zero persisted gRNA candidate records were found for this project. In strict compliance with TargetX scientific integrity rules, analytics charts are omitted rather than populated with synthetic data.
        </p>
      </section>
    );
  }

  const hasAnyMlScores =
    analytics.mlAvailability.randomForest ||
    analytics.mlAvailability.gbr ||
    analytics.mlAvailability.lightgbm ||
    analytics.mlAvailability.ensemble;

  const hasRankEnsembleCurve = analytics.rankProfile.some((p) => p.ensembleScore !== null);

  return (
    <section id={id} className="tx-card p-6 md:p-8 space-y-6" aria-label="Candidate Analytics Charts">
      {/* Header + Top-N View Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <ChartBar size={18} className="text-[#0F766E]" />
            <h3 className="font-sans text-base font-semibold text-zinc-950">
              Persisted Candidate &amp; Multi-Model Analytics
            </h3>
            <Badge
              variant="outline"
              className="font-mono text-[10px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
            >
              N = {analytics.totalCandidates} Persisted Candidates
            </Badge>
          </div>
          <p className="font-sans text-xs text-zinc-500 mt-1">
            Rendered directly from MySQL <code className="font-mono">grnaCandidates</code> records for{" "}
            {projectId ? `Project #${projectId}` : "the active project"}. Model scales are preserved separately (Azimuth 0.00–1.00 vs. DeepSpCas9 0–100%).
          </p>
        </div>

        {candidates.length > 8 && (
          <div className="flex items-center gap-1.5 bg-zinc-100 p-1 rounded-xl border border-zinc-200/70 self-start lg:self-auto">
            {[8, 12, 20, Math.min(50, candidates.length)].filter((v, idx, arr) => v <= candidates.length && arr.indexOf(v) === idx).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setSliceSize(opt)}
                className={`px-2.5 py-1 rounded-lg font-mono text-[11px] transition-colors ${
                  effectiveSlice === opt
                    ? "bg-white text-zinc-950 font-semibold shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {opt === candidates.length ? `All (${opt})` : `Top ${opt}`}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Charts 2x2 Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CHART 1: ML Model Score Comparison (RF, GBR, LightGBM & Ensemble on 0.00–1.00 Scale) */}
        <div className="p-5 rounded-2xl border border-zinc-200/80 bg-white">
          <div className="flex items-start justify-between gap-2 mb-1">
            <h4 className="font-sans text-sm font-semibold text-zinc-950">
              ML Model Comparison (Top {analytics.mlComparison.length} by Rank)
            </h4>
            <Badge variant="outline" className="font-mono text-[10px] text-zinc-700 border-zinc-200 bg-zinc-50 shrink-0">
              0.00 – 1.00 Scale
            </Badge>
          </div>
          <p className="font-sans text-[11px] text-zinc-500 mb-4">
            Azimuth in-silico surrogates: Random Forest (15%), GBR (35%), LightGBM (50%), and Weighted Ensemble. Unavailable scores are omitted (never zero-filled).
          </p>

          {hasAnyMlScores && analytics.mlComparison.length > 0 ? (
            <div className="h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.mlComparison}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                  <XAxis
                    dataKey="guide"
                    tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                    axisLine={{ stroke: "#e4e4e7" }}
                    tickLine={false}
                    interval={0}
                    angle={analytics.mlComparison.length > 10 ? -30 : 0}
                    textAnchor={analytics.mlComparison.length > 10 ? "end" : "middle"}
                    height={analytics.mlComparison.length > 10 ? 48 : 28}
                  />
                  <YAxis
                    domain={[0, 1]}
                    tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: "11px", fontFamily: "Geist, sans-serif" }} />
                  {analytics.mlAvailability.randomForest && (
                    <Bar
                      dataKey="randomForest"
                      fill="#0F766E"
                      name="Random Forest (0–1)"
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                  {analytics.mlAvailability.gbr && (
                    <Bar
                      dataKey="gbr"
                      fill="#0284c7"
                      name="GBR / XGBoost col (0–1)"
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                  {analytics.mlAvailability.lightgbm && (
                    <Bar
                      dataKey="lightgbm"
                      fill="#7c3aed"
                      name="LightGBM (0–1)"
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                  {analytics.mlAvailability.ensemble && (
                    <Bar
                      dataKey="ensemble"
                      fill="#09090b"
                      name="Weighted Ensemble (0–1)"
                      radius={[4, 4, 0, 0]}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[290px] rounded-xl bg-zinc-50 border border-zinc-200/70 flex flex-col items-center justify-center p-6 text-center">
              <Sparkle size={20} className="text-zinc-400 mb-2" />
              <span className="font-sans text-xs font-medium text-zinc-700">
                ML Efficiency Scores Unavailable
              </span>
              <span className="font-sans text-[11px] text-zinc-500 mt-1 max-w-xs">
                Candidates in this project lack complete 30-mer flanking context or persisted tree-model predictions. Omitted without fabrication.
              </span>
            </div>
          )}
        </div>

        {/* CHART 2: DeepSpCas9 v2 Predictions (Native 0–100% HEK293T Surrogate Scale) */}
        <div className="p-5 rounded-2xl border border-zinc-200/80 bg-white">
          <div className="flex items-start justify-between gap-2 mb-1">
            <h4 className="font-sans text-sm font-semibold text-zinc-950">
              DeepSpCas9 v2 Predictions
              {analytics.deepSpCas9Available
                ? ` (${analytics.deepSpCas9ScoredCount}/${analytics.totalCandidates} Scored)`
                : ""}
            </h4>
            <Badge
              variant="outline"
              className="font-mono text-[10px] text-indigo-800 border-indigo-200 bg-indigo-50 shrink-0"
            >
              0 – 100% HEK293T Surrogate
            </Badge>
          </div>
          <p className="font-sans text-[11px] text-zinc-500 mb-4">
            Independent CNN indel surrogate (Kim et al. 2019, 0–100% scale). Kept separate from 0–1 Azimuth ensemble scores; mean{" "}
            {analytics.deepSpCas9Mean !== null ? `${analytics.deepSpCas9Mean}%` : "N/A"}.
          </p>

          {analytics.deepSpCas9Available && analytics.deepSpCas9Points.length > 0 ? (
            <div className="h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.deepSpCas9Points}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                  <XAxis
                    dataKey="guide"
                    tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                    axisLine={{ stroke: "#e4e4e7" }}
                    tickLine={false}
                    interval={0}
                    angle={analytics.deepSpCas9Points.length > 10 ? -35 : 0}
                    textAnchor={analytics.deepSpCas9Points.length > 10 ? "end" : "middle"}
                    height={analytics.deepSpCas9Points.length > 10 ? 52 : 28}
                  />
                  <YAxis
                    domain={[0, 100]}
                    unit="%"
                    tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(value: number) => [`${value.toFixed(1)}%`, "DeepSpCas9 v2 (HEK293T)"]}
                  />
                  <Bar
                    dataKey="deepSpCas9Score"
                    fill="#4f46e5"
                    name="DeepSpCas9 v2 (%)"
                    radius={[5, 5, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[290px] rounded-xl bg-zinc-50 border border-zinc-200/70 flex flex-col items-center justify-center p-6 text-center">
              <Dna size={20} className="text-zinc-400 mb-2" />
              <span className="font-sans text-xs font-medium text-zinc-700">
                DeepSpCas9 Predictions Unavailable
              </span>
              <span className="font-sans text-[11px] text-zinc-500 mt-1 max-w-xs">
                No persisted <code className="font-mono">deepSpCas9Score</code> predictions exist for these candidates (e.g. incomplete 30-mer context). Series omitted cleanly.
              </span>
            </div>
          )}
        </div>

        {/* CHART 3: Candidate Ranking Distribution Across All N Candidates */}
        <div className="p-5 rounded-2xl border border-zinc-200/80 bg-white">
          <div className="flex items-start justify-between gap-2 mb-1">
            <h4 className="font-sans text-sm font-semibold text-zinc-950">
              Candidate Ranking &amp; Efficiency Distribution
            </h4>
            <Badge variant="outline" className="font-mono text-[10px] text-zinc-700 border-zinc-200 bg-zinc-50 shrink-0">
              All {analytics.totalCandidates} Guides
            </Badge>
          </div>
          <p className="font-sans text-[11px] text-zinc-500 mb-4">
            Distribution of all {analytics.totalCandidates} persisted candidates across Azimuth Ensemble efficiency bins (Confidence tiers: {analytics.confidenceCounts.high} high · {analytics.confidenceCounts.medium} medium · {analytics.confidenceCounts.low} low).
          </p>

          {hasRankEnsembleCurve ? (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.efficiencyBins}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                  <XAxis
                    dataKey="range"
                    tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                    axisLine={{ stroke: "#e4e4e7" }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: "11px", fontFamily: "Geist, sans-serif" }} />
                  <Bar
                    dataKey="highConfidence"
                    stackId="conf"
                    fill="#0F766E"
                    name="High Confidence"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="mediumConfidence"
                    stackId="conf"
                    fill="#14b8a6"
                    name="Medium Confidence"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="lowConfidence"
                    stackId="conf"
                    fill="#cbd5e1"
                    name="Low Confidence"
                    radius={[5, 5, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[280px] rounded-xl bg-zinc-50 border border-zinc-200/70 flex flex-col items-center justify-center p-6 text-center">
              <ChartBar size={20} className="text-zinc-400 mb-2" />
              <span className="font-sans text-xs font-medium text-zinc-700">
                No Ensemble Efficiency Values to Bin
              </span>
              <span className="font-sans text-[11px] text-zinc-500 mt-1 max-w-xs">
                Confidence counts across {analytics.totalCandidates} guides: {analytics.confidenceCounts.high} high, {analytics.confidenceCounts.medium} medium, {analytics.confidenceCounts.low} low.
              </span>
            </div>
          )}
        </div>

        {/* CHART 4: gRNA Candidate Efficiency Scores Across Full Rank Progression & GC% */}
        <div className="p-5 rounded-2xl border border-zinc-200/80 bg-white">
          <div className="flex items-start justify-between gap-2 mb-1">
            <h4 className="font-sans text-sm font-semibold text-zinc-950">
              {hasRankEnsembleCurve
                ? `Efficiency Score Across Rank #1–#${analytics.totalCandidates}`
                : "GC % Distribution Across Persisted Candidates"}
            </h4>
            <Badge variant="outline" className="font-mono text-[10px] text-[#0F766E] border-teal-200 bg-teal-50/70 shrink-0">
              {analytics.efficiencyScatter.length}/{analytics.totalCandidates} Plotted
            </Badge>
          </div>
          <p className="font-sans text-[11px] text-zinc-500 mb-4">
            {hasRankEnsembleCurve
              ? `Persisted Azimuth Weighted Ensemble (0–1) plotted sequentially across every finalRank position (#1 to #${analytics.totalCandidates}).`
              : "Persisted GC% scatter omitted because no Azimuth ensemble scores exist for this candidate set."}
          </p>

          {hasRankEnsembleCurve ? (
            <div className="grid grid-cols-1 gap-4">
              <div className="h-[135px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.rankProfile}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" vertical={false} />
                    <XAxis
                      dataKey="rank"
                      tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                      axisLine={{ stroke: "#e4e4e7" }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 1]}
                      tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(rankVal) => `Rank #${rankVal}`}
                    />
                    <Area
                      type="monotone"
                      dataKey="ensembleScore"
                      stroke="#0F766E"
                      fill="#0F766E"
                      fillOpacity={0.14}
                      strokeWidth={1.75}
                      name="Azimuth Ensemble (0–1)"
                      connectNulls={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="h-[135px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f4f4f5" />
                    <XAxis
                      dataKey="gcPercent"
                      type="number"
                      domain={[0, 100]}
                      name="GC Content"
                      unit="%"
                      tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                      axisLine={{ stroke: "#e4e4e7" }}
                      tickLine={false}
                    />
                    <YAxis
                      dataKey="ensembleScore"
                      type="number"
                      domain={[0, 1]}
                      name="Azimuth Ensemble"
                      tick={{ fill: "#52525b", fontSize: 10, fontFamily: "Geist Mono" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      cursor={{ strokeDasharray: "3 3", stroke: "#e4e4e7" }}
                    />
                    <Scatter
                      name="GC% vs Azimuth Score"
                      data={analytics.efficiencyScatter}
                      fill="#0F766E"
                    />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div className="h-[280px] rounded-xl bg-zinc-50 border border-zinc-200/70 flex flex-col items-center justify-center p-6 text-center">
              <Sparkle size={20} className="text-zinc-400 mb-2" />
              <span className="font-sans text-xs font-medium text-zinc-700">
                Efficiency Scatter Unavailable
              </span>
              <span className="font-sans text-[11px] text-zinc-500 mt-1 max-w-xs">
                Candidates in this project lack persisted ML efficiency scores.
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
