import "dotenv/config";
import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { buildCandidateAnalyticsData, type PersistedCandidateRow } from "../client/src/lib/analyticsChartHelpers";

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createCaller(opts: { id: number; openId: string; name: string; role?: "user" | "admin" }) {
  const user: AuthenticatedUser = {
    id: opts.id,
    openId: opts.openId,
    email: `${opts.openId.replace(/[^a-z0-9]/gi, "")}@targetx.bio`,
    name: opts.name,
    loginMethod: opts.openId.startsWith("local:") ? "local" : "manus",
    role: opts.role ?? "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  const ctx: TrpcContext = {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as TrpcContext["res"],
  };

  return appRouter.createCaller(ctx);
}

describe("TargetX Analytics Charts — Helper & Live Database Verification", () => {
  it("handles zero candidates cleanly without fabricating synthetic data", () => {
    const summary = buildCandidateAnalyticsData([]);
    expect(summary.totalCandidates).toBe(0);
    expect(summary.rankProfile).toHaveLength(0);
    expect(summary.mlComparison).toHaveLength(0);
    expect(summary.efficiencyScatter).toHaveLength(0);
    expect(summary.deepSpCas9Available).toBe(false);
    expect(summary.deepSpCas9Points).toHaveLength(0);
    expect(summary.deepSpCas9Mean).toBeNull();
    expect(summary.mlAvailability.scoredCandidatesCount).toBe(0);
  });

  it("omits unavailable model scores cleanly instead of inventing zeros", () => {
    const rows: PersistedCandidateRow[] = [
      {
        id: 1,
        guideName: "gRNA_01",
        guideSequence: "ATGGAACGTTCTAGCCGTCA",
        gcContent: 0.55,
        finalRank: 1,
        confidence: "high",
        randomForestScore: 0.612,
        xgboostScore: 0.598,
        lightgbmScore: null, // e.g. failed / omitted model
        ensembleScore: 0.602,
        deepSpCas9Score: null, // DeepSpCas9 unavailable
        heuristicScore: null,
      },
      {
        id: 2,
        guideName: "gRNA_02",
        guideSequence: "GTCAGGGTAAGCGGCGGGGC",
        gcContent: 0.7,
        finalRank: 2,
        confidence: "medium",
        randomForestScore: null,
        xgboostScore: null,
        lightgbmScore: null,
        ensembleScore: null,
        deepSpCas9Score: null,
        heuristicScore: null,
      },
    ];

    const summary = buildCandidateAnalyticsData(rows);
    expect(summary.totalCandidates).toBe(2);
    expect(summary.mlAvailability.randomForest).toBe(true);
    expect(summary.mlAvailability.gbr).toBe(true);
    expect(summary.mlAvailability.lightgbm).toBe(false);
    expect(summary.mlAvailability.ensemble).toBe(true);
    expect(summary.mlAvailability.scoredCandidatesCount).toBe(1);
    expect(summary.mlComparison).toHaveLength(1);
    expect(summary.mlComparison[0].lightgbm).toBeNull();
    expect(summary.deepSpCas9Available).toBe(false);
    expect(summary.efficiencyScatter).toHaveLength(1);
  });

  it("supports dynamic candidate counts (not hardcoded to 192)", () => {
    for (const count of [4, 37, 250]) {
      const rows: PersistedCandidateRow[] = Array.from({ length: count }, (_, idx) => ({
        id: idx + 1,
        guideName: `gRNA_${idx + 1}`,
        guideSequence: "ATGGAACGTTCTAGCCGTCA",
        gcContent: 0.5,
        finalRank: idx + 1,
        confidence: idx < 5 ? "high" : "medium",
        randomForestScore: 0.5,
        xgboostScore: 0.48,
        lightgbmScore: 0.52,
        ensembleScore: 0.503,
        deepSpCas9Score: 45.2,
      }));
      const summary = buildCandidateAnalyticsData(rows, { mlSliceLimit: 12 });
      expect(summary.totalCandidates).toBe(count);
      expect(summary.rankProfile).toHaveLength(count);
      expect(summary.efficiencyScatter).toHaveLength(count);
      expect(summary.deepSpCas9ScoredCount).toBe(count);
      expect(summary.efficiencyBins.reduce((s, b) => s + b.count, 0)).toBe(count);
    }
  });

  it("loads all 192 real persisted candidates for Project #268 via tRPC and builds matching chart datasets", async () => {
    const caller = createCaller({ id: 52, openId: "local:manu", name: "Manu" });

    const listRes = await caller.projects.list({ limit: 100 });
    expect(listRes.projects.some((p) => p.id === 268)).toBe(true);

    const project = await caller.projects.get({ projectId: 268 });
    expect(project.id).toBe(268);

    const candidates = await caller.candidates.list({
      projectId: 268,
      sortBy: "finalRank",
      sortOrder: "asc",
      limit: 1000,
    });
    expect(candidates).toHaveLength(192);

    const analytics = buildCandidateAnalyticsData(candidates, { mlSliceLimit: 12 });
    expect(analytics.totalCandidates).toBe(192);
    expect(analytics.rankProfile).toHaveLength(192);
    expect(analytics.mlComparison).toHaveLength(12);
    expect(analytics.mlAvailability.randomForest).toBe(true);
    expect(analytics.mlAvailability.gbr).toBe(true);
    expect(analytics.mlAvailability.lightgbm).toBe(true);
    expect(analytics.mlAvailability.ensemble).toBe(true);
    expect(analytics.deepSpCas9Available).toBe(true);
    expect(analytics.deepSpCas9ScoredCount).toBe(192);
    expect(analytics.efficiencyScatter).toHaveLength(192);
    // Top guide ML values match exact persisted row
    expect(analytics.mlComparison[0].guide).toBe(candidates[0].guideName);
    expect(analytics.mlComparison[0].ensemble).toBeCloseTo(candidates[0].ensembleScore!, 3);
  });

  it("switches dynamically between Project #268 (192), Project #267 (52), Project #39 (4), and Project #21 (0)", async () => {
    const caller = createCaller({ id: 52, openId: "local:manu", name: "Manu" });

    const expected: Array<{ projectId: number; count: number }> = [
      { projectId: 268, count: 192 },
      { projectId: 267, count: 52 },
      { projectId: 39, count: 4 },
      { projectId: 21, count: 0 },
    ];

    for (const item of expected) {
      const cands = await caller.candidates.list({
        projectId: item.projectId,
        sortBy: "finalRank",
        sortOrder: "asc",
        limit: 1000,
      });
      expect(cands).toHaveLength(item.count);
      const chart = buildCandidateAnalyticsData(cands);
      expect(chart.totalCandidates).toBe(item.count);
      expect(chart.rankProfile).toHaveLength(item.count);
    }
  });

  it("continues to enforce IDOR isolation for non-local external user accounts", async () => {
    const externalAdversary = createCaller({
      id: 9982,
      openId: "test-idor-user-9982",
      name: "Adversary User B",
    });

    await expect(externalAdversary.projects.get({ projectId: 268 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(externalAdversary.candidates.list({ projectId: 268 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
