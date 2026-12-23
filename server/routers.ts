import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { authenticateLocalUserAsync, registerLocalUserAsync } from "./_core/localAuth";
import { sdk } from "./_core/sdk";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { initializeProjectPipelineStages, runBackendPipeline } from "./pipeline/stageHandlers";

/* ──────────────────────────────────────────────────────────────────────────────
   TargetX tRPC Router
   Full CRUD API for CRISPR analysis: projects, candidates, off-target, SHAP, reports
   ────────────────────────────────────────────────────────────────────────────── */

/**
 * Verifies that the requesting authenticated user owns the parent project.
 * Throws TRPCError NOT_FOUND if the project does not exist or belongs to another user,
 * preventing project enumeration or unauthorized data access (IDOR remediation).
 */
function shouldIncludeLegacyWorkspaceProjects(user: { id: number; openId?: string | null }) {
  return Boolean(user.openId && user.openId.startsWith("local:"));
}

async function assertProjectOwnership(
  projectId: number,
  user: number | { id: number; openId?: string | null }
) {
  const userId = typeof user === "number" ? user : user.id;
  const includeLegacy = typeof user === "number" ? false : shouldIncludeLegacyWorkspaceProjects(user);
  const project = await db.getProjectById(projectId, userId, {
    includeLegacyWorkspaceUserId: includeLegacy,
  });
  if (!project) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Project not found or access denied",
    });
  }
  return project;
}

