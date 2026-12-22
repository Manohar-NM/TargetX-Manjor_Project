import { eq, desc, and, or, gte, lte, inArray, count, sql } from "drizzle-orm";
import { drizzle, MySql2Database } from "drizzle-orm/mysql2";
import {
  InsertUser,
  users,
  localCredentials,
  projects,
  pipelineStages,
  grnaCandidates,
  offTargetSites,
  shapResults,
  reports,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { localStore } from "./_core/localStore";

import mysql from "mysql2/promise";
import fs from "fs";
import path from "path";

let _pool: mysql.Pool | null = null;
let _db: (MySql2Database<any> & { $client: any }) | null = null;

function buildMysqlSslOptions(hostname: string, rawUrl: string): mysql.SslOptions | undefined {
  const isAiven = hostname.endsWith(".aivencloud.com");
  if (isAiven) {
    const caPath = path.resolve(process.cwd(), "certs", "aiven-ca.pem");
    if (fs.existsSync(caPath)) {
      return {
        ca: fs.readFileSync(caPath, "utf-8"),
        rejectUnauthorized: true,
      };
    }
  }

  const isLocal = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  const requiresTls =
    hostname.includes("tidbcloud.com") ||
    /ssl-mode=(REQUIRED|VERIFY_CA|VERIFY_IDENTITY)/i.test(rawUrl) ||
    /ssl=/i.test(rawUrl) ||
    (!isLocal && process.env.DATABASE_SSL !== "false");

  if (!requiresTls) return undefined;

  const customCaPath = process.env.DATABASE_SSL_CA
    ? path.resolve(process.cwd(), process.env.DATABASE_SSL_CA)
    : null;
  if (customCaPath && fs.existsSync(customCaPath)) {
    return {
      ca: fs.readFileSync(customCaPath, "utf-8"),
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    };
  }

  return {
    minVersion: "TLSv1.2",
    rejectUnauthorized: true,
  };
}

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const rawUrl = process.env.DATABASE_URL.trim();
      const cleanUrl = rawUrl
        .replace(/\?ssl-mode=[^&]+(&|$)/i, "?")
        .replace(/\?ssl=[^&]+(&|$)/i, "?")
        .replace(/\?$/, "");
      const u = new URL(cleanUrl.replace(/^mysql:/, "http:"));

      const poolOptions: mysql.PoolOptions = {
        host: u.hostname,
        port: parseInt(u.port || "3306", 10),
        user: decodeURIComponent(u.username),
        password: decodeURIComponent(u.password),
        database: u.pathname.slice(1),
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
      };

      const sslOptions = buildMysqlSslOptions(u.hostname, rawUrl);
      if (sslOptions) {
        poolOptions.ssl = sslOptions;
      }

      _pool = mysql.createPool(poolOptions);
      _db = drizzle(_pool);
    } catch (error) {
      console.warn("[Database] Failed to initialize connection pool:", error);
      _pool = null;
      _db = null;
    }
  }
  return _db;
}

export function getDbPool(): mysql.Pool | null {
  return _pool;
}

/**
 * Gracefully shuts down the MySQL connection pool.
 */
export async function closeDatabasePool(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    _db = null;
  }
}

/**
 * Diagnostics probe: checks DNS and TCP/TLS connectivity to the database
 */
export async function checkDatabaseHealth(): Promise<{
  connected: boolean;
  host: string;
  port: number;
  error?: string;
}> {
  const cleanUrl = (process.env.DATABASE_URL || "").replace(/\?ssl-mode=REQUIRED(&|$)/, "").replace(/\?$/, "");
  let host = "unknown";
  let port = 3306;
  try {
    const u = new URL(cleanUrl.replace(/^mysql:/, "http:"));
    host = u.hostname;
    port = parseInt(u.port || "3306", 10);
  } catch {}

  const db = await getDb();
  if (!db || !_pool) {
    return {
      connected: false,
      host,
      port,
      error: "Database pool not initialized (DATABASE_URL missing or malformed)",
    };
  }

  try {
    const conn = await _pool.getConnection();
    try {
      await conn.ping();
      return { connected: true, host, port };
    } finally {
      conn.release();
    }
  } catch (err) {
    const message = (err as Error).message;
    return { connected: false, host, port, error: message };
  }
}

