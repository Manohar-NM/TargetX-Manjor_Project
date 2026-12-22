#!/usr/bin/env node
/**
 * TargetX Standalone Multi-Species Off-Target Alignment Worker (Idea A + Idea B)
 *
 * Runs the low-memory (< 25 MB scanning RAM) streaming bit-parallel genome scanner
 * across ANY cellular organism in TargetX's verified NCBI assembly catalog
 * (Human GRCh38, Mouse mm39, Rice IRGSP-1.0, Maize, Wheat, Soybean, Tomato,
 * Zebrafish, Fruit Fly, C. elegans, CHO, E. coli, Yeast, Arabidopsis, Green Algae).
 *
 * Features:
 * - Pre-staged disk FASTA lookup (.fna / .fna.gz)
 * - Automatic official NCBI RefSeq / GenBank resolver + MD5 checksum verification
 * - Compressed .fna.gz LRU disk cache with automatic eviction
 * - Non-blocking async job queue (/jobs & /jobs/:id) + synchronous /align endpoint
 */
import crypto from "crypto";
import fs from "fs";
import http from "http";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8085);
const HOST = process.env.HOST || "0.0.0.0";
const WORKER_TOKEN = (process.env.TARGETX_OFFTARGET_WORKER_TOKEN || "").trim();
const AUTO_FETCH = process.env.TARGETX_GENOME_AUTO_FETCH !== "false";
const MAX_CACHE_BYTES = Number(process.env.TARGETX_MAX_CACHE_MB || 3500) * 1024 * 1024;
const GENOME_BASE_DIR = path.resolve(
  process.env.TARGETX_GENOMES_DIR || path.resolve("/tmp", "targetx-genomes")
);

fs.mkdirSync(GENOME_BASE_DIR, { recursive: true });

let bundlePromise = null;
async function loadModules() {
  if (!bundlePromise) {
    const bundledScanner = path.resolve(__dirname, "dist", "scanner.mjs");
    const bundledCatalog = path.resolve(__dirname, "dist", "catalog.mjs");
    if (fs.existsSync(bundledScanner) && fs.existsSync(bundledCatalog)) {
      bundlePromise = Promise.all([import(bundledScanner), import(bundledCatalog)]).then(
        ([scanner, catalog]) => ({ scanner, catalog })
      );
    } else {
      bundlePromise = Promise.all([
        import("../pipeline/streamingOfftargetScanner.ts"),
        import("../pipeline/genomeCatalog.ts"),
      ]).then(([scanner, catalog]) => ({ scanner, catalog }));
    }
  }
  return bundlePromise;
}

const downloadLocks = new Map();
const jobs = new Map();
let jobCounter = 0;

function findLocalStagedGenome(assemblyId) {
  const slug = String(assemblyId || "").trim().toLowerCase();
  const candidates = [
    path.resolve(GENOME_BASE_DIR, slug),
    path.resolve(__dirname, "..", "..", "datasets", "genomes", slug),
  ];

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    const fnaFile = files.find(
      (f) => f.endsWith(".genomic.fna") || f.endsWith(".fna") || f.endsWith(".fa")
    );
    const gzFile = files.find((f) => f.endsWith("_genomic.fna.gz") || f.endsWith(".fna.gz"));
    const target = fnaFile || gzFile;
    if (target) {
      const fullPath = path.resolve(dir, target);
      const now = new Date();
      try {
        fs.utimesSync(fullPath, now, now);
      } catch {}
      let checksum = null;
      const manifestPath = path.resolve(dir, `${assemblyId}.manifest.json`);
      try {
        if (fs.existsSync(manifestPath)) {
          checksum = JSON.parse(fs.readFileSync(manifestPath, "utf8"))?.fasta?.fastaSha256 ?? null;
        }
      } catch {}
      return { fastaPath: fullPath, checksum };
    }
  }
  return null;
}

