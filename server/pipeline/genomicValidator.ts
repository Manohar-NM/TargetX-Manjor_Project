import { ProcessedGrnaCandidate, reverseComplement } from "./dnaProcessor";
import { RiceExonAnnotation, RiceReferenceGeneRecord } from "./riceReferenceData";

export type ExonAnnotation = RiceExonAnnotation;
export type ReferenceGeneRecord = Pick<
  RiceReferenceGeneRecord,
  | "symbol"
  | "rapDbId"
  | "chromosome"
  | "strand"
  | "paddedGenomicStart"
  | "paddedGenomicPlusSeq"
  | "exons"
  | "cdsSeq"
>;

export interface RejectedCandidateRecord {
  guideName: string;
  guideSequence: string;
  pamSequence: string;
  cdsStart: number;
  cdsEnd: number;
  transcriptStrand: "+" | "-";
  reason:
    | "crosses_exon_intron_junction"
    | "genomic_alignment_mismatch"
    | "invalid_guide_or_pam"
    | "duplicate_target";
  exonsSpanned: number[];
  details: string;
}

export interface GenomicValidationReport {
  cdsReconstructedMatchesReference: boolean;
  totalInitialCandidates: number;
  rejectedJunctionCount: number;
  rejectedAlignmentCount: number;
  rejectedInvalidOrDuplicateCount: number;
  validatedCount: number;
  validatedCandidates: ProcessedGrnaCandidate[];
  rejectedCandidates: RejectedCandidateRecord[];
}

interface CdsBaseMapping {
  genomicPos: number;
  exonNumber: number;
}

/**
 * Builds a 1-based CDS nucleotide -> (IRGSP-1.0 genomic position, exonNumber) map
 * and verifies 100% base-for-base reconstruction from the chromosomal +1 sequence.
 */
export function buildAndVerifyCdsGenomicMap(gene: ReferenceGeneRecord): {
  verified: boolean;
  cdsMap: Array<CdsBaseMapping | null>;
} {
  const cdsMap: Array<CdsBaseMapping | null> = [null]; // 1-based index
  const { exons, strand, paddedGenomicStart, paddedGenomicPlusSeq, cdsSeq } = gene;

  if (!Array.isArray(exons) || exons.length === 0 || !paddedGenomicPlusSeq || !cdsSeq) {
    return { verified: false, cdsMap };
  }

  for (const ex of exons) {
    if (ex.codingStart === null || ex.codingEnd === null) {
      continue;
    }
    if (strand === "+") {
      for (let gpos = ex.codingStart; gpos <= ex.codingEnd; gpos++) {
        cdsMap.push({ genomicPos: gpos, exonNumber: ex.exonNumber });
      }
    } else {
      for (let gpos = ex.codingEnd; gpos >= ex.codingStart; gpos--) {
        cdsMap.push({ genomicPos: gpos, exonNumber: ex.exonNumber });
      }
    }
  }

  if (cdsMap.length - 1 !== cdsSeq.length) {
    return { verified: false, cdsMap };
  }

  // Reconstruct spliced CDS directly from reference chromosomal sequence
  let reconstructed = "";
  for (let k = 1; k < cdsMap.length; k++) {
    const entry = cdsMap[k]!;
    const offset = entry.genomicPos - paddedGenomicStart;
    if (offset < 0 || offset >= paddedGenomicPlusSeq.length) {
      return { verified: false, cdsMap };
    }
    const plusBase = paddedGenomicPlusSeq[offset];
    reconstructed += strand === "+" ? plusBase : reverseComplement(plusBase);
  }

  return {
    verified: reconstructed === cdsSeq,
    cdsMap,
  };
}

/**
 * Validates every candidate gRNA against the actual reference genome sequence and GFF3 exon boundaries:
 * 1. Rejects candidates crossing exon-intron splice junctions.
 * 2. Maps coordinates to true chromosomal strand and 1-based genomic coordinates.
 * 3. Verifies 23/23 nt exact alignment (20-nt guide + 3-nt NGG PAM) against the reference chromosome.
 * 4. Extracts true genomic 30-mer flanking context (including real intronic/UTR flanks near exon edges).
 * 5. Removes invalid or duplicate targets and re-assigns sequential ranks & guide names.
 */