/* ──────────────────────────────────────────────────────────────────────────────
   USER QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

let _localCredsTableEnsured = false;

export async function ensureLocalCredentialsTable(): Promise<void> {
  if (_localCredsTableEnsured) return;
  await getDb();
  if (!_pool) return;
  await _pool.query(`
    CREATE TABLE IF NOT EXISTS \`localCredentials\` (
      \`id\` int AUTO_INCREMENT NOT NULL,
      \`openId\` varchar(64) NOT NULL,
      \`username\` varchar(128) NOT NULL,
      \`email\` varchar(320),
      \`passwordHash\` varchar(256) NOT NULL,
      \`createdAt\` timestamp NOT NULL DEFAULT (now()),
      \`updatedAt\` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT \`localCredentials_id\` PRIMARY KEY(\`id\`),
      CONSTRAINT \`localCredentials_openId_unique\` UNIQUE(\`openId\`)
    )
  `);
  _localCredsTableEnsured = true;
}

export async function getLocalCredentialByIdentifier(identifier: string) {
  const db = await getDb();
  if (!db) return undefined;
  await ensureLocalCredentialsTable();
  const normalized = identifier.trim().toLowerCase();
  const openIdCandidate = normalized.startsWith("local:") ? normalized : `local:${normalized}`;
  const rows = await db
    .select()
    .from(localCredentials)
    .where(
      or(
        eq(localCredentials.openId, openIdCandidate),
        sql`LOWER(${localCredentials.username}) = ${normalized}`,
        sql`LOWER(${localCredentials.email}) = ${normalized}`
      )
    )
    .limit(1);
  return rows.length > 0 ? rows[0] : undefined;
}

export async function upsertLocalCredential(input: {
  openId: string;
  username: string;
  email: string | null;
  passwordHash: string;
}): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await ensureLocalCredentialsTable();
  await db
    .insert(localCredentials)
    .values({
      openId: input.openId,
      username: input.username,
      email: input.email,
      passwordHash: input.passwordHash,
    })
    .onDuplicateKeyUpdate({
      set: {
        username: input.username,
        email: input.email,
        passwordHash: input.passwordHash,
      },
    });
}

/* ──────────────────────────────────────────────────────────────────────────────
   PROJECT QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

export async function createProject(input: {
  userId: number;
  name: string;
  description?: string;
  organism: string;
  genome?: string;
  pamType?: string;
  inputMode: "nlp" | "gene" | "sequence";
  inputText: string;
  targetGene?: string;
  targetSequence?: string;
}) {
  const db = await getDb();
  if (!db) return localStore.createProject(input);

  const [newProject] = await db
    .insert(projects)
    .values({
      userId: input.userId,
      name: input.name,
      description: input.description || null,
      organism: input.organism,
      genome: input.genome || "hg38",
      pamType: input.pamType || "NGG",
      inputMode: input.inputMode,
      inputText: input.inputText,
      targetGene: input.targetGene || null,
      targetSequence: input.targetSequence || null,
      status: "draft",
    })
    .$returningId();

  return { id: newProject.id };
}

export async function getProjectById(
  projectId: number,
  userId?: number,
  options?: { includeLegacyWorkspaceUserId?: boolean }
) {
  const db = await getDb();
  if (!db) return localStore.getProjectById(projectId, userId);

  const conditions = [eq(projects.id, projectId)];
  if (userId) {
    if (options?.includeLegacyWorkspaceUserId && userId !== 1) {
      conditions.push(inArray(projects.userId, [userId, 1]));
    } else {
      conditions.push(eq(projects.userId, userId));
    }
  }

  const result = await db.select().from(projects).where(and(...conditions)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUserProjects(
  userId: number,
  limit = 100,
  offset = 0,
  options?: { includeLegacyWorkspaceUserId?: boolean }
) {
  const db = await getDb();
  if (!db) return localStore.getUserProjects(userId, limit, offset);

  const ownerCondition =
    options?.includeLegacyWorkspaceUserId && userId !== 1
      ? inArray(projects.userId, [userId, 1])
      : eq(projects.userId, userId);

  const [result, countResult] = await Promise.all([
    db
      .select()
      .from(projects)
      .where(ownerCondition)
      .orderBy(desc(projects.updatedAt))
      .limit(limit)
      .offset(offset),
    db.select({ count: count() }).from(projects).where(ownerCondition),
  ]);

  return { projects: result, total: countResult[0]?.count ?? 0 };
}

export async function updateProjectStatus(projectId: number, status: "draft" | "running" | "complete" | "error") {
  const db = await getDb();
  if (!db) {
    localStore.updateProjectStatus(projectId, status);
    return;
  }
  await db.update(projects).set({ status, updatedAt: new Date() }).where(eq(projects.id, projectId));
}

export async function updateProjectMetadata(
  projectId: number,
  update: {
    targetGene?: string;
    organism?: string;
    genome?: string;
    targetSequence?: string;
    description?: string;
  }
) {
  const db = await getDb();
  if (!db) return;
  const setValues: Record<string, unknown> = { updatedAt: new Date() };
  if (update.targetGene !== undefined) setValues.targetGene = update.targetGene.slice(0, 64);
  if (update.organism !== undefined) setValues.organism = update.organism.slice(0, 128);
  if (update.genome !== undefined) setValues.genome = update.genome.slice(0, 64);
  if (update.targetSequence !== undefined) setValues.targetSequence = update.targetSequence;
  if (update.description !== undefined) setValues.description = update.description;
  await db.update(projects).set(setValues).where(eq(projects.id, projectId));
}

export async function deleteProject(projectId: number, userId: number) {
  const db = await getDb();
  if (!db) {
    localStore.deleteProject(projectId, userId);
    return;
  }
  await db.delete(projects).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
}

/* ──────────────────────────────────────────────────────────────────────────────
   PIPELINE STAGE QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

export async function createPipelineStage(input: {
  projectId: number;
  stageName: string;
  stageOrder: number;
  inputSummary?: string;
  outputSummary?: string;
  outputData?: Record<string, unknown>;
}) {
  const db = await getDb();
  if (!db) return localStore.createPipelineStage(input);

  const [newStage] = await db
    .insert(pipelineStages)
    .values({
      projectId: input.projectId,
      stageName: input.stageName as any,
      status: "pending",
      stageOrder: input.stageOrder,
      inputSummary: input.inputSummary || null,
      outputSummary: input.outputSummary || null,
      outputData: input.outputData || null,
      startedAt: null,
    })
    .$returningId();

  return { id: newStage.id };
}

export async function createPipelineStagesBatch(
  inputs: Array<{
    projectId: number;
    stageName: string;
    stageOrder: number;
    inputSummary?: string;
    outputSummary?: string;
    outputData?: Record<string, unknown>;
  }>
) {
  if (inputs.length === 0) return [];
  const db = await getDb();
  if (!db) return localStore.createPipelineStagesBatch(inputs);

  const inserted = await db
    .insert(pipelineStages)
    .values(
      inputs.map((input) => ({
        projectId: input.projectId,
        stageName: input.stageName as any,
        status: "pending" as const,
        stageOrder: input.stageOrder,
        inputSummary: input.inputSummary || null,
        outputSummary: input.outputSummary || null,
        outputData: input.outputData || null,
        startedAt: null,
      }))
    )
    .$returningId();

  return inserted.map((row) => ({ id: row.id }));
}

export async function updatePipelineStage(stageId: number, update: {
  status?: "pending" | "running" | "complete" | "partial" | "error";
  outputSummary?: string;
  outputData?: Record<string, unknown>;
  startedAt?: Date | null;
  completedAt?: Date | null;
  error?: string;
}) {
  const db = await getDb();
  if (!db) {
    localStore.updatePipelineStage(stageId, update);
    return;
  }

  const setValues: Record<string, unknown> = {};
  if (update.status !== undefined) setValues.status = update.status;
  if (update.outputSummary !== undefined) setValues.outputSummary = update.outputSummary;
  if (update.outputData !== undefined) setValues.outputData = update.outputData;
  if (update.startedAt !== undefined) setValues.startedAt = update.startedAt;
  if (update.completedAt !== undefined) setValues.completedAt = update.completedAt;
  if (update.error !== undefined) setValues.error = update.error;

  await db.update(pipelineStages).set(setValues).where(eq(pipelineStages.id, stageId));
}

export async function getPipelineStages(projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getPipelineStages(projectId);
  return db
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.projectId, projectId))
    .orderBy(pipelineStages.stageOrder);
}

export async function getPipelineStageById(stageId: number) {
  const db = await getDb();
  if (!db) return localStore.getPipelineStageById(stageId);
  const result = await db
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.id, stageId))
    .limit(1);
  return result[0];
}

/* ──────────────────────────────────────────────────────────────────────────────
   gRNA CANDIDATE QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

const ALLOWED_CANDIDATE_FEATURE_KEYS = [
  "position1A",
  "position1G",
  "position1T",
  "position1C",
  "position2A",
  "position2G",
  "position2T",
  "position2C",
  "gcContentSkew",
  "firstNucleotideA",
  "firstNucleotideT",
  "firstNucleotideG",
  "firstNucleotideC",
  "dinucleotideAA",
  "dinucleotideTT",
  "dinucleotideGG",
  "dinucleotideCC",
  "dinucleotideAT",
  "dinucleotideGC",
  "trimerGC",
  "trimerAA",
  "trimerGG",
  "trimerTT",
  "selfComplementarity",
  "tm",
  "homopolymerRunMax",
  "pamDistance",
  "hasPolyT",
  "position20G",
  "heuristicScore",
] as const;

function sanitizeCandidateFeatures(features?: Record<string, number>) {
  const mapped: Record<string, number> = {};
  if (!features) return mapped;
  for (const key of ALLOWED_CANDIDATE_FEATURE_KEYS) {
    const val = features[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      mapped[key] = val;
    }
  }
  return mapped;
}

export async function createGrnaCandidate(input: {
  projectId: number;
  guideName: string;
  guideSequence: string;
  pamSequence?: string;
  chromosome?: string | null;
  startPosition?: number;
  endPosition?: number;
  strand?: string;
  gcContent: number;
  features?: Record<string, number>;
  scores?: {
    xgboostScore?: number | null;
    lightgbmScore?: number | null;
    randomForestScore?: number | null;
    ensembleScore?: number | null;
    deepSpCas9Score?: number | null;
  };
  finalRank?: number;
  confidence?: "high" | "medium" | "low";
  totalOfftargetSites?: number;
  offTargetRisk?: "low" | "medium" | "high" | "unassessed";
  seedMismatchCount?: number;
}) {
  const db = await getDb();
  if (!db) return localStore.createGrnaCandidate(input);

  const [newCandidate] = await db
    .insert(grnaCandidates)
    .values({
      projectId: input.projectId,
      guideName: input.guideName,
      guideSequence: input.guideSequence,
      pamSequence: input.pamSequence || "NGG",
      chromosome: input.chromosome || null,
      startPosition: input.startPosition || null,
      endPosition: input.endPosition || null,
      strand: input.strand || "+",
      gcContent: input.gcContent,
      ...sanitizeCandidateFeatures(input.features),
      xgboostScore: input.scores?.xgboostScore ?? null,
      lightgbmScore: input.scores?.lightgbmScore ?? null,
      randomForestScore: input.scores?.randomForestScore ?? null,
      ensembleScore: input.scores?.ensembleScore ?? null,
      deepSpCas9Score: input.scores?.deepSpCas9Score ?? null,
      finalRank: input.finalRank || 0,
      confidence: input.confidence || "medium",
      totalOfftargetSites: input.totalOfftargetSites ?? 0,
      offTargetRisk: input.offTargetRisk || "unassessed",
      seedMismatchCount: input.seedMismatchCount ?? 0,
    })
    .$returningId();

  return { id: newCandidate.id };
}

export async function createGrnaCandidatesBatch(
  items: Array<{
    projectId: number;
    guideName: string;
    guideSequence: string;
    pamSequence?: string;
    chromosome?: string | null;
    startPosition?: number;
    endPosition?: number;
    strand?: string;
    gcContent: number;
    features?: Record<string, number>;
    scores?: {
      xgboostScore?: number | null;
      lightgbmScore?: number | null;
      randomForestScore?: number | null;
      ensembleScore?: number | null;
      deepSpCas9Score?: number | null;
    };
    finalRank?: number;
    confidence?: "high" | "medium" | "low";
    totalOfftargetSites?: number;
    offTargetRisk?: "low" | "medium" | "high" | "unassessed";
    seedMismatchCount?: number;
  }>
): Promise<number[]> {
  if (items.length === 0) return [];
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const rows = items.map((input) => ({
    projectId: input.projectId,
    guideName: input.guideName,
    guideSequence: input.guideSequence,
    pamSequence: input.pamSequence || "NGG",
    chromosome: input.chromosome || null,
    startPosition: input.startPosition || null,
    endPosition: input.endPosition || null,
    strand: input.strand || "+",
    gcContent: input.gcContent,
    ...sanitizeCandidateFeatures(input.features),
    xgboostScore: input.scores?.xgboostScore ?? null,
    lightgbmScore: input.scores?.lightgbmScore ?? null,
    randomForestScore: input.scores?.randomForestScore ?? null,
    ensembleScore: input.scores?.ensembleScore ?? null,
    deepSpCas9Score: input.scores?.deepSpCas9Score ?? null,
    finalRank: input.finalRank || 0,
    confidence: input.confidence || "medium",
    totalOfftargetSites: input.totalOfftargetSites ?? 0,
    offTargetRisk: input.offTargetRisk || "unassessed",
    seedMismatchCount: input.seedMismatchCount ?? 0,
  }));

  const inserted = await db.insert(grnaCandidates).values(rows).$returningId();
  return inserted.map((r) => r.id);
}

export async function getProjectCandidates(projectId: number, options?: {
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  limit?: number;
  offset?: number;
  confidenceFilter?: "high" | "medium" | "low";
}) {
  const db = await getDb();
  if (!db) return localStore.getProjectCandidates(projectId, options);

  const conditions = [eq(grnaCandidates.projectId, projectId)];
  if (options?.confidenceFilter) {
    conditions.push(eq(grnaCandidates.confidence, options.confidenceFilter));
  }

  const orderByClause =
    options?.sortBy === "ensembleScore"
      ? options.sortOrder === "asc"
        ? grnaCandidates.ensembleScore
        : desc(grnaCandidates.ensembleScore)
      : options?.sortBy === "gcContent"
        ? options.sortOrder === "asc"
          ? grnaCandidates.gcContent
          : desc(grnaCandidates.gcContent)
        : grnaCandidates.finalRank;

  return db
    .select()
    .from(grnaCandidates)
    .where(and(...conditions))
    .orderBy(orderByClause)
    .limit(options?.limit ?? 1000)
    .offset(options?.offset ?? 0);
}

export async function getCandidateById(candidateId: number, projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getCandidateById(candidateId, projectId);
  const result = await db
    .select()
    .from(grnaCandidates)
    .where(and(eq(grnaCandidates.id, candidateId), eq(grnaCandidates.projectId, projectId)))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getProjectStats(projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getProjectStats(projectId);

  const stats = await db
    .select({
      totalCandidates: count(),
      avgEnsembleScore: sql<number>`AVG(${grnaCandidates.ensembleScore})`,
      avgGcContent: sql<number>`AVG(${grnaCandidates.gcContent})`,
      highConfidence: sql<number>`SUM(CASE WHEN ${grnaCandidates.confidence} = 'high' THEN 1 ELSE 0 END)`,
      lowOfftargetRisk: sql<number>`SUM(CASE WHEN ${grnaCandidates.offTargetRisk} = 'low' THEN 1 ELSE 0 END)`,
    })
    .from(grnaCandidates)
    .where(eq(grnaCandidates.projectId, projectId));

  return stats[0] ?? null;
}

/* ──────────────────────────────────────────────────────────────────────────────
   OFF-TARGET SITE QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

export async function createOffTargetSite(input: {
  candidateId: number;
  projectId: number;
  chromosome: string;
  position: number;
  strand?: string;
  mismatchCount: number;
  mismatchPositions?: number[];
  pamSequence?: string;
  cleavageProbability?: number;
  severity?: "safe" | "caution" | "risk" | "critical";
  genomicContext?: string;
  isInCodingRegion?: boolean;
}) {
  const db = await getDb();
  if (!db) return localStore.createOffTargetSite(input);

  const [newSite] = await db
    .insert(offTargetSites)
    .values({
      candidateId: input.candidateId,
      projectId: input.projectId,
      chromosome: input.chromosome,
      position: input.position,
      strand: input.strand || "+",
      mismatchCount: input.mismatchCount,
      mismatchPositions: input.mismatchPositions || null,
      pamSequence: input.pamSequence || null,
      cleavageProbability: input.cleavageProbability ?? 0,
      severity: input.severity || "safe",
      genomicContext: input.genomicContext || null,
      isInCodingRegion: input.isInCodingRegion ? 1 : 0,
    })
    .$returningId();

  return { id: newSite.id };
}

export async function createOffTargetSitesBatch(
  items: Array<{
    candidateId: number;
    projectId: number;
    chromosome: string;
    position: number;
    strand?: string;
    mismatchCount: number;
    mismatchPositions?: number[];
    pamSequence?: string;
    cleavageProbability?: number;
    severity?: "safe" | "caution" | "risk" | "critical";
    genomicContext?: string;
    isInCodingRegion?: boolean;
  }>
): Promise<number[]> {
  if (items.length === 0) return [];
  const db = await getDb();
  if (!db) return localStore.createOffTargetSitesBatch(items);

  const ids: number[] = [];
  const chunkSize = 400;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize).map((input) => ({
      candidateId: input.candidateId,
      projectId: input.projectId,
      chromosome: input.chromosome.slice(0, 8),
      position: input.position,
      strand: (input.strand || "+").slice(0, 1),
      mismatchCount: input.mismatchCount,
      mismatchPositions: input.mismatchPositions || null,
      pamSequence: input.pamSequence ? input.pamSequence.slice(0, 3) : null,
      cleavageProbability: input.cleavageProbability ?? 0,
      severity: input.severity || "safe",
      genomicContext: input.genomicContext ? input.genomicContext.slice(0, 128) : null,
      isInCodingRegion: input.isInCodingRegion ? 1 : 0,
    }));
    const inserted = await db.insert(offTargetSites).values(chunk).$returningId();
    for (const r of inserted) ids.push(r.id);
  }
  return ids;
}

export async function updateCandidateOffTargetSummariesBatch(
  projectId: number,
  summaries: Array<{
    candidateId: number;
    totalOfftargetSites: number;
    offTargetRisk: "low" | "medium" | "high" | "unassessed";
    seedMismatchCount: number;
  }>
): Promise<void> {
  if (summaries.length === 0) return;
  const db = await getDb();
  if (!db) {
    localStore.updateCandidateOffTargetSummariesBatch(projectId, summaries);
    return;
  }

  // Update in bounded concurrent chunks so large candidate counts finish rapidly without overwhelming pool connections
  const batchSize = 20;
  for (let i = 0; i < summaries.length; i += batchSize) {
    const slice = summaries.slice(i, i + batchSize);
    await Promise.all(
      slice.map((s) =>
        db
          .update(grnaCandidates)
          .set({
            totalOfftargetSites: s.totalOfftargetSites,
            offTargetRisk: s.offTargetRisk,
            seedMismatchCount: s.seedMismatchCount,
          })
          .where(and(eq(grnaCandidates.id, s.candidateId), eq(grnaCandidates.projectId, projectId)))
      )
    );
  }
}

export async function getCandidateOffTargets(candidateId: number, projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getCandidateOffTargets(candidateId, projectId);
  return db
    .select()
    .from(offTargetSites)
    .where(and(eq(offTargetSites.candidateId, candidateId), eq(offTargetSites.projectId, projectId)))
    .orderBy(offTargetSites.severity);
}

export async function getOffTargetStats(projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getOffTargetStats(projectId);

  const stats = await db
    .select({
      totalSites: count(),
      safeCount: sql<number>`SUM(CASE WHEN ${offTargetSites.severity} = 'safe' THEN 1 ELSE 0 END)`,
      cautionCount: sql<number>`SUM(CASE WHEN ${offTargetSites.severity} = 'caution' THEN 1 ELSE 0 END)`,
      riskCount: sql<number>`SUM(CASE WHEN ${offTargetSites.severity} = 'risk' THEN 1 ELSE 0 END)`,
      criticalCount: sql<number>`SUM(CASE WHEN ${offTargetSites.severity} = 'critical' THEN 1 ELSE 0 END)`,
      avgMismatches: sql<number>`AVG(${offTargetSites.mismatchCount})`,
    })
    .from(offTargetSites)
    .where(eq(offTargetSites.projectId, projectId));

  return stats[0] ?? null;
}

/* ──────────────────────────────────────────────────────────────────────────────
   EMPIRICAL FEATURE ATTRIBUTION QUERIES (Preserving SHAP table schema for backward compatibility)
   ────────────────────────────────────────────────────────────────────────────── */