function enforceCacheBudget(excludePath) {
  if (!fs.existsSync(GENOME_BASE_DIR)) return;
  const entries = [];
  let totalBytes = 0;

  for (const sub of fs.readdirSync(GENOME_BASE_DIR)) {
    const dir = path.resolve(GENOME_BASE_DIR, sub);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const file of fs.readdirSync(dir)) {
        const fp = path.resolve(dir, file);
        const st = fs.statSync(fp);
        if (st.isFile()) {
          totalBytes += st.size;
          if (fp !== excludePath && !file.endsWith(".tmp")) {
            entries.push({ path: fp, dir, size: st.size, mtimeMs: st.mtimeMs });
          }
        }
      }
    } catch {}
  }

  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const item of entries) {
    if (totalBytes <= MAX_CACHE_BYTES) break;
    try {
      fs.unlinkSync(item.path);
      totalBytes -= item.size;
    } catch {}
  }
}

async function resolveNcbiAssemblyDirUrl(accession) {
  const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=assembly&term=${encodeURIComponent(
    `${accession}[Assembly Accession]`
  )}&retmode=json`;
  const sRes = await fetch(searchUrl, { signal: AbortSignal.timeout(20000) });
  if (!sRes.ok) throw new Error(`NCBI esearch HTTP ${sRes.status}`);
  const sJson = await sRes.json();
  const idList = sJson?.esearchresult?.idlist || [];
  if (idList.length === 0) {
    throw new Error(`Assembly ${accession} not found on NCBI E-utilities`);
  }

  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=assembly&id=${encodeURIComponent(
    idList[0]
  )}&retmode=json`;
  const sumRes = await fetch(sumUrl, { signal: AbortSignal.timeout(20000) });
  if (!sumRes.ok) throw new Error(`NCBI esummary HTTP ${sumRes.status}`);
  const sumJson = await sumRes.json();
  const doc = sumJson?.result?.[idList[0]];
  const rawFtp =
    accession.startsWith("GCF_")
      ? doc?.ftppath_refseq || doc?.ftppath_genbank
      : doc?.ftppath_genbank || doc?.ftppath_refseq;
  if (!rawFtp) {
    throw new Error(`No FTP/HTTPS directory returned for ${accession}`);
  }
  return String(rawFtp).replace(/^ftp:\/\//i, "https://").replace(/\/+$/, "");
}

async function downloadAndVerifyAssembly(catalogEntry, onProgress) {
  const existing = findLocalStagedGenome(catalogEntry.assemblyId);
  if (existing) {
    return {
      assemblyId: catalogEntry.assemblyId,
      fastaPath: existing.fastaPath,
      referenceSource: catalogEntry.source,
      checksum: existing.checksum,
    };
  }

  if (downloadLocks.has(catalogEntry.assemblyId)) {
    return downloadLocks.get(catalogEntry.assemblyId);
  }

  const taskPromise = (async () => {
    const destDir = path.resolve(GENOME_BASE_DIR, catalogEntry.assemblyId.toLowerCase());
    fs.mkdirSync(destDir, { recursive: true });

    let accToUse = catalogEntry.refseqAccession;
    let baseDirUrl = null;
    try {
      onProgress?.(`Resolving official NCBI URL for ${catalogEntry.assemblyId} (${accToUse})...`);
      baseDirUrl = await resolveNcbiAssemblyDirUrl(accToUse);
    } catch (firstErr) {
      const fb = catalogEntry.fallbackAssemblyAccession || catalogEntry.genbankAccession;
      if (!fb || fb === accToUse) throw firstErr;
      accToUse = fb;
      onProgress?.(`Falling back to NCBI accession ${accToUse}...`);
      baseDirUrl = await resolveNcbiAssemblyDirUrl(accToUse);
    }

    const dirName = baseDirUrl.split("/").pop();
    const fnaGzName = `${dirName}_genomic.fna.gz`;
    const md5Url = `${baseDirUrl}/md5checksums.txt`;
    const fnaGzUrl = `${baseDirUrl}/${fnaGzName}`;

    onProgress?.(`Fetching NCBI checksum manifest for ${catalogEntry.assemblyId}...`);
    let expectedMd5 = null;
    try {
      const md5Resp = await fetch(md5Url, { signal: AbortSignal.timeout(20000) });
      if (md5Resp.ok) {
        const txt = await md5Resp.text();
        for (const line of txt.split(/\r?\n/)) {
          const parts = line.trim().split(/\s+/);
          if (parts.length === 2 && parts[1].replace(/^\.\//, "") === fnaGzName) {
            expectedMd5 = parts[0].toLowerCase();
            break;
          }
        }
      }
    } catch {}

    enforceCacheBudget(null);

    const finalPath = path.resolve(destDir, fnaGzName);
    const tmpPath = `${finalPath}.tmp`;
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);

    onProgress?.(
      `Downloading ${catalogEntry.assemblyId} (~${catalogEntry.approxCompressedMb} MB compressed) from NCBI...`
    );

    const fileResp = await fetch(fnaGzUrl, { signal: AbortSignal.timeout(900000) });
    if (!fileResp.ok || !fileResp.body) {
      throw new Error(`Failed to fetch ${fnaGzUrl}: HTTP ${fileResp.status}`);
    }

    const md5Hash = crypto.createHash("md5");
    const shaHash = crypto.createHash("sha256");
    let downloadedBytes = 0;
    const totalBytes = Number(fileResp.headers.get("content-length") || 0);
    let lastReportAt = Date.now();

    const nodeStream = Readable.fromWeb(fileResp.body);
    nodeStream.on("data", (chunk) => {
      downloadedBytes += chunk.length;
      md5Hash.update(chunk);
      shaHash.update(chunk);
      if (Date.now() - lastReportAt > 2000) {
        lastReportAt = Date.now();
        const mb = (downloadedBytes / (1024 * 1024)).toFixed(1);
        const pct = totalBytes > 0 ? ` (${Math.round((downloadedBytes / totalBytes) * 100)}%)` : "";
        onProgress?.(`Downloading ${catalogEntry.assemblyId}: ${mb} MB${pct}...`);
      }
    });

    await pipeline(nodeStream, fs.createWriteStream(tmpPath));

    const actualMd5 = md5Hash.digest("hex").toLowerCase();
    const actualSha256 = shaHash.digest("hex").toLowerCase();
    if (expectedMd5 && actualMd5 !== expectedMd5) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
      throw new Error(
        `NCBI MD5 checksum mismatch for ${fnaGzName}: expected ${expectedMd5}, got ${actualMd5}`
      );
    }

    fs.renameSync(tmpPath, finalPath);
    enforceCacheBudget(finalPath);

    return {
      assemblyId: catalogEntry.assemblyId,
      fastaPath: finalPath,
      referenceSource: `${catalogEntry.source} (${accToUse})`,
      checksum: actualSha256,
    };
  })().finally(() => {
    downloadLocks.delete(catalogEntry.assemblyId);
  });

  downloadLocks.set(catalogEntry.assemblyId, taskPromise);
  return taskPromise;
}

