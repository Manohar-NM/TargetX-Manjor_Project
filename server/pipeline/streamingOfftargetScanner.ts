import fs from "fs";
import zlib from "zlib";
import { normalizeChromosomeName } from "./genomeRegistry";
import {
  calculateAggregateMitScore,
  calculateCfdScore,
  calculateMitHitScore,
  reverseComplement,
} from "./offtargetScorer";

export interface OffTargetCandidateQuery {
  id: string;
  dbId?: number;
  guideSequence: string; // 20-nt 5'->3'
  pamSequence?: string | null;
  chromosome?: string | null;
  startPosition?: number | null;
  endPosition?: number | null;
  strand?: "+" | "-" | string | null;
  genomicCoordinatesVerified?: boolean;
}

export interface RawGenomicAlignmentHit {
  candidateId: string;
  chromosome: string;
  position: number; // 1-based genomic start of 23-nt target+PAM
  endPosition: number; // 1-based genomic end of 23-nt target+PAM
  strand: "+" | "-";
  matchedSequence23: string; // 5'->3' in targeting strand orientation ([20-nt spacer][3-nt PAM])
  spacer20: string;
  pam3: string;
  mismatchCount: number;
  mismatchPositions: number[]; // 1-based 1..20 (5'->3')
  isOnTarget: boolean;
  nearbyGene?: string | null;
  isInCodingRegion?: boolean;
}

export interface ScoredOffTargetHit extends RawGenomicAlignmentHit {
  cfdScore: number;
  mitHitScore: number;
  severity: "safe" | "caution" | "risk" | "critical";
}

export interface CandidateOffTargetSummary {
  candidateId: string;
  dbId?: number;
  onTargetRecovered: boolean;
  totalOfftargetSites: number;
  seedMismatchCount: number; // Minimum seed mismatches observed across off-target hits (or 0 if none)
  maxCfdScore: number | null;
  aggregateMitScore: number | null;
  offTargetRisk: "low" | "medium" | "high" | "unassessed";
  hits: ScoredOffTargetHit[];
}

export interface StreamingScanOptions {
  fastaPath: string;
  assemblyId?: string;
  maxMismatches?: number; // Supports 0..3 via exact 4-block pigeonhole filter, >=4 via scan
  pamRule?: "NGG" | "NRG";
  maxHitsPerGuide?: number;
  chunkBytes?: number;
  onChromosome?: (chrom: string) => void;
}

export interface StreamingScanOutput {
  engine: string;
  assemblyId: string;
  maxMismatches: number;
  pamRule: "NGG" | "NRG";
  contigsScanned: number;
  totalBasesScanned: number;
  pamWindowsEvaluated: number;
  durationMs: number;
  rawHitsByCandidate: Map<string, RawGenomicAlignmentHit[]>;
}

const ASCII_A = 65;
const ASCII_C = 67;
const ASCII_G = 71;
const ASCII_T = 84;
const ASCII_a = 97;
const ASCII_c = 99;
const ASCII_g = 103;
const ASCII_t = 116;

function encodeBase(code: number): number {
  switch (code) {
    case ASCII_A:
    case ASCII_a:
      return 0;
    case ASCII_C:
    case ASCII_c:
      return 1;
    case ASCII_G:
    case ASCII_g:
      return 2;
    case ASCII_T:
    case ASCII_t:
      return 3;
    default:
      return -1;
  }
}

function decode2BitToChar(v: number): string {
  return v === 0 ? "A" : v === 1 ? "C" : v === 2 ? "G" : "T";
}

// Precompute 10-bit popcount table (for 5-nt = 10-bit blocks -> mismatch count in 0..5)
const BLOCK_MISMATCH_LUT = new Uint8Array(1024);
for (let x = 0; x < 1024; x++) {
  let mm = 0;
  for (let b = 0; b < 10; b += 2) {
    if (((x >>> b) & 0x3) !== 0) mm++;
  }
  BLOCK_MISMATCH_LUT[x] = mm;
}

function encode20merParts(seq20: string): { hi: number; lo: number } | null {
  if (seq20.length !== 20) return null;
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 10; i++) {
    const b = encodeBase(seq20.charCodeAt(i));
    if (b < 0) return null;
    hi = (hi << 2) | b;
  }
  for (let i = 10; i < 20; i++) {
    const b = encodeBase(seq20.charCodeAt(i));
    if (b < 0) return null;
    lo = (lo << 2) | b;
  }
  return { hi: hi >>> 0, lo: lo >>> 0 };
}

