import "dotenv/config";
import { describe, expect, it, afterAll } from "vitest";
import { appRouter } from "./routers";
import * as db from "./db";
import type { TrpcContext } from "./_core/context";
import { TRPCError } from "@trpc/server";
import { ENV } from "./_core/env";

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createCallerForUser(id: number, name: string) {
  const user: AuthenticatedUser = {
    id,
    openId: `test-idor-user-${id}`,
    email: `user${id}@targetx.bio`,
    name,
    loginMethod: "manus",
    role: "user",
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };

  const ctx: TrpcContext = {
    user,
    req: {
      protocol: "https",
      headers: {},
    } as TrpcContext["req"],
    res: {
      clearCookie: () => {},
    } as TrpcContext["res"],
  };

  return { caller: appRouter.createCaller(ctx), user };
}

describe("TargetX Phase 4.6: Cross-User IDOR Security & Authorization Suite", () => {
  const USER_A_ID = 9981;
  const USER_B_ID = 9982;

  const { caller: callerA } = createCallerForUser(USER_A_ID, "Researcher User A");
  const { caller: callerB } = createCallerForUser(USER_B_ID, "Adversary User B");

  let projectAId: number;
  let stageAId: number;
  let candidateAId: number;

  afterAll(async () => {
    // Teardown test projects created during IDOR tests
    if (projectAId) {
      try {
        await db.deleteProject(projectAId, USER_A_ID);
      } catch {
        // Ignore deletion cleanup error
      }
    }
  });

  it("User A creates a private project and child records", async () => {
    // User A creates Project
    const project = await callerA.projects.create({
      name: "User A Confidential CRISPR Project",
      description: "Proprietary target locus analysis",
      organism: "Homo sapiens",
      genome: "hg38",
      pamType: "NGG",
      inputMode: "sequence",
      inputText: "ATGGAACGTTCTAGCCGTCAGGGTAAGCGGCGGGGCCGGCCCCCCAAAAGGGGGCCAGCCGCAGCTGCCGCAGCAGCCACCACCACCGCCGCGGCGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAG",
    });

    expect(project).toBeDefined();
    expect(project.id).toBeGreaterThan(0);
    projectAId = project.id;

    // User A creates a pipeline stage
    const stage = await callerA.pipeline.createStage({
      projectId: projectAId,
      stageName: "pam_detection",
      stageOrder: 2,
      inputSummary: "Target scan",
    });
    expect(stage.id).toBeGreaterThan(0);
    stageAId = stage.id;

    // User A creates a candidate
    const candidate = await callerA.candidates.create({
      projectId: projectAId,
      guideName: "gRNA_Confidential_01",
      guideSequence: "GTCAGGGTAAGCGGCGGGGC",
      pamSequence: "CGG",
      gcContent: 0.70,
      scores: {
        randomForestScore: 0.654,
        ensembleScore: 0.678,
      },
      finalRank: 1,
    });
    expect(candidate.id).toBeGreaterThan(0);
    candidateAId = candidate.id;

    // User A creates SHAP attribution
    await callerA.shap.create({
      projectId: projectAId,
      candidateId: candidateAId,
      featureName: "gc_content",
      shapValue: 0.25,
      direction: "positive",
    });

    // User A creates Report
    await callerA.reports.create({
      projectId: projectAId,
      reportTitle: "Confidential Research Summary",
      executiveSummary: "Confidential analysis for User A only.",
    });
  });

  it("User B cannot access or enumerate User A project records via projects router", async () => {
    // projects.get
    await expect(callerB.projects.get({ projectId: projectAId })).rejects.toThrow(TRPCError);
    await expect(callerB.projects.get({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // projects.updateStatus
    await expect(
      callerB.projects.updateStatus({ projectId: projectAId, status: "complete" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // projects.stats
    await expect(callerB.projects.stats({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // projects.delete: Calling delete on another user's project must not delete User A's project
    await callerB.projects.delete({ projectId: projectAId });
    // Verify User A still has the project
    const projectStillExists = await callerA.projects.get({ projectId: projectAId });
    expect(projectStillExists).toBeDefined();
    expect(projectStillExists.id).toBe(projectAId);
  });

  it("User B cannot access or tamper with User A pipeline stages", async () => {
    // pipeline.getStages
    await expect(callerB.pipeline.getStages({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // pipeline.createStage
    await expect(
      callerB.pipeline.createStage({
        projectId: projectAId,
        stageName: "ranking",
        stageOrder: 7,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // pipeline.updateStage (by stageId)
    await expect(
      callerB.pipeline.updateStage({
        stageId: stageAId,
        status: "complete",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // pipeline.runPipeline
    await expect(
      callerB.pipeline.runPipeline({
        projectId: projectAId,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("User B cannot access or modify User A candidate gRNAs", async () => {
    // candidates.list
    await expect(callerB.candidates.list({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // candidates.get
    await expect(
      callerB.candidates.get({ projectId: projectAId, candidateId: candidateAId })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // candidates.create
    await expect(
      callerB.candidates.create({
        projectId: projectAId,
        guideName: "Hacked_gRNA",
        guideSequence: "AAAAAAAAAAAAAAAAAAAA",
        gcContent: 0.0,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // candidates.stats
    await expect(callerB.candidates.stats({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("User B cannot access or modify User A off-target analysis", async () => {
    // offtarget.listForCandidate
    await expect(
      callerB.offtarget.listForCandidate({ projectId: projectAId, candidateId: candidateAId })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // offtarget.stats
    await expect(callerB.offtarget.stats({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // offtarget.create
    await expect(
      callerB.offtarget.create({
        projectId: projectAId,
        candidateId: candidateAId,
        chromosome: "chr1",
        position: 1000,
        mismatchCount: 1,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("User B cannot access or modify User A feature attribution (SHAP) and reports", async () => {
    // shap.summary
    await expect(callerB.shap.summary({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // shap.getForCandidate
    await expect(
      callerB.shap.getForCandidate({ projectId: projectAId, candidateId: candidateAId })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // shap.create
    await expect(
      callerB.shap.create({
        projectId: projectAId,
        candidateId: candidateAId,
        featureName: "tampered_feature",
        shapValue: 0.99,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // reports.get
    await expect(callerB.reports.get({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // reports.create
    await expect(
      callerB.reports.create({
        projectId: projectAId,
        reportTitle: "Tampered Report",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // demo.seedProject
    await expect(callerB.demo.seedProject({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("User B cannot access User A candidate records by substituting User B's own valid projectId (cross-project swapping)", async () => {
    // User B creates their own valid project
    const projectB = await callerB.projects.create({
      name: "User B Adversary Project",
      organism: "Homo sapiens",
      inputMode: "sequence",
      inputText: "ATGGAACGTTCTAGCCGTCAGGGTAAGCGGCGGGGCCGGCCCCCCAAAAGGGGGCCAGCCGCAGCTGCCGCAGCAGCCACCACCACCGCCGCGGCGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAG",
    });
    expect(projectB.id).toBeGreaterThan(0);

    try {
      // User B attempts to fetch User A's candidate using User B's own authorized projectId
      // Must throw NOT_FOUND because candidateAId belongs to projectA, not projectB
      await expect(
        callerB.candidates.get({ projectId: projectB.id, candidateId: candidateAId })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // User B attempts to query off-targets for User A's candidate using projectB.id
      const offTargets = await callerB.offtarget.listForCandidate({
        projectId: projectB.id,
        candidateId: candidateAId,
      });
      expect(offTargets).toHaveLength(0);

      // User B attempts to query SHAP for User A's candidate using projectB.id
      const shapResults = await callerB.shap.getForCandidate({
        projectId: projectB.id,
        candidateId: candidateAId,
      });
      expect(shapResults).toHaveLength(0);
    } finally {
      await callerB.projects.delete({ projectId: projectB.id });
    }
  });

  it("User A retains full authorized access to own project, stages, candidates, and reports", async () => {
    // User A can read stages
    const stages = await callerA.pipeline.getStages({ projectId: projectAId });
    expect(stages.length).toBeGreaterThan(0);

    // User A can list candidates
    const candidates = await callerA.candidates.list({ projectId: projectAId });
    expect(candidates).toHaveLength(1);
    expect(candidates[0].guideName).toBe("gRNA_Confidential_01");

    // User A can read SHAP
    const shap = await callerA.shap.getForCandidate({
      projectId: projectAId,
      candidateId: candidateAId,
    });
    expect(shap.length).toBeGreaterThan(0);

    // User A can read report
    const report = await callerA.reports.get({ projectId: projectAId });
    expect(report).toBeDefined();
    expect(report?.reportTitle).toBe("Confidential Research Summary");

    // User A deletes project successfully
    const deleteResult = await callerA.projects.delete({ projectId: projectAId });
    expect(deleteResult.success).toBe(true);

    // After deletion, User A also gets NOT_FOUND
    await expect(callerA.projects.get({ projectId: projectAId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("unauthenticated requests cannot access protected procedures in production, while public procedures remain open", async () => {
    const unauthedCtx: TrpcContext = {
      user: null,
      req: {
        protocol: "https",
        headers: {},
      } as TrpcContext["req"],
      res: {
        clearCookie: () => {},
      } as TrpcContext["res"],
    };
    const unauthedCaller = appRouter.createCaller(unauthedCtx);

    // 1. Legitimate public endpoints are accessible without auth
    const me = await unauthedCaller.auth.me();
    expect(me).toBeNull();

    const logout = await unauthedCaller.auth.logout();
    expect(logout.success).toBe(true);

    const health = await unauthedCaller.system.health({ timestamp: Date.now() });
    expect(health.ok).toBe(true);

    const chatResponse = await unauthedCaller.ai.chat({
      messages: [{ role: "user", content: "What is the model ensemble formula?" }],
    });
    expect(chatResponse.message.content).toContain("ensemble");

    // 2. Protected endpoints reject unauthenticated requests in production
    const prevProd = ENV.isProduction;
    try {
      (ENV as any).isProduction = true;

      await expect(unauthedCaller.projects.list()).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });

      await expect(unauthedCaller.projects.get({ projectId: 1 })).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });

      await expect(unauthedCaller.candidates.list({ projectId: 1 })).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });

      await expect(unauthedCaller.pipeline.getStages({ projectId: 1 })).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });

      await expect(unauthedCaller.reports.get({ projectId: 1 })).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });
    } finally {
      (ENV as any).isProduction = prevProd;
    }
  });
});