async function resolveGenomeForRequest(assemblyId, organism, onProgress) {
  const { catalog } = await loadModules();
  const entry = catalog.findCatalogEntry(assemblyId, organism);
  const canonicalId = entry?.assemblyId || assemblyId;

  const staged = findLocalStagedGenome(canonicalId);
  if (staged) {
    return {
      assemblyId: canonicalId,
      fastaPath: staged.fastaPath,
      referenceSource: entry?.source || `Local staged ${canonicalId}`,
      checksum: staged.checksum,
    };
  }

  if (!entry || !AUTO_FETCH) {
    return null;
  }

  return downloadAndVerifyAssembly(entry, onProgress);
}

async function executeAlignmentJob(body, onProgress) {
  const { scanner } = await loadModules();
  const resolved = await resolveGenomeForRequest(body.assemblyId, body.organism, onProgress);

  if (!resolved) {
    return {
      status: "unassessed",
      assemblyId: body.assemblyId || "UNKNOWN",
      reason: `No verified NCBI genome entry or staged FASTA available for '${body.assemblyId || body.organism || "UNKNOWN"}'.`,
    };
  }

  let lastChromReport = 0;
  const result = await scanner.scanFastaOffTargetsStreaming(body.guides || [], {
    fastaPath: resolved.fastaPath,
    assemblyId: resolved.assemblyId,
    maxMismatches: body.maxMismatches ?? 3,
    pamRule: body.pamRule || "NGG",
    onChromosome: (chrom) => {
      if (Date.now() - lastChromReport > 1000) {
        lastChromReport = Date.now();
        onProgress?.(`Scanning ${resolved.assemblyId} (${chrom})...`);
      }
    },
  });

  const hitsByCandidate = {};
  for (const [cid, list] of result.rawHitsByCandidate.entries()) {
    hitsByCandidate[cid] = list;
  }

  return {
    status: "assessed",
    engine: result.engine,
    assemblyId: resolved.assemblyId,
    referenceSource: resolved.referenceSource,
    referenceChecksum: resolved.checksum,
    contigsScanned: result.contigsScanned,
    totalBasesScanned: result.totalBasesScanned,
    durationMs: result.durationMs,
    hitsByCandidate,
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c.toString("utf8");
      if (raw.length > 2_000_000) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function checkAuth(req, res) {
  if (!WORKER_TOKEN) return true;
  const auth = String(req.headers.authorization || "");
  if (auth !== `Bearer ${WORKER_TOKEN}`) {
    res.writeHead(401);
    res.end(JSON.stringify({ status: "failed", error: "Unauthorized worker request" }));
    return false;
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && (urlPath === "/health" || urlPath === "/")) {
    const { catalog } = await loadModules();
    const cached = catalog.GENOME_ASSEMBLY_CATALOG.filter((e) =>
      Boolean(findLocalStagedGenome(e.assemblyId))
    ).map((e) => e.assemblyId);
    res.writeHead(200);
    res.end(
      JSON.stringify({
        status: "ok",
        engine: "TargetX-OffTarget-Worker-v2",
        autoFetchEnabled: AUTO_FETCH,
        supportedAssemblies: catalog.GENOME_ASSEMBLY_CATALOG.map((e) => e.assemblyId),
        cachedAssemblies: cached,
      })
    );
    return;
  }

  if (req.method === "POST" && urlPath === "/jobs") {
    if (!checkAuth(req, res)) return;
    try {
      const body = await readJsonBody(req);
      const jobId = `job_${++jobCounter}_${Date.now()}`;
      jobs.set(jobId, {
        jobId,
        status: "running",
        progressMessage: `Queued ${body.assemblyId || "genome"} alignment...`,
        createdAt: Date.now(),
      });

      // Prune old completed jobs (> 15 min)
      for (const [id, j] of jobs.entries()) {
        if (Date.now() - j.createdAt > 15 * 60_000 && j.status !== "running") {
          jobs.delete(id);
        }
      }

      void executeAlignmentJob(body, (msg) => {
        const cur = jobs.get(jobId);
        if (cur) cur.progressMessage = msg;
      })
        .then((result) => {
          jobs.set(jobId, {
            jobId,
            createdAt: jobs.get(jobId)?.createdAt || Date.now(),
            ...result,
          });
        })
        .catch((err) => {
          jobs.set(jobId, {
            jobId,
            createdAt: jobs.get(jobId)?.createdAt || Date.now(),
            status: "failed",
            error: err instanceof Error ? err.message : "Worker alignment error",
          });
        });

      res.writeHead(202);
      res.end(JSON.stringify(jobs.get(jobId)));
    } catch (err) {
      res.writeHead(400);
      res.end(JSON.stringify({ status: "failed", error: err instanceof Error ? err.message : "Bad request" }));
    }
    return;
  }

  if (req.method === "GET" && urlPath.startsWith("/jobs/")) {
    if (!checkAuth(req, res)) return;
    const jobId = decodeURIComponent(urlPath.slice("/jobs/".length));
    const job = jobs.get(jobId);
    if (!job) {
      res.writeHead(404);
      res.end(JSON.stringify({ status: "failed", error: "Job not found" }));
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify(job));
    return;
  }

  if (req.method === "POST" && urlPath === "/align") {
    if (!checkAuth(req, res)) return;
    try {
      const body = await readJsonBody(req);
      const result = await executeAlignmentJob(body);
      res.writeHead(200);
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500);
      res.end(
        JSON.stringify({
          status: "failed",
          error: err instanceof Error ? err.message : "Worker alignment error",
        })
      );
    }
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, HOST, () => {
  console.log(`[Off-Target Worker] Listening on http://${HOST}:${PORT} (autoFetch=${AUTO_FETCH})`);
});