function mismatchCountAndPositions(
  guideHi: number,
  guideLo: number,
  targetHi: number,
  targetLo: number,
  maxMismatches: number
): { count: number; positions: number[] } | null {
  const diffHi = (guideHi ^ targetHi) >>> 0;
  const diffLo = (guideLo ^ targetLo) >>> 0;
  const mCount =
    BLOCK_MISMATCH_LUT[diffHi >>> 10] +
    BLOCK_MISMATCH_LUT[diffHi & 0x3ff] +
    BLOCK_MISMATCH_LUT[diffLo >>> 10] +
    BLOCK_MISMATCH_LUT[diffLo & 0x3ff];
  if (mCount > maxMismatches) return null;

  const positions: number[] = [];
  if (mCount > 0) {
    for (let i = 0; i < 10; i++) {
      const shift = (9 - i) * 2;
      if (((diffHi >>> shift) & 0x3) !== 0) positions.push(i + 1);
    }
    for (let i = 0; i < 10; i++) {
      const shift = (9 - i) * 2;
      if (((diffLo >>> shift) & 0x3) !== 0) positions.push(i + 11);
    }
  }
  return { count: mCount, positions };
}

function decode23mer(bases: Uint8Array, startIdx: number): string {
  let out = "";
  for (let i = 0; i < 23; i++) {
    out += decode2BitToChar(bases[startIdx + i]);
  }
  return out;
}

/**
 * Streaming low-memory (< 20 MB RAM) exact genomic CRISPR off-target scanner.
 *
 * Uses a 4x 5-mer pigeonhole bitmask filter for <= 3 mismatches (mathematically
 * exhaustive: any 20-nt sequence with <= 3 mismatches must match at least one of its
 * four 5-nt blocks exactly) over 2-bit integer encodings while streaming the FASTA
 * chromosome-by-chromosome in small fixed-size byte chunks.
 */
