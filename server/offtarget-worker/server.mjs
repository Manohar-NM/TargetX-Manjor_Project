#!/usr/bin/env node
/**
 * TargetX Standalone Off-Target Alignment Worker (Idea B + Idea A)
 * Runs the low-memory (< 20 MB scanning RAM) streaming bit-parallel genome scanner
 * on a dedicated microservice container holding verified reference FASTA assemblies,
 * keeping the main Render web server memory footprint minimal.
 */
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8085);
const HOST = process.env.HOST || "0.0.0.0";
const WORKER_TOKEN = (process.env.TARGETX_OFFTARGET_WORKER_TOKEN || "").trim();
const GENOME_BASE_DIR = path.resolve(
  process.env.TARGETX_GENOMES_DIR || path.resolve(__dirname, "..", "..", "datasets", "genomes")
);

// Dynamic import of compiled or tsx-loaded scanner (bundled at Docker build via dist/scanner.mjs)
let scannerPromise = null;
async function loadScanner() {
  if (!scannerPromise) {
    const bundledPath = path.resolve(__dirname, "dist", "scanner.mjs");
    if (fs.existsSync(bundledPath)) {
      scannerPromise = import(bundledPath);
    } else {
      scannerPromise = import("../pipeline/streamingOfftargetScanner.ts");
    }
  }
  return scannerPromise;
}

function resolveGenomeFiles(assemblyId) {
  const norm = String(assemblyId || "").trim().toUpperCase();
  if (norm.includes("IRGSP-1.0") || norm.includes("GCF_001433935")) {
    const dir = path.resolve(GENOME_BASE_DIR, "irgsp-1.0");
    const fastaPath = path.resolve(dir, "IRGSP-1.0.genomic.fna");
    const manifestPath = path.resolve(dir, "IRGSP-1.0.manifest.json");
    if (fs.existsSync(fastaPath)) {
      let checksum = null;
      try {
        if (fs.existsSync(manifestPath)) {
          checksum = JSON.parse(fs.readFileSync(manifestPath, "utf8"))?.fasta?.fastaSha256 ?? null;
        }
      } catch {}
      return {
        assemblyId: "IRGSP-1.0",
        fastaPath,
        referenceSource: "NCBI RefSeq IRGSP-1.0 (GCF_001433935.1)",
        checksum,
      };
    }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
    const irgsp = resolveGenomeFiles("IRGSP-1.0");
    res.writeHead(200);
    res.end(
      JSON.stringify({
        status: "ok",
        engine: "TargetX-OffTarget-Worker-v1",
        stagedAssemblies: irgsp ? [irgsp.assemblyId] : [],
      })
    );
    return;
  }

  if (req.method === "POST" && req.url === "/align") {
    if (WORKER_TOKEN) {
      const auth = String(req.headers.authorization || "");
      if (auth !== `Bearer ${WORKER_TOKEN}`) {
        res.writeHead(401);
        res.end(JSON.stringify({ status: "failed", error: "Unauthorized worker request" }));
        return;
      }
    }

    let bodyRaw = "";
    req.on("data", (chunk) => {
      bodyRaw += chunk.toString("utf8");
      if (bodyRaw.length > 2_000_000) {
        req.destroy();
      }
    });

    req.on("end", async () => {
      try {
        const body = JSON.parse(bodyRaw || "{}");
        const assembly = resolveGenomeFiles(body.assemblyId);
        if (!assembly) {
          res.writeHead(200);
          res.end(
            JSON.stringify({
              status: "unassessed",
              assemblyId: body.assemblyId || "UNKNOWN",
              reason: `Assembly '${body.assemblyId || "UNKNOWN"}' is not staged on this off-target worker.`,
            })
          );
          return;
        }

        const scanner = await loadScanner();
        const result = await scanner.scanFastaOffTargetsStreaming(body.guides || [], {
          fastaPath: assembly.fastaPath,
          assemblyId: assembly.assemblyId,
          maxMismatches: body.maxMismatches ?? 3,
          pamRule: body.pamRule || "NGG",
        });

        const hitsByCandidate = {};
        for (const [cid, list] of result.rawHitsByCandidate.entries()) {
          hitsByCandidate[cid] = list;
        }

        res.writeHead(200);
        res.end(
          JSON.stringify({
            status: "assessed",
            engine: result.engine,
            assemblyId: assembly.assemblyId,
            referenceSource: assembly.referenceSource,
            referenceChecksum: assembly.checksum,
            contigsScanned: result.contigsScanned,
            totalBasesScanned: result.totalBasesScanned,
            durationMs: result.durationMs,
            hitsByCandidate,
          })
        );
      } catch (err) {
        res.writeHead(500);
        res.end(
          JSON.stringify({
            status: "failed",
            error: err instanceof Error ? err.message : "Worker alignment error",
          })
        );
      }
    });
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, HOST, () => {
  console.log(`[Off-Target Worker] Listening on http://${HOST}:${PORT}`);
});