/**
 * Stores sequence feature attribution results.
 * TargetX uses empirical Rule Set 2 feature weights (GC balance, termination signals, seed nucleotides).
 * The table and field names ('shapResults', 'shapValue') are retained strictly for backward compatibility
 * without introducing destructive migrations.
 */
export async function createShapResult(input: {
  candidateId: number;
  projectId: number;
  featureName: string;
  shapValue: number;
  featureValue?: number;
  contribution?: number;
  direction?: "positive" | "negative";
  attributionType?: "tree_shap" | "heuristic";
  modelName?: string | null;
}) {
  const db = await getDb();
  if (!db) return localStore.createShapResult(input);

  const [newResult] = await db
    .insert(shapResults)
    .values({
      candidateId: input.candidateId,
      projectId: input.projectId,
      featureName: input.featureName,
      shapValue: input.shapValue,
      featureValue: input.featureValue ?? 0,
      contribution: input.contribution ?? 0,
      direction: input.direction || "positive",
      attributionType: input.attributionType || "heuristic",
      modelName: input.modelName || null,
    })
    .$returningId();

  return { id: newResult.id };
}

export async function createShapResultsBatch(
  items: Array<{
    candidateId: number;
    projectId: number;
    featureName: string;
    shapValue: number;
    featureValue?: number;
    contribution?: number;
    direction?: "positive" | "negative";
    attributionType?: "tree_shap" | "heuristic";
    modelName?: string | null;
  }>
): Promise<number[]> {
  if (items.length === 0) return [];
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const rows = items.map((input) => ({
    candidateId: input.candidateId,
    projectId: input.projectId,
    featureName: input.featureName,
    shapValue: input.shapValue,
    featureValue: input.featureValue ?? 0,
    contribution: input.contribution ?? 0,
    direction: input.direction || "positive",
    attributionType: input.attributionType || "heuristic",
    modelName: input.modelName || null,
  }));

  const inserted = await db.insert(shapResults).values(rows).$returningId();
  return inserted.map((r) => r.id);
}

