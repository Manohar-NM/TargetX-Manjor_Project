import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import zlib from "zlib";
import { afterAll, describe, expect, it } from "vitest";
import { findCatalogEntry, parseFastaHeaderToCanonical } from "./pipeline/genomeCatalog";
import { reverseComplement } from "./pipeline/offtargetScorer";
import {
  scanFastaOffTargetsStreaming,
  scoreAndSummarizeCandidateOffTargets,
} from "./pipeline/streamingOfftargetScanner";
import { assessProjectOffTargets } from "./pipeline/offtargetEngine";
import {
  buildOffTargetNoticeContext,
  formatStageStatusLabel,
} from "../client/src/lib/phase1DisplayHelpers";
import { buildStageExecutionTrace } from "../client/src/lib/executionStudioHelpers";

function mutateBases(seq: string, positions1Based: number[]): string {
  const arr = seq.split("");
  const alt: Record<string, string> = { A: "C", C: "A", G: "T", T: "G" };
  for (const p of positions1Based) {
    arr[p - 1] = alt[arr[p - 1]] || "A";
  }
  return arr.join("");
}

/**
 * Independent brute-force reference scanner used strictly in tests to prove
 * zero false negatives and exact 1-based coordinate parity of the streaming scanner.
 */
function referenceBruteForceScan(fastaText: string, guide20: string, maxMm: number) {
  const contigs = new Map<string, string>();
  let curr = "";
  let lines: string[] = [];
  for (const raw of fastaText.split(/\r?\n/)) {
    const t = raw.trim();
    if (t.startsWith(">")) {
      if (curr) contigs.set(curr, lines.join("").toUpperCase());
      curr = t.slice(1).split(/\s+/)[0];
      lines = [];
    } else if (t) {
      lines.push(t);
    }
  }
  if (curr) contigs.set(curr, lines.join("").toUpperCase());

  const hits: Array<{ chrom: string; pos: number; strand: "+" | "-"; mm: number; seq23: string }> = [];
  for (const [chrom, seq] of Array.from(contigs.entries())) {
    for (let i = 0; i <= seq.length - 23; i++) {
      const w = seq.slice(i, i + 23);
      if (/[^ACGT]/.test(w)) continue;
      if (w[21] === "G" && w[22] === "G") {
        let mm = 0;
        for (let k = 0; k < 20; k++) if (w[k] !== guide20[k]) mm++;
        if (mm <= maxMm) hits.push({ chrom, pos: i + 1, strand: "+", mm, seq23: w });
      }
      if (w[0] === "C" && w[1] === "C") {
        const rc = reverseComplement(w);
        let mm = 0;
        for (let k = 0; k < 20; k++) if (rc[k] !== guide20[k]) mm++;
        if (mm <= maxMm) hits.push({ chrom, pos: i + 1, strand: "-", mm, seq23: rc });
      }
    }
  }
  return hits;
}

