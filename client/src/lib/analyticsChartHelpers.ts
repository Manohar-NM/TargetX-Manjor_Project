/**
 * TargetX Dynamic Candidate Analytics Chart Helpers
 *
 * Transforms persisted `grnaCandidates` rows into Recharts datasets without
 * hardcoding candidate counts (handles 0, 1, 52, 192, or N candidates) and
 * without flattening incompatible model scales or fabricating missing values.
 */

export interface PersistedCandidateRow {
  id: number;
  guideName: string;
  guideSequence: string;
  pamSequence?: string | null;
  gcContent: number;
  heuristicScore?: number | null;
  randomForestScore?: number | null;
  xgboostScore?: number | null; // Persisted GBR (GradientBoostingRegressor) score
  lightgbmScore?: number | null;
  ensembleScore?: number | null;
  deepSpCas9Score?: number | null;
  finalRank?: number | null;
  confidence?: "high" | "medium" | "low" | string | null;
}

export interface RankDistributionBin {
  range: string;
  count: number;
  highConfidence: number;
  mediumConfidence: number;
  lowConfidence: number;
}

export interface RankProfilePoint {
  rank: number;
  guideName: string;
  gcPercent: number;
  ensembleScore: number | null;
  heuristicScore: number | null;
  deepSpCas9Score: number | null;
  confidence: string;
}

export interface MlModelComparisonPoint {
  rank: number;
  guide: string;
  randomForest: number | null;
  gbr: number | null;
  lightgbm: number | null;
  ensemble: number | null;
}

export interface MlModelAvailability {
  randomForest: boolean;
  gbr: boolean;
  lightgbm: boolean;
  ensemble: boolean;
  scoredCandidatesCount: number;
  totalCandidatesCount: number;
}

export interface EfficiencyScatterPoint {
  rank: number;
  name: string;
  gcPercent: number;
  ensembleScore: number;
  confidence: string;
}

export interface DeepSpCas9Point {
  rank: number;
  guide: string;
  deepSpCas9Score: number;
  gcPercent: number;
  confidence: string;
}