export async function getCandidateShapResults(candidateId: number, projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getCandidateShapResults(candidateId, projectId);
  return db
    .select()
    .from(shapResults)
    .where(and(eq(shapResults.candidateId, candidateId), eq(shapResults.projectId, projectId)))
    .orderBy(desc(shapResults.shapValue));
}

export async function getProjectShapSummary(projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getProjectShapSummary(projectId);
  return db
    .select({
      featureName: shapResults.featureName,
      avgShapValue: sql<number>`AVG(${shapResults.shapValue})`,
      avgFeatureValue: sql<number>`AVG(${shapResults.featureValue})`,
      attributionType: sql<string>`MAX(${shapResults.attributionType})`,
      modelName: sql<string | null>`MAX(${shapResults.modelName})`,
      candidateCount: sql<number>`COUNT(DISTINCT ${shapResults.candidateId})`,
    })
    .from(shapResults)
    .where(eq(shapResults.projectId, projectId))
    .groupBy(shapResults.featureName)
    .orderBy(desc(sql<number>`AVG(ABS(${shapResults.shapValue}))`));
}

/* ──────────────────────────────────────────────────────────────────────────────
   REPORT QUERIES
   ────────────────────────────────────────────────────────────────────────────── */

export async function createReport(input: {
  projectId: number;
  reportTitle: string;
  executiveSummary?: string;
  methodology?: string;
  results?: Record<string, unknown>;
  topCandidates?: Record<string, unknown>[];
  recommendations?: string;
}) {
  const db = await getDb();
  if (!db) return localStore.createReport(input);

  const [newReport] = await db
    .insert(reports)
    .values({
      projectId: input.projectId,
      reportTitle: input.reportTitle,
      executiveSummary: input.executiveSummary || null,
      methodology: input.methodology || null,
      results: input.results || null,
      topCandidates: input.topCandidates || null,
      recommendations: input.recommendations || null,
    })
    .$returningId();

  return { id: newReport.id };
}

export async function getProjectReport(projectId: number) {
  const db = await getDb();
  if (!db) return localStore.getProjectReport(projectId);
  const result = await db
    .select()
    .from(reports)
    .where(eq(reports.projectId, projectId))
    .orderBy(desc(reports.generatedAt))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}