export async function scanFastaOffTargetsStreaming(
  guides: OffTargetCandidateQuery[],
  options: StreamingScanOptions
): Promise<StreamingScanOutput> {
  const t0 = Date.now();
  const assemblyId = options.assemblyId || "IRGSP-1.0";
  const maxMismatches = Math.max(0, Math.min(options.maxMismatches ?? 3, 5));
  const pamRule = options.pamRule || "NGG";
  const maxHitsPerGuide = options.maxHitsPerGuide ?? 250;
  const chunkBytes = options.chunkBytes ?? 512 * 1024;

  const validGuides: Array<{
    q: OffTargetCandidateQuery;
    hi: number;
    lo: number;
    normChrom: string;
  }> = [];

  const rawHitsByCandidate = new Map<string, RawGenomicAlignmentHit[]>();
  for (const g of guides) {
    rawHitsByCandidate.set(g.id, []);
    const seq = (g.guideSequence || "").trim().toUpperCase().replace(/U/g, "T");
    const encoded = encode20merParts(seq);
    if (!encoded) continue;
    validGuides.push({
      q: g,
      hi: encoded.hi,
      lo: encoded.lo,
      normChrom: g.chromosome ? normalizeChromosomeName(g.chromosome, assemblyId) : "",
    });
  }

  if (validGuides.length === 0) {
    return {
      engine: "TargetX-Streaming-BitScanner-v1",
      assemblyId,
      maxMismatches,
      pamRule,
      contigsScanned: 0,
      totalBasesScanned: 0,
      pamWindowsEvaluated: 0,
      durationMs: Date.now() - t0,
      rawHitsByCandidate,
    };
  }

  const G = validGuides.length;
  const guideHi = new Uint32Array(G);
  const guideLo = new Uint32Array(G);
  for (let i = 0; i < G; i++) {
    guideHi[i] = validGuides[i].hi;
    guideLo[i] = validGuides[i].lo;
  }

  const usePigeonhole = maxMismatches <= 3;
  const numWords = Math.ceil(G / 32);
  const lut0 = usePigeonhole ? new Uint32Array(1024 * numWords) : null;
  const lut1 = usePigeonhole ? new Uint32Array(1024 * numWords) : null;
  const lut2 = usePigeonhole ? new Uint32Array(1024 * numWords) : null;
  const lut3 = usePigeonhole ? new Uint32Array(1024 * numWords) : null;

  if (usePigeonhole && lut0 && lut1 && lut2 && lut3) {
    for (let g = 0; g < G; g++) {
      const w = g >>> 5;
      const bit = (1 << (g & 31)) >>> 0;
      const b0 = guideHi[g] >>> 10;
      const b1 = guideHi[g] & 0x3ff;
      const b2 = guideLo[g] >>> 10;
      const b3 = guideLo[g] & 0x3ff;
      lut0[b0 * numWords + w] |= bit;
      lut1[b1 * numWords + w] |= bit;
      lut2[b2 * numWords + w] |= bit;
      lut3[b3 * numWords + w] |= bit;
    }
  }

  const candidateMatchCount = new Int32Array(G);
  let contigsScanned = 0;
  let totalBasesScanned = 0;
  let pamWindowsEvaluated = 0;

  // Fixed ring-free sliding window buffer across chunks (holds 22-bp overlap + new bases)
  const overlapLen = 22;
  let seqBuf = new Uint8Array(chunkBytes + 4096);
  let seqLen = 0; // Valid contiguous bases currently in seqBuf
  let chromPosOffset = 0; // 0-based chromosomal coordinate of seqBuf[0]
  let currentChrom = "";
  let inHeader = false;
  let headerBytes: number[] = [];

  const recordHit = (
    gIdx: number,
    start1Based: number,
    strand: "+" | "-",
    target23: string,
    mmCount: number,
    mmPositions: number[]
  ) => {
    const entry = validGuides[gIdx];
    const q = entry.q;
    const end1Based = start1Based + 22;
    const isVerifiedOnTarget = Boolean(
      q.genomicCoordinatesVerified &&
        entry.normChrom &&
        currentChrom === entry.normChrom &&
        (!q.strand || q.strand === strand) &&
        typeof q.startPosition === "number" &&
        Math.abs(q.startPosition - start1Based) <= 3
    );
    const isUnverifiedExactSelfMatch = Boolean(!q.genomicCoordinatesVerified && mmCount === 0);
    const isOnTarget = isVerifiedOnTarget || isUnverifiedExactSelfMatch;

    if (!isOnTarget && candidateMatchCount[gIdx] >= maxHitsPerGuide) {
      return;
    }
    if (!isOnTarget) {
      candidateMatchCount[gIdx]++;
    }

    const spacer20 = target23.slice(0, 20);
    const pam3 = target23.slice(20, 23);
    rawHitsByCandidate.get(q.id)!.push({
      candidateId: q.id,
      chromosome: currentChrom,
      position: start1Based,
      endPosition: end1Based,
      strand,
      matchedSequence23: target23,
      spacer20,
      pam3,
      mismatchCount: mmCount,
      mismatchPositions: mmPositions,
      isOnTarget,
    });
  };

  const evaluateMatchedMask = (
    candHi: number,
    candLo: number,
    start1Based: number,
    strand: "+" | "-",
    targetStartIdx: number
  ) => {
    let cachedTarget23: string | null = null;
    const getTarget23 = () => {
      if (cachedTarget23 === null) {
        const raw23 = decode23mer(seqBuf, targetStartIdx);
        cachedTarget23 = strand === "+" ? raw23 : reverseComplement(raw23);
      }
      return cachedTarget23;
    };

    if (usePigeonhole && lut0 && lut1 && lut2 && lut3) {
      const b0 = (candHi >>> 10) * numWords;
      const b1 = (candHi & 0x3ff) * numWords;
      const b2 = (candLo >>> 10) * numWords;
      const b3 = (candLo & 0x3ff) * numWords;

      for (let w = 0; w < numWords; w++) {
        let mask = (lut0[b0 + w] | lut1[b1 + w] | lut2[b2 + w] | lut3[b3 + w]) >>> 0;
        while (mask !== 0) {
          const lsb = (mask & -mask) >>> 0;
          const bitIdx = 31 - Math.clz32(lsb);
          mask = (mask ^ lsb) >>> 0;
          const gIdx = (w << 5) + bitIdx;
          if (gIdx >= G) break;
          const mm = mismatchCountAndPositions(
            guideHi[gIdx],
            guideLo[gIdx],
            candHi,
            candLo,
            maxMismatches
          );
          if (mm) {
            recordHit(gIdx, start1Based, strand, getTarget23(), mm.count, mm.positions);
          }
        }
      }
    } else {
      for (let gIdx = 0; gIdx < G; gIdx++) {
        const mm = mismatchCountAndPositions(
          guideHi[gIdx],
          guideLo[gIdx],
          candHi,
          candLo,
          maxMismatches
        );
        if (mm) {
          recordHit(gIdx, start1Based, strand, getTarget23(), mm.count, mm.positions);
        }
      }
    }
  };

  const processBufferedSequence = (finalForContig: boolean) => {
    if (seqLen < 23) return;
    const limit = seqLen - 23;
    for (let i = 0; i <= limit; i++) {
      // Forward strand: [0..19 spacer][20=N][21=G|A][22=G]
      const p21 = seqBuf[i + 21];
      const p22 = seqBuf[i + 22];
      const isFwdPam = p22 === 2 && (p21 === 2 || (pamRule === "NRG" && p21 === 0));
      if (isFwdPam) {
        pamWindowsEvaluated++;
        let hi = 0;
        let lo = 0;
        for (let k = 0; k < 10; k++) hi = (hi << 2) | seqBuf[i + k];
        for (let k = 10; k < 20; k++) lo = (lo << 2) | seqBuf[i + k];
        evaluateMatchedMask(hi >>> 0, lo >>> 0, chromPosOffset + i + 1, "+", i);
      }

      // Reverse strand: [0=C][1=C|T][2=N][3..22 rc(spacer)]
      const r0 = seqBuf[i];
      const r1 = seqBuf[i + 1];
      const isRevPam = r0 === 1 && (r1 === 1 || (pamRule === "NRG" && r1 === 3));
      if (isRevPam) {
        pamWindowsEvaluated++;
        // Complement is base ^ 3 (A(0)<->T(3), C(1)<->G(2))
        let hi = 0;
        let lo = 0;
        for (let k = 22; k >= 13; k--) hi = (hi << 2) | (seqBuf[i + k] ^ 3);
        for (let k = 12; k >= 3; k--) lo = (lo << 2) | (seqBuf[i + k] ^ 3);
        evaluateMatchedMask(hi >>> 0, lo >>> 0, chromPosOffset + i + 1, "-", i);
      }
    }

    if (finalForContig) {
      seqLen = 0;
      chromPosOffset = 0;
    } else {
      const keep = Math.min(overlapLen, seqLen);
      const consumed = seqLen - keep;
      seqBuf.copyWithin(0, consumed, seqLen);
      seqLen = keep;
      chromPosOffset += consumed;
    }
  };

  const resetForContig = (rawHeader: string) => {
    processBufferedSequence(true);
    currentChrom = normalizeChromosomeName(rawHeader, assemblyId);
    contigsScanned++;
    seqLen = 0;
    chromPosOffset = 0;
    options.onChromosome?.(currentChrom);
  };

  const consumeChunk = (readBuf: Buffer, bytesRead: number) => {
    for (let i = 0; i < bytesRead; i++) {
      const byte = readBuf[i];
      if (inHeader) {
        if (byte === 10 || byte === 13) {
          inHeader = false;
          const headerStr = Buffer.from(headerBytes).toString("ascii").trim();
          headerBytes = [];
          resetForContig(headerStr);
        } else {
          headerBytes.push(byte);
        }
        continue;
      }

      if (byte === 62) {
        // '>' starts a FASTA header line
        inHeader = true;
        headerBytes = [];
        continue;
      }

      if (byte === 10 || byte === 13 || byte === 32 || byte === 9) {
        continue;
      }

      const encoded = encodeBase(byte);
      totalBasesScanned++;
      if (encoded < 0) {
        // Ambiguous base ('N' etc.) breaks contiguous 23-nt PAM window while advancing chromPosOffset!
        processBufferedSequence(false);
        chromPosOffset += seqLen + 1;
        seqLen = 0;
        continue;
      }

      if (seqLen >= seqBuf.length) {
        processBufferedSequence(false);
      }
      seqBuf[seqLen++] = encoded;
    }

    // Periodically flush processed prefix to keep sliding buffer small
    if (seqLen > chunkBytes - 64) {
      processBufferedSequence(false);
    }
  };

  if (options.fastaPath.toLowerCase().endsWith(".gz")) {
    const fileStream = fs.createReadStream(options.fastaPath, { highWaterMark: chunkBytes });
    const gunzip = zlib.createGunzip({ chunkSize: chunkBytes });
    const stream = fileStream.pipe(gunzip);
    try {
      for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        consumeChunk(buf, buf.length);
      }
    } finally {
      fileStream.destroy();
    }
  } else {
    const fd = fs.openSync(options.fastaPath, "r");
    const readBuf = Buffer.allocUnsafe(chunkBytes);
    try {
      let bytesRead = 0;
      while ((bytesRead = fs.readSync(fd, readBuf, 0, chunkBytes, null)) > 0) {
        consumeChunk(readBuf, bytesRead);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  if (inHeader && headerBytes.length > 0) {
    const headerStr = Buffer.from(headerBytes).toString("ascii").trim();
    resetForContig(headerStr);
  }
  processBufferedSequence(true);

  return {
    engine: "TargetX-Streaming-BitScanner-v1",
    assemblyId,
    maxMismatches,
    pamRule,
    contigsScanned,
    totalBasesScanned,
    pamWindowsEvaluated,
    durationMs: Date.now() - t0,
    rawHitsByCandidate,
  };
}

/**
 * Deterministically scores raw alignment hits for every candidate using CFD (Doench 2016)
 * and MIT (Hsu 2013), excluding intended on-target loci from off-target hazard metrics.
 */
export function scoreAndSummarizeCandidateOffTargets(
  candidates: OffTargetCandidateQuery[],
  rawHitsByCandidate: Map<string, RawGenomicAlignmentHit[]>
): CandidateOffTargetSummary[] {
  return candidates.map((cand) => {
    const rawHits = rawHitsByCandidate.get(cand.id) || [];
    const onTargetRecovered = rawHits.some((h) => h.isOnTarget);
    const offTargetRawHits = rawHits.filter((h) => !h.isOnTarget);

    const scoredHits: ScoredOffTargetHit[] = [];
    const mitWeights: number[] = [];
    let maxCfd: number | null = null;
    let minSeedMm: number | null = null;

    for (const hit of offTargetRawHits) {
      const cfdRes = calculateCfdScore({
        guideSequence: cand.guideSequence,
        targetSequence: hit.matchedSequence23,
        pamSequence: hit.pam3,
      });
      const mitRes = calculateMitHitScore({
        guideSequence: cand.guideSequence,
        targetSequence: hit.matchedSequence23,
        pamSequence: hit.pam3,
      });

      const cfdScore = cfdRes.status === "valid" && cfdRes.score !== null ? cfdRes.score : 0;
      const mitHitScore = mitRes.status === "valid" && mitRes.hitScore !== null ? mitRes.hitScore : 0;
      mitWeights.push(mitHitScore);

      if (maxCfd === null || cfdScore > maxCfd) {
        maxCfd = cfdScore;
      }

      const seedMm = hit.mismatchPositions.filter((pos) => pos >= 9 && pos <= 20).length;
      if (minSeedMm === null || seedMm < minSeedMm) {
        minSeedMm = seedMm;
      }

      const severity: ScoredOffTargetHit["severity"] =
        hit.mismatchCount === 0 || cfdScore >= 0.5
          ? "critical"
          : hit.mismatchCount === 1 || cfdScore >= 0.2
            ? "risk"
            : hit.mismatchCount === 2 || cfdScore >= 0.05
              ? "caution"
              : "safe";

      scoredHits.push({
        ...hit,
        cfdScore: Number(cfdScore.toFixed(6)),
        mitHitScore: Number(mitHitScore.toFixed(6)),
        severity,
      });
    }

    // Order hits by descending cleavage probability (CFD) then ascending mismatch count
    scoredHits.sort((a, b) => {
      if (b.cfdScore !== a.cfdScore) return b.cfdScore - a.cfdScore;
      return a.mismatchCount - b.mismatchCount;
    });

    const mitAgg =
      offTargetRawHits.length > 0
        ? calculateAggregateMitScore(mitWeights, { scale: "normalized" })
        : { aggregateScore: 100.0 };
    const aggMitScore = Number(mitAgg.aggregateScore.toFixed(3));

    let offTargetRisk: CandidateOffTargetSummary["offTargetRisk"] = "low";
    if (offTargetRawHits.length === 0) {
      offTargetRisk = "low";
    } else if (
      offTargetRawHits.some((h) => h.mismatchCount <= 1) ||
      (maxCfd !== null && maxCfd >= 0.25) ||
      aggMitScore < 50
    ) {
      offTargetRisk = "high";
    } else if (
      offTargetRawHits.some((h) => h.mismatchCount === 2) ||
      (maxCfd !== null && maxCfd >= 0.05) ||
      aggMitScore < 80
    ) {
      offTargetRisk = "medium";
    } else {
      offTargetRisk = "low";
    }

    return {
      candidateId: cand.id,
      dbId: cand.dbId,
      onTargetRecovered,
      totalOfftargetSites: offTargetRawHits.length,
      seedMismatchCount: minSeedMm ?? 0,
      maxCfdScore: maxCfd !== null ? Number(maxCfd.toFixed(6)) : null,
      aggregateMitScore: aggMitScore,
      offTargetRisk,
      hits: scoredHits,
    };
  });
}
