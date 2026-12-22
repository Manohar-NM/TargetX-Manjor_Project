import { spawn } from "child_process";
import fs from "fs";
import { getGenomeReferenceStatus, normalizeAssemblyKey } from "./genomeRegistry";
import { getPythonBinary } from "./mlPredictor";
import {
  scanFastaOffTargetsStreaming,
  scoreAndSummarizeCandidateOffTargets,
  type CandidateOffTargetSummary,
  type OffTargetCandidateQuery,
  type RawGenomicAlignmentHit,
} from "./streamingOfftargetScanner";

export type Stage6AssessmentState =
  | "PENDING"
  | "RUNNING"
  | "ASSESSED_WITH_HITS"
  | "ASSESSED_ZERO_HITS"
  | "UNASSESSED"
  | "PARTIAL"
  | "FAILED";

export interface Stage6AssessmentOptions {
  candidates: OffTargetCandidateQuery[];
  genome?: string | null;
  organism?: string | null;
  maxMismatches?: number;
  pamRule?: "NGG" | "NRG";
  workerUrlOverride?: string | null;
  onProgress?: (message: string) => void;
}

export interface Stage6AssessmentResult {
  assessmentState: Stage6AssessmentState;
  engine: string;
  assemblyId: string;
  maxMismatches: number;
  pamRule: "NGG" | "NRG";
  bulgesSupported: boolean;
  referenceSource: string;
  referenceChecksum: string | null;
  candidatesEvaluated: number;
  candidatesSkipped: number;
  onTargetRecoveredCount: number;
  totalOffTargetSitesFound: number;
  durationMs: number;
  summaries: CandidateOffTargetSummary[];
  reason: string;
  error?: string;
}

interface RemoteWorkerHit {
  candidateId: string;
  chromosome: string;
  position: number;
  endPosition?: number;
  strand: "+" | "-";
  matchedSequence23: string;
  spacer20?: string;
  pam3?: string;
  mismatchCount: number;
  mismatchPositions?: number[];
  isOnTarget?: boolean;
  nearbyGene?: string | null;
  isInCodingRegion?: boolean;
}