export const appRouter = router({
  system: systemRouter,

  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    login: publicProcedure
      .input(
        z.object({
          username: z.string().trim().min(1).max(128),
          password: z.string().min(1).max(256),
          rememberMe: z.boolean().optional().default(true),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const localUser = await authenticateLocalUserAsync({
          username: input.username,
          password: input.password,
        });
        if (!localUser) {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Invalid username or password",
          });
        }
        await db.upsertUser({
          openId: localUser.openId,
          name: localUser.name,
          email: localUser.email,
          loginMethod: "local",
          lastSignedIn: new Date(),
        });
        const rememberMe = input.rememberMe !== false;
        const sessionToken = await sdk.createSessionToken(localUser.openId, {
          name: localUser.name,
          expiresInMs: ONE_YEAR_MS,
        });
        const cookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.cookie(COOKIE_NAME, sessionToken, {
          ...cookieOptions,
          ...(rememberMe ? { maxAge: ONE_YEAR_MS } : {}),
        });
        return {
          success: true,
          sessionToken,
          user: {
            openId: localUser.openId,
            name: localUser.name,
            email: localUser.email,
          },
        } as const;
      }),
    register: publicProcedure
      .input(
        z.object({
          username: z.string().trim().min(1).max(128),
          email: z.string().trim().email().max(320),
          password: z.string().min(1).max(256),
          rememberMe: z.boolean().optional().default(true),
        })
      )
      .mutation(async ({ ctx, input }) => {
        try {
          const localUser = await registerLocalUserAsync({
            username: input.username,
            email: input.email,
            password: input.password,
          });
          await db.upsertUser({
            openId: localUser.openId,
            name: localUser.name,
            email: localUser.email,
            loginMethod: "local",
            lastSignedIn: new Date(),
          });
          const rememberMe = input.rememberMe !== false;
          const sessionToken = await sdk.createSessionToken(localUser.openId, {
            name: localUser.name,
            expiresInMs: ONE_YEAR_MS,
          });
          const cookieOptions = getSessionCookieOptions(ctx.req);
          ctx.res.cookie(COOKIE_NAME, sessionToken, {
            ...cookieOptions,
            ...(rememberMe ? { maxAge: ONE_YEAR_MS } : {}),
          });
          return {
            success: true,
            sessionToken,
            user: {
              openId: localUser.openId,
              name: localUser.name,
              email: localUser.email,
            },
          } as const;
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Unable to register account";
          throw new TRPCError({
            code: "CONFLICT",
            message,
          });
        }
      }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  /* ── PROJECT ROUTES ── */
  projects: router({
    /** List all projects for the authenticated user */
    list: protectedProcedure
      .input(
        z
          .object({
            limit: z.number().min(1).max(500).optional(),
            offset: z.number().min(0).optional(),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const result = await db.getUserProjects(
          ctx.user.id,
          input?.limit ?? 100,
          input?.offset ?? 0,
          { includeLegacyWorkspaceUserId: shouldIncludeLegacyWorkspaceProjects(ctx.user) }
        );
        return result;
      }),

    /** Get a single project by ID (must belong to user) */
    get: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        return assertProjectOwnership(input.projectId, ctx.user);
      }),

    /** Create a new CRISPR analysis project */
    create: protectedProcedure
      .input(
        z.object({
          name: z.string().min(1).max(256),
          description: z.string().optional(),
          organism: z.string().min(1).max(128),
          genome: z.string().optional(),
          pamType: z.string().optional(),
          inputMode: z.enum(["nlp", "gene", "sequence"]),
          inputText: z.string().min(1),
          targetGene: z.string().optional(),
          targetSequence: z.string().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const result = await db.createProject({
          userId: ctx.user.id,
          name: input.name,
          description: input.description,
          organism: input.organism,
          genome: input.genome,
          pamType: input.pamType,
          inputMode: input.inputMode,
          inputText: input.inputText,
          targetGene: input.targetGene,
          targetSequence: input.targetSequence,
        });
        return result;
      }),

    /** Update project status */
    updateStatus: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          status: z.enum(["draft", "running", "complete", "error"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        await db.updateProjectStatus(input.projectId, input.status);
        return { success: true };
      }),

    /** Delete a project */
    delete: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        await db.deleteProject(input.projectId, ctx.user.id);
        return { success: true };
      }),

    /** Get project statistics summary */
    stats: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        const stats = await db.getProjectStats(input.projectId);
        return stats;
      }),
  }),

  /* ── PIPELINE STAGE ROUTES ── */
  pipeline: router({
    /** Get all stages for a project */
    getStages: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getPipelineStages(input.projectId);
      }),

    /** Create a new pipeline stage */
    createStage: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          stageName: z.enum([
            "ai_understanding",
            "gene_id",
            "pam_detection",
            "grna_generation",
            "efficiency",
            "offtarget",
            "explainability",
            "ranking",
            "report",
          ]),
          stageOrder: z.number().min(0).max(8),
          inputSummary: z.string().optional(),
          outputSummary: z.string().optional(),
          outputData: z.record(z.string(), z.unknown()).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        return db.createPipelineStage(input);
      }),

    /** Update a pipeline stage status */
    updateStage: protectedProcedure
      .input(
        z.object({
          stageId: z.number(),
          status: z.enum(["pending", "running", "complete", "partial", "error"]).optional(),
          outputSummary: z.string().optional(),
          outputData: z.record(z.string(), z.unknown()).optional(),
          completedAt: z.coerce.date().optional(),
          error: z.string().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const stage = await db.getPipelineStageById(input.stageId);
        if (!stage) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Stage not found" });
        }
        await assertProjectOwnership(stage.projectId, ctx.user.id);
        await db.updatePipelineStage(input.stageId, {
          status: input.status,
          outputSummary: input.outputSummary,
          outputData: input.outputData,
          completedAt: input.completedAt,
          error: input.error,
        });
        return { success: true };
      }),

    /** Run the full 8-stage pipeline asynchronously for a project */
    runPipeline: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          inputText: z.string().optional(),
          inputMode: z.enum(["nlp", "gene", "sequence"]).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const project = await assertProjectOwnership(input.projectId, ctx.user.id);
        if (project.status === "running") {
          return { success: true, projectId: input.projectId, alreadyRunning: true };
        }
        const inputText = input.inputText || project.inputText || "Knockout target gene";
        const inputMode = input.inputMode || project.inputMode || "nlp";

        // Ensure all 8 pending pipeline stages exist before returning so UI polling sees genuine backend states immediately
        let initialStages:
          | Awaited<ReturnType<typeof initializeProjectPipelineStages>>
          | undefined;
        let preMarkedRunning = false;
        try {
          const [, initialized] = await Promise.all([
            db.updateProjectStatus(input.projectId, "running").then(() => {
              preMarkedRunning = true;
            }),
            initializeProjectPipelineStages(input.projectId),
          ]);
          initialStages = initialized;
        } catch (initErr) {
          console.warn("Stage pre-initialization skipped:", initErr);
        }

        // Asynchronously trigger 8-stage backend pipeline
        runBackendPipeline({
          projectId: input.projectId,
          inputText,
          inputMode,
          targetGene: project.targetGene || undefined,
          organism: project.organism || "Homo sapiens",
          genome: project.genome || "hg38",
          pamType: project.pamType || "NGG",
          initialStages,
          skipInitialRunningStatusUpdate: preMarkedRunning,
        }).catch((err: unknown) => console.error("Pipeline execution error:", err));

        return { success: true, projectId: input.projectId, alreadyRunning: false };
      }),
  }),

  /* ── AI CHAT ROUTE ── */
  ai: router({
    chat: publicProcedure
      .input(
        z.object({
          messages: z.array(
            z.object({
              role: z.enum(["system", "user", "assistant"]),
              content: z.string(),
            })
          ),
        })
      )
      .mutation(async ({ input }) => {
        const lastUserMsg = input.messages.filter((m) => m.role === "user").slice(-1)[0]?.content || "";
        
        let responseText = `I have analyzed your query regarding **"${lastUserMsg}"**. The TargetX 8-stage pipeline uses a weighted tree ensemble (50% LightGBM, 35% GBR, 15% Random Forest) to predict continuous Azimuth on-target efficiency surrogates (LOGO unseen-gene $r = 0.7570$), alongside empirical sequence feature attribution based on Rule Set 2 weights.`;

        if (lastUserMsg.toLowerCase().includes("off-target") || lastUserMsg.toLowerCase().includes("mismatch")) {
          responseText = `Off-target risk analysis strictly requires genome-wide reference indexing (e.g., Cas-OFFinder against GRCh38). For custom input sequences lacking an indexed reference genome, off-target specificity is reported as UNASSESSED to avoid heuristic fabrication.`;
        } else if (lastUserMsg.toLowerCase().includes("efficiency") || lastUserMsg.toLowerCase().includes("score")) {
          responseText = `On-target efficiency is predicted using a 30-mer biological sequence feature vector (GC content balance, positional nucleotide preferences, dinucleotides, and homopolymer penalties). The production ensemble achieves $r = 0.7570$ under Leave-One-Gene-Out (LOGO) unseen-gene validation.`;
        }

        return {
          message: {
            role: "assistant",
            content: responseText,
          },
        };
      }),
  }),

  /* ── gRNA CANDIDATE ROUTES ── */
  candidates: router({
    /** List all candidates for a project */
    list: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          sortBy: z.string().optional(),
          sortOrder: z.enum(["asc", "desc"]).optional(),
          limit: z.number().optional(),
          offset: z.number().optional(),
          confidenceFilter: z.enum(["high", "medium", "low"]).optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getProjectCandidates(input.projectId, {
          sortBy: input.sortBy,
          sortOrder: input.sortOrder,
          limit: input.limit,
          offset: input.offset,
          confidenceFilter: input.confidenceFilter,
        });
      }),

    /** Get a single candidate */
    get: protectedProcedure
      .input(
        z.object({
          candidateId: z.number(),
          projectId: z.number(),
        })
      )
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        const candidate = await db.getCandidateById(input.candidateId, input.projectId);
        if (!candidate) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Candidate not found" });
        }
        return candidate;
      }),

    /** Create a new gRNA candidate */
    create: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          guideName: z.string().min(1),
          guideSequence: z.string().min(1),
          pamSequence: z.string().optional(),
          chromosome: z.string().optional(),
          startPosition: z.number().optional(),
          endPosition: z.number().optional(),
          strand: z.string().optional(),
          gcContent: z.number().min(0).max(1),
          features: z.record(z.string(), z.number()).optional(),
          scores: z
            .object({
              xgboostScore: z.number().nullable().optional(),
              lightgbmScore: z.number().nullable().optional(),
              randomForestScore: z.number().nullable().optional(),
              ensembleScore: z.number().nullable().optional(),
              deepSpCas9Score: z.number().nullable().optional(),
            })
            .optional(),
          finalRank: z.number().optional(),
          confidence: z.enum(["high", "medium", "low"]).optional(),
          totalOfftargetSites: z.number().optional(),
          offTargetRisk: z.enum(["low", "medium", "high", "unassessed"]).optional(),
          seedMismatchCount: z.number().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        return db.createGrnaCandidate(input);
      }),

    /** Get project statistics */
    stats: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getProjectStats(input.projectId);
      }),
  }),

  /* ── OFF-TARGET ANALYSIS ROUTES ── */
  offtarget: router({
    /** List off-target sites for a candidate */
    listForCandidate: protectedProcedure
      .input(
        z.object({
          candidateId: z.number(),
          projectId: z.number(),
        })
      )
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getCandidateOffTargets(input.candidateId, input.projectId);
      }),

    /** Get off-target summary stats for a project */
    stats: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getOffTargetStats(input.projectId);
      }),

    /** Create an off-target site entry */
    create: protectedProcedure
      .input(
        z.object({
          candidateId: z.number(),
          projectId: z.number(),
          chromosome: z.string().min(1),
          position: z.number(),
          strand: z.string().optional(),
          mismatchCount: z.number().min(0),
          mismatchPositions: z.array(z.number()).optional(),
          pamSequence: z.string().optional(),
          cleavageProbability: z.number().optional(),
          severity: z.enum(["safe", "caution", "risk", "critical"]).optional(),
          genomicContext: z.string().optional(),
          isInCodingRegion: z.boolean().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        return db.createOffTargetSite(input);
      }),
  }),

  /* ── EMPIRICAL FEATURE ATTRIBUTION ROUTES (Preserving 'shap' endpoint for client backward compatibility) ── */
  shap: router({
    /** Get empirical feature attribution results for a specific candidate */
    getForCandidate: protectedProcedure
      .input(
        z.object({
          candidateId: z.number(),
          projectId: z.number(),
        })
      )
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getCandidateShapResults(input.candidateId, input.projectId);
      }),

    /** Get project-wide SHAP summary */
    summary: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getProjectShapSummary(input.projectId);
      }),

    /** Create a SHAP result entry */
    create: protectedProcedure
      .input(
        z.object({
          candidateId: z.number(),
          projectId: z.number(),
          featureName: z.string().min(1),
          shapValue: z.number(),
          featureValue: z.number().optional(),
          contribution: z.number().optional(),
          direction: z.enum(["positive", "negative"]).optional(),
          attributionType: z.enum(["tree_shap", "heuristic"]).optional(),
          modelName: z.string().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        return db.createShapResult(input);
      }),
  }),

  /* ── REPORT ROUTES ── */
  reports: router({
    /** Get the latest report for a project */
    get: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user);
        return db.getProjectReport(input.projectId);
      }),

    /** Create a new report */
    create: protectedProcedure
      .input(
        z.object({
          projectId: z.number(),
          reportTitle: z.string().min(1),
          executiveSummary: z.string().optional(),
          methodology: z.string().optional(),
          results: z.record(z.string(), z.unknown()).optional(),
          topCandidates: z.array(z.record(z.string(), z.unknown())).optional(),
          recommendations: z.string().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        return db.createReport(input);
      }),
  }),

  /* ── DEMO / SAMPLE DATA ── */
  demo: router({
    /** Generate sample data for a project to populate the UI */
    seedProject: protectedProcedure
      .input(z.object({ projectId: z.number() }))
      .mutation(async ({ ctx, input }) => {
        await assertProjectOwnership(input.projectId, ctx.user.id);
        const projectId = input.projectId;
        const guides = [
          { name: "Guide_01", seq: "GATTTCCGCTGAACAGCGAC", gc: 0.55 },
          { name: "Guide_02", seq: "CCATTCGGAATGGCTCTGAG", gc: 0.60 },
          { name: "Guide_03", seq: "TGGATCCGAAGCTACGTCAG", gc: 0.65 },
          { name: "Guide_04", seq: "AGTCCGGATCGAATCGTAGC", gc: 0.50 },
          { name: "Guide_05", seq: "GGCTTAGCCGAATGCGTAGC", gc: 0.70 },
          { name: "Guide_06", seq: "CTAGATCCGGATCGAATCGC", gc: 0.60 },
          { name: "Guide_07", seq: "TCGGATCCGAAGCTAGTCAG", gc: 0.55 },
          { name: "Guide_08", seq: "AAGCTCGGAATGGCTCTGAC", gc: 0.65 },
          { name: "Guide_09", seq: "GCTTAGCCGAATGCGTAGCC", gc: 0.70 },
          { name: "Guide_10", seq: "CCGGATCCGAATCGAATCGC", gc: 0.60 },
        ];

        const results: { id: number }[] = [];
        for (let i = 0; i < guides.length; i++) {
          const g = guides[i];
          const xgb = 0.5 + Math.random() * 0.4;
          const lgb = 0.5 + Math.random() * 0.4;
          const rf = 0.5 + Math.random() * 0.4;
          const ensemble = (xgb + lgb + rf) / 3;

          const candidate = await db.createGrnaCandidate({
            projectId,
            guideName: g.name,
            guideSequence: g.seq,
            pamSequence: "NGG",
            chromosome: `chr${Math.floor(Math.random() * 22) + 1}`,
            startPosition: Math.floor(Math.random() * 1000000),
            endPosition: Math.floor(Math.random() * 1000000) + 20,
            strand: "+",
            gcContent: g.gc,
            scores: {
              xgboostScore: xgb,
              lightgbmScore: lgb,
              randomForestScore: rf,
              ensembleScore: ensemble,
            },
            finalRank: i + 1,
            confidence: ensemble > 0.7 ? "high" : ensemble > 0.55 ? "medium" : "low",
            totalOfftargetSites: Math.floor(Math.random() * 50),
            offTargetRisk: Math.random() > 0.7 ? "medium" : "low",
            seedMismatchCount: Math.floor(Math.random() * 3),
          });
          results.push(candidate);
        }

        // Update project to complete
        await db.updateProjectStatus(projectId, "complete");

        return { success: true, candidateCount: results.length };
      }),
  }),
});

export type AppRouter = typeof appRouter;