export interface AnalyticsChartsSummary {
  totalCandidates: number;
  rankProfile: RankProfilePoint[];
  efficiencyBins: RankDistributionBin[];
  confidenceCounts: { high: number; medium: number; low: number };
  mlComparison: MlModelComparisonPoint[];
  mlAvailability: MlModelAvailability;
  efficiencyScatter: EfficiencyScatterPoint[];
  deepSpCas9Points: DeepSpCas9Point[];
  deepSpCas9Available: boolean;
  deepSpCas9ScoredCount: number;
  deepSpCas9Mean: number | null;
  persistedHeuristicCount: number;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sortByPersistedRank(candidates: PersistedCandidateRow[]): PersistedCandidateRow[] {
  return [...candidates].sort((a, b) => {
    const ra = isFiniteNum(a.finalRank) && a.finalRank > 0 ? a.finalRank : Number.MAX_SAFE_INTEGER;
    const rb = isFiniteNum(b.finalRank) && b.finalRank > 0 ? b.finalRank : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return a.id - b.id;
  });
}

export function buildCandidateAnalyticsData(
  candidates: PersistedCandidateRow[],
  options?: { mlSliceLimit?: number; deepSpCas9SliceLimit?: number }
): AnalyticsChartsSummary {
  const ordered = sortByPersistedRank(candidates);
  const mlSliceLimit = options?.mlSliceLimit ?? 12;
  const deepSliceLimit = options?.deepSpCas9SliceLimit ?? 20;

  const rankProfile: RankProfilePoint[] = ordered.map((c, idx) => ({
    rank: isFiniteNum(c.finalRank) && c.finalRank > 0 ? c.finalRank : idx + 1,
    guideName: c.guideName,
    gcPercent: Math.round((isFiniteNum(c.gcContent) ? c.gcContent : 0) * 100),
    ensembleScore: isFiniteNum(c.ensembleScore) ? parseFloat(c.ensembleScore.toFixed(4)) : null,
    heuristicScore: isFiniteNum(c.heuristicScore) ? parseFloat(c.heuristicScore.toFixed(1)) : null,
    deepSpCas9Score: isFiniteNum(c.deepSpCas9Score) ? parseFloat(c.deepSpCas9Score.toFixed(2)) : null,
    confidence: (c.confidence || "medium").toLowerCase(),
  }));

  // Dynamic Azimuth ensemble score distribution bins across ALL N scored candidates
  const binDefs = [
    { range: "0.00–0.20", min: 0.0, max: 0.2 },
    { range: "0.20–0.40", min: 0.2, max: 0.4 },
    { range: "0.40–0.60", min: 0.4, max: 0.6 },
    { range: "0.60–0.80", min: 0.6, max: 0.8 },
    { range: "0.80–1.00", min: 0.8, max: 1.0001 },
  ];
  const efficiencyBins: RankDistributionBin[] = binDefs.map((b) => ({
    range: b.range,
    count: 0,
    highConfidence: 0,
    mediumConfidence: 0,
    lowConfidence: 0,
  }));

  const confidenceCounts = { high: 0, medium: 0, low: 0 };

  for (const pt of rankProfile) {
    if (pt.confidence === "high") confidenceCounts.high++;
    else if (pt.confidence === "low") confidenceCounts.low++;
    else confidenceCounts.medium++;

    if (pt.ensembleScore !== null) {
      const clamped = Math.max(0, Math.min(1, pt.ensembleScore));
      const binIdx = Math.min(4, Math.floor(clamped * 5));
      efficiencyBins[binIdx].count++;
      if (pt.confidence === "high") efficiencyBins[binIdx].highConfidence++;
      else if (pt.confidence === "low") efficiencyBins[binIdx].lowConfidence++;
      else efficiencyBins[binIdx].mediumConfidence++;
    }
  }

  // ML model comparison (native 0.00-1.00 Azimuth surrogate scale; omit unavailable scores cleanly)
  const mlAvailability: MlModelAvailability = {
    randomForest: ordered.some((c) => isFiniteNum(c.randomForestScore)),
    gbr: ordered.some((c) => isFiniteNum(c.xgboostScore)),
    lightgbm: ordered.some((c) => isFiniteNum(c.lightgbmScore)),
    ensemble: ordered.some((c) => isFiniteNum(c.ensembleScore)),
    scoredCandidatesCount: ordered.filter(
      (c) =>
        isFiniteNum(c.randomForestScore) ||
        isFiniteNum(c.xgboostScore) ||
        isFiniteNum(c.lightgbmScore) ||
        isFiniteNum(c.ensembleScore)
    ).length,
    totalCandidatesCount: ordered.length,
  };

  const mlComparison: MlModelComparisonPoint[] = ordered
    .filter(
      (c) =>
        isFiniteNum(c.randomForestScore) ||
        isFiniteNum(c.xgboostScore) ||
        isFiniteNum(c.lightgbmScore) ||
        isFiniteNum(c.ensembleScore)
    )
    .slice(0, mlSliceLimit)
    .map((c, idx) => ({
      rank: isFiniteNum(c.finalRank) && c.finalRank > 0 ? c.finalRank : idx + 1,
      guide: c.guideName,
      randomForest: isFiniteNum(c.randomForestScore) ? parseFloat(c.randomForestScore.toFixed(3)) : null,
      gbr: isFiniteNum(c.xgboostScore) ? parseFloat(c.xgboostScore.toFixed(3)) : null,
      lightgbm: isFiniteNum(c.lightgbmScore) ? parseFloat(c.lightgbmScore.toFixed(3)) : null,
      ensemble: isFiniteNum(c.ensembleScore) ? parseFloat(c.ensembleScore.toFixed(3)) : null,
    }));

  // GC% vs Efficiency scatter (uses persisted ensembleScore, or persisted randomForestScore if ensemble missing)
  const efficiencyScatter: EfficiencyScatterPoint[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const c = ordered[i];
    const score = isFiniteNum(c.ensembleScore)
      ? c.ensembleScore
      : isFiniteNum(c.randomForestScore)
      ? c.randomForestScore
      : null;
    if (score !== null) {
      efficiencyScatter.push({
        rank: isFiniteNum(c.finalRank) && c.finalRank > 0 ? c.finalRank : i + 1,
        name: c.guideName,
        gcPercent: Math.round((isFiniteNum(c.gcContent) ? c.gcContent : 0) * 100),
        ensembleScore: parseFloat(score.toFixed(3)),
        confidence: (c.confidence || "medium").toLowerCase(),
      });
    }
  }

  // DeepSpCas9 v2 predictions on native 0-100% HEK293T surrogate scale (only where available)
  const deepScoredAll = ordered.filter((c) => isFiniteNum(c.deepSpCas9Score));
  const deepSpCas9Mean =
    deepScoredAll.length > 0
      ? parseFloat(
          (
            deepScoredAll.reduce((acc, c) => acc + (c.deepSpCas9Score as number), 0) /
            deepScoredAll.length
          ).toFixed(1)
        )
      : null;

  const deepSpCas9Points: DeepSpCas9Point[] = deepScoredAll.slice(0, deepSliceLimit).map((c, idx) => ({
    rank: isFiniteNum(c.finalRank) && c.finalRank > 0 ? c.finalRank : idx + 1,
    guide: c.guideName,
    deepSpCas9Score: parseFloat((c.deepSpCas9Score as number).toFixed(1)),
    gcPercent: Math.round((isFiniteNum(c.gcContent) ? c.gcContent : 0) * 100),
    confidence: (c.confidence || "medium").toLowerCase(),
  }));

  const persistedHeuristicCount = ordered.filter((c) => isFiniteNum(c.heuristicScore)).length;

  return {
    totalCandidates: ordered.length,
    rankProfile,
    efficiencyBins,
    confidenceCounts,
    mlComparison,
    mlAvailability,
    efficiencyScatter,
    deepSpCas9Points,
    deepSpCas9Available: deepScoredAll.length > 0,
    deepSpCas9ScoredCount: deepScoredAll.length,
    deepSpCas9Mean,
    persistedHeuristicCount,
  };
}