async function annotateHitsWithSqlite(
  hits: RawGenomicAlignmentHit[],
  sqlitePath: string
): Promise<void> {
  if (!sqlitePath || !fs.existsSync(sqlitePath) || hits.length === 0) return;

  const uniqueCoords = hits.slice(0, 1500).map((h, idx) => ({
    idx,
    chrom: h.chromosome,
    start: h.position,
    end: h.endPosition,
  }));

  const pyScript = `
import json, sqlite3, sys
db_path = sys.argv[1]
queries = json.loads(sys.stdin.read())
conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
cur = conn.cursor()
out = {}
for q in queries:
    cur.execute(
        "SELECT symbol, gene_id, biotype FROM genes WHERE chrom = ? AND start_pos <= ? AND end_pos >= ? LIMIT 1",
        (q["chrom"], q["end"], q["start"]),
    )
    row = cur.fetchone()
    if row:
        label = row[0] or row[1]
        out[str(q["idx"])] = {"gene": label, "coding": (row[2] == "protein_coding")}
    else:
        cur.execute(
            "SELECT symbol, gene_id, start_pos, end_pos FROM genes WHERE chrom = ? AND start_pos <= ? AND end_pos >= ? ORDER BY ABS(start_pos - ?) LIMIT 1",
            (q["chrom"], q["end"] + 5000, max(1, q["start"] - 5000), q["start"]),
        )
        near = cur.fetchone()
        if near:
            out[str(q["idx"])] = {"gene": f"near {near[0] or near[1]}", "coding": False}
conn.close()
print(json.dumps(out))
`.trim();

  await new Promise<void>((resolve) => {
    const pyBin = getPythonBinary();
    const child = spawn(pyBin, ["-c", pyScript, sqlitePath], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    let stdout = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve();
    }, 8000);

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve();
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout) as Record<string, { gene?: string; coding?: boolean }>;
        for (const [idxStr, info] of Object.entries(parsed)) {
          const hit = hits[Number(idxStr)];
          if (hit && info) {
            hit.nearbyGene = info.gene ?? null;
            hit.isInCodingRegion = Boolean(info.coding);
          }
        }
      } catch {
        // Optional annotation step; never fail alignment on missing sqlite
      }
      resolve();
    });

    try {
      child.stdin.write(JSON.stringify(uniqueCoords));
      child.stdin.end();
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function buildUnassessedResult(params: {
  assemblyId: string;
  maxMismatches: number;
  pamRule: "NGG" | "NRG";
  candidates: OffTargetCandidateQuery[];
  reason: string;
  referenceSource: string;
  durationMs: number;
  state?: "UNASSESSED" | "FAILED";
  error?: string;
}): Stage6AssessmentResult {
  return {
    assessmentState: params.state ?? "UNASSESSED",
    engine: params.state === "FAILED" ? "TargetX-OffTarget-Engine" : "None (Index Unavailable)",
    assemblyId: params.assemblyId,
    maxMismatches: params.maxMismatches,
    pamRule: params.pamRule,
    bulgesSupported: false,
    referenceSource: params.referenceSource,
    referenceChecksum: null,
    candidatesEvaluated: 0,
    candidatesSkipped: params.candidates.length,
    onTargetRecoveredCount: 0,
    totalOffTargetSitesFound: 0,
    durationMs: params.durationMs,
    summaries: params.candidates.map((c) => ({
      candidateId: c.id,
      dbId: c.dbId,
      onTargetRecovered: false,
      totalOfftargetSites: 0,
      seedMismatchCount: 0,
      maxCfdScore: null,
      aggregateMitScore: null,
      offTargetRisk: "unassessed",
      hits: [],
    })),
    reason: params.reason,
    error: params.error,
  };
}

/**
 * Executes genuine genome-wide Stage 6 off-target assessment using Idea A + Idea B:
 * 1. Idea B (Remote Worker): If TARGETX_OFFTARGET_WORKER_URL is configured, delegates
 *    alignment to the dedicated off-target microservice (keeping main server RAM flat).
 * 2. Idea A (Local Low-RAM Streaming Scanner): If a SHA-256 verified reference FASTA is
 *    staged locally, runs the streaming 2-bit pigeonhole scanner (< 20 MB RAM) and optional
 *    SQLite gene annotation.
 * 3. Honest UNASSESSED / FAILED states: Never fabricates zero off-target risk when no
 *    verified reference or worker exists.
 */
export async function assessProjectOffTargets(
  options: Stage6AssessmentOptions
): Promise<Stage6AssessmentResult> {
  const t0 = Date.now();
  const assemblyId = normalizeAssemblyKey(options.genome, options.organism) || options.genome || "UNKNOWN";
  const maxMismatches = Math.max(0, Math.min(options.maxMismatches ?? 3, 5));
  const pamRule = options.pamRule || "NGG";
  const workerUrl = (
    options.workerUrlOverride ??
    process.env.TARGETX_OFFTARGET_WORKER_URL ??
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  const eligibleCandidates = options.candidates.filter(
    (c) =>
      typeof c.guideSequence === "string" &&
      /^[ACGTUacgtu]{20}$/.test(c.guideSequence.trim())
  );
  const skippedCount = options.candidates.length - eligibleCandidates.length;

  if (eligibleCandidates.length === 0) {
    return {
      assessmentState: "ASSESSED_ZERO_HITS",
      engine: workerUrl ? "Remote Worker (Skipped: 0 eligible guides)" : "Streaming Scanner (0 eligible guides)",
      assemblyId,
      maxMismatches,
      pamRule,
      bulgesSupported: false,
      referenceSource: "No eligible 20-nt spacers to search",
      referenceChecksum: null,
      candidatesEvaluated: 0,
      candidatesSkipped: skippedCount,
      onTargetRecoveredCount: 0,
      totalOffTargetSitesFound: 0,
      durationMs: Date.now() - t0,
      summaries: [],
      reason: "Zero eligible 20-nt gRNA spacers supplied to Stage 6.",
    };
  }

  // ── TIER 1: Idea B Dedicated Off-Target Worker Microservice ──
  if (workerUrl) {
    options.onProgress?.(`Dispatching ${eligibleCandidates.length} guides to off-target worker (${assemblyId})...`);
    const timeoutMs = Number(process.env.TARGETX_OFFTARGET_WORKER_TIMEOUT_MS || 600000);
    const deadline = Date.now() + timeoutMs;

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const token = (process.env.TARGETX_OFFTARGET_WORKER_TOKEN || "").trim();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const requestPayload = JSON.stringify({
        assemblyId,
        organism: options.organism,
        maxMismatches,
        pamRule,
        guides: eligibleCandidates.map((c) => ({
          id: c.id,
          guideSequence: c.guideSequence.trim().toUpperCase(),
          chromosome: c.chromosome,
          startPosition: c.startPosition,
          endPosition: c.endPosition,
          strand: c.strand,
          genomicCoordinatesVerified: Boolean(c.genomicCoordinatesVerified),
        })),
      });

      type WorkerAlignPayload = {
        status?: "running" | "assessed" | "unassessed" | "failed";
        jobId?: string;
        progressMessage?: string;
        engine?: string;
        assemblyId?: string;
        referenceSource?: string;
        referenceChecksum?: string | null;
        reason?: string;
        error?: string;
        hitsByCandidate?: Record<string, RemoteWorkerHit[]>;
      };

      let data: WorkerAlignPayload | null = null;

      // Prefer async job queue (avoids reverse-proxy timeouts on multi-GB genomes like Human GRCh38)
      const jobResp = await fetch(`${workerUrl}/jobs`, {
        method: "POST",
        headers,
        body: requestPayload,
        signal: AbortSignal.timeout(Math.min(30000, timeoutMs)),
      });

      if (jobResp.status === 404 || jobResp.status === 405) {
        // Fallback to synchronous /align endpoint for direct/legacy workers
        const syncResp = await fetch(`${workerUrl}/align`, {
          method: "POST",
          headers,
          body: requestPayload,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!syncResp.ok) {
          const errText = await syncResp.text().catch(() => "");
          return buildUnassessedResult({
            assemblyId,
            maxMismatches,
            pamRule,
            candidates: options.candidates,
            referenceSource: `Worker ${workerUrl}`,
            reason: `Off-target worker failed with HTTP ${syncResp.status}: ${errText.slice(0, 200)}`,
            error: `Worker HTTP ${syncResp.status}`,
            durationMs: Date.now() - t0,
            state: "FAILED",
          });
        }
        data = (await syncResp.json()) as WorkerAlignPayload;
      } else if (!jobResp.ok) {
        const errText = await jobResp.text().catch(() => "");
        return buildUnassessedResult({
          assemblyId,
          maxMismatches,
          pamRule,
          candidates: options.candidates,
          referenceSource: `Worker ${workerUrl}`,
          reason: `Off-target worker job dispatch failed with HTTP ${jobResp.status}: ${errText.slice(0, 200)}`,
          error: `Worker HTTP ${jobResp.status}`,
          durationMs: Date.now() - t0,
          state: "FAILED",
        });
      } else {
        const queued = (await jobResp.json()) as WorkerAlignPayload;
        if (queued.status !== "running" || !queued.jobId) {
          data = queued;
        } else {
          let lastProgress = queued.progressMessage || `Running ${assemblyId} scan on off-target worker...`;
          options.onProgress?.(lastProgress);

          const pollIntervalMs = process.env.VITEST ? 100 : 1500;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, pollIntervalMs));
            const pollResp = await fetch(`${workerUrl}/jobs/${encodeURIComponent(queued.jobId)}`, {
              method: "GET",
              headers,
              signal: AbortSignal.timeout(15000),
            });
            if (!pollResp.ok) {
              const errText = await pollResp.text().catch(() => "");
              return buildUnassessedResult({
                assemblyId,
                maxMismatches,
                pamRule,
                candidates: options.candidates,
                referenceSource: `Worker ${workerUrl}`,
                reason: `Worker job poll failed with HTTP ${pollResp.status}: ${errText.slice(0, 200)}`,
                error: `Worker Poll HTTP ${pollResp.status}`,
                durationMs: Date.now() - t0,
                state: "FAILED",
              });
            }
            const jobState = (await pollResp.json()) as WorkerAlignPayload;
            if (jobState.progressMessage && jobState.progressMessage !== lastProgress) {
              lastProgress = jobState.progressMessage;
              options.onProgress?.(lastProgress);
            }
            if (jobState.status !== "running") {
              data = jobState;
              break;
            }
          }

          if (!data) {
            return buildUnassessedResult({
              assemblyId,
              maxMismatches,
              pamRule,
              candidates: options.candidates,
              referenceSource: `Worker ${workerUrl}`,
              reason: `Off-target worker job ${queued.jobId} timed out after ${timeoutMs}ms.`,
              error: "Worker job timed out",
              durationMs: Date.now() - t0,
              state: "FAILED",
            });
          }
        }
      }

      if (data.status === "unassessed") {
        return buildUnassessedResult({
          assemblyId: data.assemblyId || assemblyId,
          maxMismatches,
          pamRule,
          candidates: options.candidates,
          referenceSource: data.referenceSource || `Worker ${workerUrl}`,
          reason: data.reason || `Reference assembly ${assemblyId} is not staged on off-target worker.`,
          durationMs: Date.now() - t0,
          state: "UNASSESSED",
        });
      }

      if (data.status === "failed" || !data.hitsByCandidate) {
        return buildUnassessedResult({
          assemblyId,
          maxMismatches,
          pamRule,
          candidates: options.candidates,
          referenceSource: data.referenceSource || `Worker ${workerUrl}`,
          reason: data.error || data.reason || "Remote off-target worker returned invalid payload.",
          error: data.error || "Invalid worker response",
          durationMs: Date.now() - t0,
          state: "FAILED",
        });
      }

      const hitsMap = new Map<string, RawGenomicAlignmentHit[]>();
      for (const cand of eligibleCandidates) {
        const rawList = data.hitsByCandidate[cand.id] || [];
        hitsMap.set(
          cand.id,
          rawList.map((h) => ({
            candidateId: cand.id,
            chromosome: h.chromosome,
            position: h.position,
            endPosition: h.endPosition ?? h.position + 22,
            strand: h.strand,
            matchedSequence23: h.matchedSequence23,
            spacer20: h.spacer20 || h.matchedSequence23.slice(0, 20),
            pam3: h.pam3 || h.matchedSequence23.slice(20, 23),
            mismatchCount: h.mismatchCount,
            mismatchPositions: h.mismatchPositions || [],
            isOnTarget: Boolean(h.isOnTarget),
            nearbyGene: h.nearbyGene ?? null,
            isInCodingRegion: Boolean(h.isInCodingRegion),
          }))
        );
      }

      const summaries = scoreAndSummarizeCandidateOffTargets(eligibleCandidates, hitsMap);
      const totalHits = summaries.reduce((acc, s) => acc + s.totalOfftargetSites, 0);
      const onTargetRecoveredCount = summaries.filter((s) => s.onTargetRecovered).length;

      return {
        assessmentState: totalHits > 0 ? "ASSESSED_WITH_HITS" : "ASSESSED_ZERO_HITS",
        engine: data.engine || "TargetX-Remote-Streaming-Worker",
        assemblyId: data.assemblyId || assemblyId,
        maxMismatches,
        pamRule,
        bulgesSupported: false,
        referenceSource: data.referenceSource || `Remote worker (${workerUrl})`,
        referenceChecksum: data.referenceChecksum ?? null,
        candidatesEvaluated: eligibleCandidates.length,
        candidatesSkipped: skippedCount,
        onTargetRecoveredCount,
        totalOffTargetSitesFound: totalHits,
        durationMs: Date.now() - t0,
        summaries,
        reason: `Completed genome-wide off-target scan via worker (${eligibleCandidates.length} guides, <= ${maxMismatches} mismatches, ${totalHits} off-target sites found).`,
      };
    } catch (err) {
      const msg = (err as Error).message || "Worker request failed";
      return buildUnassessedResult({
        assemblyId,
        maxMismatches,
        pamRule,
        candidates: options.candidates,
        referenceSource: `Worker ${workerUrl}`,
        reason: `Remote off-target worker error: ${msg}`,
        error: msg,
        durationMs: Date.now() - t0,
        state: "FAILED",
      });
    }
  }

  // ── TIER 2: Idea A Local Staged Genome + Low-Memory Streaming Scanner ──
  const registry = await getGenomeReferenceStatus(assemblyId, options.organism);
  const hasVerifiedLocalFasta =
    Boolean(registry.verifiedFastaSha256) &&
    Boolean(registry.fastaPath) &&
    fs.existsSync(registry.fastaPath) &&
    registry.status !== "unverified";

  if (!hasVerifiedLocalFasta) {
    return buildUnassessedResult({
      assemblyId: registry.assemblyId || assemblyId,
      maxMismatches,
      pamRule,
      candidates: options.candidates,
      referenceSource: registry.source || "Not staged",
      reason:
        registry.statusReason ||
        `No whole-genome off-target worker (TARGETX_OFFTARGET_WORKER_URL) or locally staged FASTA available for ${assemblyId}.`,
      durationMs: Date.now() - t0,
      state: registry.status === "unverified" ? "FAILED" : "UNASSESSED",
      error: registry.status === "unverified" ? registry.statusReason : undefined,
    });
  }

  try {
    options.onProgress?.(
      `Scanning ${registry.assemblyId} genome (${registry.totalContigs} contigs, <= ${maxMismatches} mismatches)...`
    );

    const scanResult = await scanFastaOffTargetsStreaming(eligibleCandidates, {
      fastaPath: registry.fastaPath,
      assemblyId: registry.assemblyId,
      maxMismatches,
      pamRule,
    });

    const allOffTargetHits: RawGenomicAlignmentHit[] = [];
    for (const list of Array.from(scanResult.rawHitsByCandidate.values())) {
      for (const h of list) {
        if (!h.isOnTarget) allOffTargetHits.push(h);
      }
    }

    if (registry.annotationPath && fs.existsSync(registry.annotationPath) && allOffTargetHits.length > 0) {
      options.onProgress?.(`Annotating ${allOffTargetHits.length} off-target hits against gene index...`);
      await annotateHitsWithSqlite(allOffTargetHits, registry.annotationPath);
    }

    const summaries = scoreAndSummarizeCandidateOffTargets(
      eligibleCandidates,
      scanResult.rawHitsByCandidate
    );
    const totalHits = summaries.reduce((acc, s) => acc + s.totalOfftargetSites, 0);
    const onTargetRecoveredCount = summaries.filter((s) => s.onTargetRecovered).length;

    return {
      assessmentState: totalHits > 0 ? "ASSESSED_WITH_HITS" : "ASSESSED_ZERO_HITS",
      engine: scanResult.engine,
      assemblyId: registry.assemblyId,
      maxMismatches,
      pamRule,
      bulgesSupported: false,
      referenceSource: `${registry.source} (${registry.assemblyAccession})`,
      referenceChecksum: registry.verifiedFastaSha256,
      candidatesEvaluated: eligibleCandidates.length,
      candidatesSkipped: skippedCount,
      onTargetRecoveredCount,
      totalOffTargetSitesFound: totalHits,
      durationMs: Date.now() - t0,
      summaries,
      reason: `Genome-wide ${scanResult.engine} completed over ${scanResult.contigsScanned} contigs (${scanResult.totalBasesScanned.toLocaleString()} bp) with <= ${maxMismatches} mismatches (${totalHits} potential off-target sites found).`,
    };
  } catch (scanErr) {
    const msg = (scanErr as Error).message || "Streaming genome scan failed";
    return buildUnassessedResult({
      assemblyId: registry.assemblyId,
      maxMismatches,
      pamRule,
      candidates: options.candidates,
      referenceSource: registry.source,
      reason: `Genome scan execution failed: ${msg}`,
      error: msg,
      durationMs: Date.now() - t0,
      state: "FAILED",
    });
  }
}