export function validateCandidatesAgainstGenome(
  candidates: ProcessedGrnaCandidate[],
  gene: ReferenceGeneRecord
): GenomicValidationReport {
  const { verified, cdsMap } = buildAndVerifyCdsGenomicMap(gene);
  if (!verified) {
    throw new Error(
      `Genomic reference integrity check failed for ${gene.symbol} (${gene.rapDbId}): reconstructed exon sequence does not match CDS or exon annotations are missing.`
    );
  }

  const { paddedGenomicStart, paddedGenomicPlusSeq, chromosome, strand: geneStrand } = gene;
  const validatedCandidates: ProcessedGrnaCandidate[] = [];
  const rejectedCandidates: RejectedCandidateRecord[] = [];
  const seenTargets = new Set<string>();

  let rejectedJunctionCount = 0;
  let rejectedAlignmentCount = 0;
  let rejectedInvalidOrDuplicateCount = 0;

  for (const cand of candidates) {
    // 1. Validate canonical 20-nt protospacer + NGG PAM
    if (
      cand.guideSequence.length !== 20 ||
      !/^[ACGT]{20}$/.test(cand.guideSequence) ||
      !/^[ACGT]GG$/.test(cand.pamSequence)
    ) {
      rejectedInvalidOrDuplicateCount++;
      rejectedCandidates.push({
        guideName: cand.guideName,
        guideSequence: cand.guideSequence,
        pamSequence: cand.pamSequence,
        cdsStart: cand.startPosition,
        cdsEnd: cand.endPosition,
        transcriptStrand: cand.strand,
        reason: "invalid_guide_or_pam",
        exonsSpanned: [],
        details: "Guide must be 20 canonical bases with an NGG PAM.",
      });
      continue;
    }

    // 2. Map 23-nt span [startPosition..endPosition] to exon numbers and chromosomal coordinates
    const exonsInSpan = new Set<number>();
    const genomicPositions: number[] = [];

    for (let p = cand.startPosition; p <= cand.endPosition; p++) {
      const m = cdsMap[p];
      if (!m) {
        exonsInSpan.add(-1);
      } else {
        exonsInSpan.add(m.exonNumber);
        genomicPositions.push(m.genomicPos);
      }
    }

    const exonsSpanned = Array.from(exonsInSpan).sort((a, b) => a - b);
    const genomicMin = Math.min(...genomicPositions);
    const genomicMax = Math.max(...genomicPositions);

    // Reject if spanning >1 exon or non-contiguous genomic coordinates
    if (
      exonsSpanned.length !== 1 ||
      exonsSpanned[0] === -1 ||
      genomicPositions.length !== 23 ||
      genomicMax - genomicMin + 1 !== 23
    ) {
      rejectedJunctionCount++;
      rejectedCandidates.push({
        guideName: cand.guideName,
        guideSequence: cand.guideSequence,
        pamSequence: cand.pamSequence,
        cdsStart: cand.startPosition,
        cdsEnd: cand.endPosition,
        transcriptStrand: cand.strand,
        reason: "crosses_exon_intron_junction",
        exonsSpanned,
        details: `23-nt target spans exon junction (exons ${exonsSpanned.join(", ")}) and is non-contiguous in genomic DNA.`,
      });
      continue;
    }

    // 3. Determine true genomic strand on the reference chromosome
    // - If gene is '+' and guide is '+' on CDS -> '+' chromosomal strand
    // - If gene is '+' and guide is '-' on CDS -> '-' chromosomal strand
    // - If gene is '-' and guide is '+' on CDS -> '-' chromosomal strand
    // - If gene is '-' and guide is '-' on CDS -> '+' chromosomal strand
    const genomicStrand: "+" | "-" =
      geneStrand === "+"
        ? cand.strand
        : cand.strand === "+"
          ? "-"
          : "+";

    // Compute genomic protospacer and PAM coordinates
    const protoPositions: number[] = [];
    for (let p = cand.protospacerStart; p <= cand.protospacerEnd; p++) {
      protoPositions.push(cdsMap[p]!.genomicPos);
    }
    const pamPositions: number[] = [];
    for (let p = cand.pamStart; p <= cand.pamEnd; p++) {
      pamPositions.push(cdsMap[p]!.genomicPos);
    }

    const genomicProtospacerStart = Math.min(...protoPositions);
    const genomicProtospacerEnd = Math.max(...protoPositions);
    const genomicPamStart = Math.min(...pamPositions);
    const genomicPamEnd = Math.max(...pamPositions);

    // 4. Direct sequence alignment against actual IRGSP-1.0 genomic sequence
    const sliceStartOffset = genomicMin - paddedGenomicStart;
    const sliceEndOffset = genomicMax - paddedGenomicStart + 1;

    if (sliceStartOffset < 0 || sliceEndOffset > paddedGenomicPlusSeq.length) {
      rejectedAlignmentCount++;
      rejectedCandidates.push({
        guideName: cand.guideName,
        guideSequence: cand.guideSequence,
        pamSequence: cand.pamSequence,
        cdsStart: cand.startPosition,
        cdsEnd: cand.endPosition,
        transcriptStrand: cand.strand,
        reason: "genomic_alignment_mismatch",
        exonsSpanned,
        details: "Target coordinates fall outside retrieved chromosomal window.",
      });
      continue;
    }

    const genomicPlusSlice23 = paddedGenomicPlusSeq.slice(sliceStartOffset, sliceEndOffset);
    const alignedTarget23 =
      genomicStrand === "+" ? genomicPlusSlice23 : reverseComplement(genomicPlusSlice23);
    const expectedTarget23 = cand.guideSequence + cand.pamSequence;

    if (alignedTarget23 !== expectedTarget23) {
      rejectedAlignmentCount++;
      rejectedCandidates.push({
        guideName: cand.guideName,
        guideSequence: cand.guideSequence,
        pamSequence: cand.pamSequence,
        cdsStart: cand.startPosition,
        cdsEnd: cand.endPosition,
        transcriptStrand: cand.strand,
        reason: "genomic_alignment_mismatch",
        exonsSpanned,
        details: `Expected ${expectedTarget23} but genomic ${chromosome}:${genomicMin}-${genomicMax} (${genomicStrand}) has ${alignedTarget23}.`,
      });
      continue;
    }

    // 5. Deduplicate by genomic locus & protospacer sequence
    const dedupKey = `${chromosome}:${genomicMin}-${genomicMax}:${genomicStrand}:${cand.guideSequence}`;
    if (seenTargets.has(dedupKey)) {
      rejectedInvalidOrDuplicateCount++;
      rejectedCandidates.push({
        guideName: cand.guideName,
        guideSequence: cand.guideSequence,
        pamSequence: cand.pamSequence,
        cdsStart: cand.startPosition,
        cdsEnd: cand.endPosition,
        transcriptStrand: cand.strand,
        reason: "duplicate_target",
        exonsSpanned,
        details: `Duplicate candidate at ${dedupKey}.`,
      });
      continue;
    }
    seenTargets.add(dedupKey);

    // 6. Extract true 30-mer genomic context directly from chromosomal sequence
    // (Includes real intronic / UTR bases when candidate sits near an exon boundary)
    let genomicSeq30: string | null = null;
    let hasFullGenomicContext = false;

    if (genomicStrand === "+") {
      const ctxStart = genomicMin - 4 - paddedGenomicStart;
      const ctxEnd = genomicMax + 3 - paddedGenomicStart + 1;
      if (ctxStart >= 0 && ctxEnd <= paddedGenomicPlusSeq.length) {
        const candidate30 = paddedGenomicPlusSeq.slice(ctxStart, ctxEnd);
        if (
          candidate30.length === 30 &&
          /^[ACGT]{30}$/.test(candidate30) &&
          candidate30.slice(4, 24) === cand.guideSequence &&
          candidate30.slice(24, 27) === cand.pamSequence
        ) {
          genomicSeq30 = candidate30;
          hasFullGenomicContext = true;
        }
      }
    } else {
      const ctxStart = genomicMin - 3 - paddedGenomicStart;
      const ctxEnd = genomicMax + 4 - paddedGenomicStart + 1;
      if (ctxStart >= 0 && ctxEnd <= paddedGenomicPlusSeq.length) {
        const candidate30 = reverseComplement(paddedGenomicPlusSeq.slice(ctxStart, ctxEnd));
        if (
          candidate30.length === 30 &&
          /^[ACGT]{30}$/.test(candidate30) &&
          candidate30.slice(4, 24) === cand.guideSequence &&
          candidate30.slice(24, 27) === cand.pamSequence
        ) {
          genomicSeq30 = candidate30;
          hasFullGenomicContext = true;
        }
      }
    }

    validatedCandidates.push({
      ...cand,
      sequence30: genomicSeq30,
      hasFullContext: hasFullGenomicContext,
      mlStatus: hasFullGenomicContext ? "unassessed" : "incomplete_context",
      exonNumber: exonsSpanned[0],
      transcriptStrand: cand.strand,
      genomicStrand,
      strand: genomicStrand,
      genomicStart: genomicMin,
      genomicEnd: genomicMax,
      genomicProtospacerStart,
      genomicProtospacerEnd,
      genomicPamStart,
      genomicPamEnd,
      genomicCoordinates: `${chromosome}:${genomicMin}-${genomicMax} (${genomicStrand})`,
      genomicAlignmentVerified: true,
      genomicCoordinatesVerified: true,
      genomicCoordinateStatus: "verified",
    });
  }

  // Re-index finalRank and guideName consecutively after rejections
  const reindexed = validatedCandidates.map((c, idx) => ({
    ...c,
    guideName: `gRNA_${(idx + 1).toString().padStart(2, "0")}`,
    finalRank: idx + 1,
  }));

  return {
    cdsReconstructedMatchesReference: true,
    totalInitialCandidates: candidates.length,
    rejectedJunctionCount,
    rejectedAlignmentCount,
    rejectedInvalidOrDuplicateCount,
    validatedCount: reindexed.length,
    validatedCandidates: reindexed,
    rejectedCandidates,
  };
}

/**
 * Explicitly marks candidates as having unverified genomic coordinates when
 * verified exon boundaries and/or reference chromosomal DNA sequences are absent.
 * Never fabricates genomic coordinates via linear CDS arithmetic.
 */
export function markCandidatesWithUnverifiedCoordinates(
  candidates: ProcessedGrnaCandidate[],
  reason: string
): ProcessedGrnaCandidate[] {
  return candidates.map((cand) => ({
    ...cand,
    genomicStart: null,
    genomicEnd: null,
    genomicStrand: null,
    genomicCoordinates: null,
    genomicAlignmentVerified: false,
    genomicCoordinatesVerified: false,
    genomicCoordinateStatus: "unverified",
    genomicCoordinateReason: reason,
  }));
}