describe("TargetX Stage 6 Real Off-Target Engine (Idea A Streaming + Idea B Worker)", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "targetx-stage6-"));
  const fastaPath = path.join(tmpDir, "synthetic_test_genome.fna");

  // Guide with zero internal GG/CC traps so synthetic placements stay crisp
  const guide1 = "ATACATATCATCTATCATCA";
  const padA = "ATATATATATATATATATATATATAT"; // 26 bp filler
  const padB = "TATATATATATATATATATATATATA";

  const exactSiteFwd = `${guide1}AGG`; // 0 mm on +
  const mm2SiteFwd = `${mutateBases(guide1, [2, 17])}TGG`; // 2 mm on +
  const mm4SiteFwd = `${mutateBases(guide1, [1, 5, 11, 18])}CGG`; // 4 mm (excluded at <=3)
  const nagSiteFwd = `${mutateBases(guide1, [3])}AAG`; // NAG PAM (excluded at pamRule=NGG)

  const mm1RcTarget = reverseComplement(`${mutateBases(guide1, [19])}GGG`); // 1 mm on - strand (pos 19)
  const mm0RcDuplicate = reverseComplement(`${guide1}CGG`); // Genuine 0-mm genomic duplicate on chr2 (-)
  const mm3WithNBuf = `NNNN${mutateBases(guide1, [4, 9, 15])}TGG`; // 3 mm after 'NNNN' gap

  const chr1Seq = `${padA}${exactSiteFwd}${padB}${mm2SiteFwd}${padA}${mm4SiteFwd}${padB}${nagSiteFwd}${padA}`;
  const chr2Seq = `${padB}${mm1RcTarget}${padA}${mm0RcDuplicate}${padB}`;
  const chr3Seq = `${padA}${mm3WithNBuf}${padB}`;

  const fastaText = [
    ">chr1 synthetic chromosome 1",
    chr1Seq.slice(0, 70),
    chr1Seq.slice(70),
    ">chr2 synthetic chromosome 2",
    chr2Seq,
    ">chr3 synthetic chromosome 3",
    chr3Seq,
  ].join("\n");

  fs.writeFileSync(fastaPath, fastaText, "utf8");

  const expectedOnTargetStartChr1 = padA.length + 1;

  afterAll(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("matches brute-force scan 100% across small read chunks, both strands, N-gaps, and <=3 mismatches", async () => {
    // Use tiny 64-byte chunks so FASTA boundary splitting is heavily exercised
    const scanOut = await scanFastaOffTargetsStreaming(
      [
        {
          id: "gRNA_01",
          dbId: 1,
          guideSequence: guide1,
          chromosome: "chr1",
          startPosition: expectedOnTargetStartChr1,
          endPosition: expectedOnTargetStartChr1 + 22,
          strand: "+",
          genomicCoordinatesVerified: true,
        },
      ],
      {
        fastaPath,
        assemblyId: "SYNTHETIC-1.0",
        maxMismatches: 3,
        pamRule: "NGG",
        chunkBytes: 64,
      }
    );

    expect(scanOut.contigsScanned).toBe(3);
    const scannerHits = scanOut.rawHitsByCandidate.get("gRNA_01") || [];
    const bruteHits = referenceBruteForceScan(fastaText, guide1, 3);

    const normScanner = scannerHits
      .map((h) => `${h.chromosome}:${h.position}:${h.strand}:${h.mismatchCount}:${h.matchedSequence23}`)
      .sort();
    const normBrute = bruteHits
      .map((h) => `${h.chrom}:${h.pos}:${h.strand}:${h.mm}:${h.seq23}`)
      .sort();

    expect(normScanner).toEqual(normBrute);

    // Intended on-target recovered ONLY at verified chr1 locus; chr2 0-mm duplicate stays an off-target!
    const onTargets = scannerHits.filter((h) => h.isOnTarget);
    const offTargets = scannerHits.filter((h) => !h.isOnTarget);
    expect(onTargets).toHaveLength(1);
    expect(onTargets[0]?.chromosome).toBe("chr1");
    expect(onTargets[0]?.position).toBe(expectedOnTargetStartChr1);

    // Off-targets: chr2 0-mm duplicate (-), chr2 1-mm (-), chr1 2-mm (+), chr3 3-mm after NNNN (+)
    expect(offTargets.some((h) => h.chromosome === "chr2" && h.strand === "-" && h.mismatchCount === 0)).toBe(true);
    expect(offTargets.some((h) => h.chromosome === "chr2" && h.strand === "-" && h.mismatchCount === 1)).toBe(true);
    expect(offTargets.some((h) => h.chromosome === "chr1" && h.strand === "+" && h.mismatchCount === 2)).toBe(true);
    expect(offTargets.some((h) => h.chromosome === "chr3" && h.strand === "+" && h.mismatchCount === 3)).toBe(true);
    expect(offTargets.some((h) => h.mismatchCount >= 4)).toBe(false);

    // Deterministic CFD + MIT scoring
    const summaries = scoreAndSummarizeCandidateOffTargets(
      [{ id: "gRNA_01", dbId: 1, guideSequence: guide1 }],
      scanOut.rawHitsByCandidate
    );
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.onTargetRecovered).toBe(true);
    expect(summaries[0]?.totalOfftargetSites).toBe(offTargets.length);
    expect(summaries[0]?.offTargetRisk).toBe("high"); // Contains 0-mm & 1-mm off-target loci
    expect(summaries[0]?.maxCfdScore).toBe(1); // Duplicate 0-mm NGG hit yields CFD = 1.0
    expect(summaries[0]?.aggregateMitScore).toBeLessThan(50);
  });

  it("supports Idea B remote off-target worker HTTP alignment, honest UNASSESSED, and honest FAILED states", async () => {
    // 1. Spin up temporary real worker HTTP server
    const server = http.createServer(async (req, res) => {
      if (req.method === "POST" && req.url === "/align") {
        let raw = "";
        req.on("data", (c) => (raw += c.toString("utf8")));
        req.on("end", async () => {
          const body = JSON.parse(raw);
          if (body.assemblyId === "FAIL_ASSEMBLY") {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "failed", error: "Simulated worker disk I/O error" }));
            return;
          }
          if (body.assemblyId === "UNSTAGED_ASSEMBLY") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "unassessed", assemblyId: "UNSTAGED_ASSEMBLY" }));
            return;
          }
          const scan = await scanFastaOffTargetsStreaming(body.guides, {
            fastaPath,
            assemblyId: body.assemblyId,
            maxMismatches: body.maxMismatches,
            pamRule: body.pamRule,
          });
          const hitsByCandidate: Record<string, unknown[]> = {};
          for (const [k, v] of scan.rawHitsByCandidate.entries()) hitsByCandidate[k] = v;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "assessed",
              engine: scan.engine,
              assemblyId: body.assemblyId,
              referenceSource: "Synthetic Test FASTA via Worker",
              hitsByCandidate,
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const workerUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const candInput = [
        {
          id: "gRNA_01",
          dbId: 10,
          guideSequence: guide1,
          chromosome: "chr1",
          startPosition: expectedOnTargetStartChr1,
          endPosition: expectedOnTargetStartChr1 + 22,
          strand: "+",
          genomicCoordinatesVerified: true,
        },
      ];

      // Genuine worker hit assessment
      const assessed = await assessProjectOffTargets({
        candidates: candInput,
        genome: "SYNTHETIC-1.0",
        maxMismatches: 3,
        workerUrlOverride: workerUrl,
      });
      expect(assessed.assessmentState).toBe("ASSESSED_WITH_HITS");
      expect(assessed.totalOffTargetSitesFound).toBeGreaterThanOrEqual(4);
      expect(assessed.onTargetRecoveredCount).toBe(1);

      // Worker returns UNASSESSED when requested assembly isn't staged there
      const unassessed = await assessProjectOffTargets({
        candidates: candInput,
        genome: "UNSTAGED_ASSEMBLY",
        workerUrlOverride: workerUrl,
      });
      expect(unassessed.assessmentState).toBe("UNASSESSED");
      expect(unassessed.summaries[0]?.offTargetRisk).toBe("unassessed");

      // Worker HTTP 500 surfaces FAILED rather than fabricating 0 hits
      const failed = await assessProjectOffTargets({
        candidates: candInput,
        genome: "FAIL_ASSEMBLY",
        workerUrlOverride: workerUrl,
      });
      expect(failed.assessmentState).toBe("FAILED");
      expect(failed.error).toContain("500");

      // UI helpers faithfully reflect ASSESSED vs UNASSESSED vs FAILED
      const assessedNotice = buildOffTargetNoticeContext(
        { targetGene: "OsbZIP23", genome: "IRGSP-1.0" },
        {
          status: "complete",
          outputData: {
            assessmentState: "ASSESSED_WITH_HITS",
            engine: assessed.engine,
            referenceRequired: "IRGSP-1.0",
            totalOffTargetSitesFound: 5,
            candidatesEvaluated: 1,
            maxMismatches: 3,
            pamRule: "NGG",
          },
        },
        [{ offTargetRisk: "high", totalOfftargetSites: 5 }]
      );
      expect(assessedNotice.statusLabel).toBe("ASSESSED · 5 SITES");
      expect(assessedNotice.isAssessed).toBe(true);

      const zeroNotice = buildOffTargetNoticeContext(
        { targetGene: "Custom", genome: "IRGSP-1.0" },
        {
          status: "complete",
          outputData: {
            assessmentState: "ASSESSED_ZERO_HITS",
            engine: "TargetX-Streaming-BitScanner-v1",
            referenceRequired: "IRGSP-1.0",
            totalOffTargetSitesFound: 0,
            candidatesEvaluated: 4,
            onTargetRecoveredCount: 4,
            maxMismatches: 3,
            pamRule: "NGG",
          },
        },
        [{ offTargetRisk: "low", totalOfftargetSites: 0 }]
      );
      expect(zeroNotice.statusLabel).toBe("ASSESSED · 0 HITS");
      expect(zeroNotice.tone).toBe("teal");

      expect(
        formatStageStatusLabel("complete", "offtarget", {
          assessmentState: "ASSESSED_WITH_HITS",
          status: "assessed",
        })
      ).toBe("Assessed");
      expect(
        formatStageStatusLabel("complete", "offtarget", {
          assessmentState: "UNASSESSED",
          status: "unassessed",
        })
      ).toBe("Unassessed");

      const stage6TraceAssessed = buildStageExecutionTrace(
        5,
        [
          {
            stageOrder: 5,
            stageName: "offtarget",
            status: "complete",
            outputData: {
              assessmentState: "ASSESSED_WITH_HITS",
              status: "assessed",
              engine: assessed.engine,
              referenceRequired: "IRGSP-1.0",
              candidatesEvaluated: 1,
              onTargetRecoveredCount: 1,
              totalOffTargetSitesFound: 5,
            },
          },
        ],
        { genome: "IRGSP-1.0" },
        1
      );
      expect(stage6TraceAssessed.isUnassessed).toBe(false);
      expect(stage6TraceAssessed.outputItems.some((i) => i.value === "ASSESSED — HITS DETECTED")).toBe(true);
    } finally {
      server.close();
    }
  });

  it("scans .fna.gz streams identically, resolves multi-species catalog entries, and polls async worker /jobs", async () => {
    // 1. Compressed .fna.gz streaming scan parity
    const gzPath = path.join(tmpDir, "synthetic_test_genome.fna.gz");
    fs.writeFileSync(gzPath, zlib.gzipSync(Buffer.from(fastaText, "utf8")));

    const gzScan = await scanFastaOffTargetsStreaming(
      [{ id: "gRNA_01", dbId: 1, guideSequence: guide1 }],
      { fastaPath: gzPath, assemblyId: "SYNTHETIC-1.0", maxMismatches: 3, pamRule: "NGG" }
    );
    const bruteHits = referenceBruteForceScan(fastaText, guide1, 3);
    expect((gzScan.rawHitsByCandidate.get("gRNA_01") || []).length).toBe(bruteHits.length);

    // 2. Multi-species catalog coverage & NCBI header chromosome normalization
    expect(findCatalogEntry("hg38", "Human")?.refseqAccession).toBe("GCF_000001405.40");
    expect(findCatalogEntry("mm39", "Mouse")?.refseqAccession).toBe("GCF_000001635.27");
    expect(findCatalogEntry("IRGSP-1.0", "Rice")?.refseqAccession).toBe("GCF_001433935.1");
    expect(findCatalogEntry("TAIR10", "Arabidopsis")?.refseqAccession).toBe("GCF_000001735.4");
    expect(findCatalogEntry("S288C", "Yeast")?.refseqAccession).toBe("GCF_000146045.2");
    expect(findCatalogEntry("K12", "E. coli")?.refseqAccession).toBe("GCF_000005845.2");
    expect(findCatalogEntry("GRCz11", "Zebrafish")?.refseqAccession).toBe("GCF_000002035.6");
    expect(findCatalogEntry("dm6", "Fruit Fly")?.refseqAccession).toBe("GCF_000001215.4");
    expect(findCatalogEntry("ce11", "C. elegans")?.refseqAccession).toBe("GCF_000002985.6");

    expect(parseFastaHeaderToCanonical(">NC_000017.11 Homo sapiens chromosome 17, GRCh38.p14")).toBe("chr17");
    expect(parseFastaHeaderToCanonical(">NC_012920.1 Homo sapiens mitochondrion, complete genome")).toBe("chrMt");
    expect(parseFastaHeaderToCanonical(">NC_003070.9 Arabidopsis thaliana chromosome 1")).toBe("chr1");

    // 3. Async worker /jobs + /jobs/:id polling flow with progress events
    let pollCount = 0;
    const asyncServer = http.createServer(async (req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      if (req.method === "POST" && urlPath === "/jobs") {
        let raw = "";
        req.on("data", (c) => (raw += c.toString("utf8")));
        req.on("end", () => {
          res.writeHead(202, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jobId: "job_test_1",
              status: "running",
              progressMessage: "Queued synthetic async job...",
            })
          );
        });
        return;
      }
      if (req.method === "GET" && urlPath === "/jobs/job_test_1") {
        pollCount++;
        if (pollCount < 2) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jobId: "job_test_1",
              status: "running",
              progressMessage: "Scanning chr2...",
            })
          );
          return;
        }
        const scan = await scanFastaOffTargetsStreaming(
          [{ id: "gRNA_01", dbId: 1, guideSequence: guide1 }],
          { fastaPath: gzPath, assemblyId: "SYNTHETIC-1.0", maxMismatches: 3, pamRule: "NGG" }
        );
        const hitsByCandidate: Record<string, unknown[]> = {};
        for (const [k, v] of scan.rawHitsByCandidate.entries()) hitsByCandidate[k] = v;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jobId: "job_test_1",
            status: "assessed",
            engine: scan.engine,
            assemblyId: "SYNTHETIC-1.0",
            referenceSource: "Synthetic Gzipped Test Genome",
            hitsByCandidate,
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => asyncServer.listen(0, "127.0.0.1", resolve));
    const port = (asyncServer.address() as { port: number }).port;
    const progressMessages: string[] = [];

    try {
      const res = await assessProjectOffTargets({
        candidates: [
          {
            id: "gRNA_01",
            dbId: 1,
            guideSequence: guide1,
            chromosome: "chr1",
            startPosition: expectedOnTargetStartChr1,
            endPosition: expectedOnTargetStartChr1 + 22,
            strand: "+",
            genomicCoordinatesVerified: true,
          },
        ],
        genome: "SYNTHETIC-1.0",
        workerUrlOverride: `http://127.0.0.1:${port}`,
        onProgress: (m) => progressMessages.push(m),
      });

      expect(res.assessmentState).toBe("ASSESSED_WITH_HITS");
      expect(pollCount).toBeGreaterThanOrEqual(2);
      expect(progressMessages.some((m) => m.includes("Scanning chr2"))).toBe(true);
    } finally {
      asyncServer.close();
    }
  });
});
