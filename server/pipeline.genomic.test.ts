import { describe, expect, it } from "vitest";
import { RICE_REFERENCE_GENES } from "./pipeline/riceReferenceData";
import { extractAndRankGrnaCandidates, reverseComplement } from "./pipeline/dnaProcessor";
import {
  buildAndVerifyCdsGenomicMap,
  validateCandidatesAgainstGenome,
  markCandidatesWithUnverifiedCoordinates,
  ReferenceGeneRecord,
} from "./pipeline/genomicValidator";

describe("TargetX P0 Rice IRGSP-1.0 Annotation & Genomic Coordinate Validation Suite", () => {
  it("resolves OsDREB1A (LOC_Os09g35030 / Os09g0522200 / AF300970.1) distinct from OsDREB1C (LOC_Os06g03670 / Os06g0127100)", () => {
    const dreb1a = RICE_REFERENCE_GENES.OsDREB1A;
    const dreb1c = RICE_REFERENCE_GENES.OsDREB1C;

    expect(dreb1a.msuLocusId).toBe("LOC_Os09g35030");
    expect(dreb1a.rapDbId).toBe("Os09g0522200");
    expect(dreb1a.genbankId).toBe("AF300970.1");
    expect(dreb1a.chromosome).toBe("chr9");
    expect(dreb1a.strand).toBe("-");
    expect(dreb1a.cdsSeq.length).toBe(717);

    expect(dreb1c.msuLocusId).toBe("LOC_Os06g03670");
    expect(dreb1c.rapDbId).toBe("Os06g0127100");
    expect(dreb1c.chromosome).toBe("chr6");
    expect(dreb1c.strand).toBe("+");
    expect(dreb1c.cdsSeq.length).toBe(645);

    expect(dreb1a.cdsSeq).not.toBe(dreb1c.cdsSeq);
  });

  it("resolves OsbZIP23 accurately to LOC_Os02g52780 and RAP-DB Os02g0766700 (not Os02g0769700)", () => {
    const bzip23 = RICE_REFERENCE_GENES.OsbZIP23;
    expect(bzip23.msuLocusId).toBe("LOC_Os02g52780");
    expect(bzip23.rapDbId).toBe("Os02g0766700");
    expect(bzip23.ncbiGeneId).toBe("4330838");
    expect(bzip23.refSeqMrna).toBe("NM_001416921.1");
    expect(bzip23.assembly).toBe("IRGSP-1.0");
    expect(bzip23.chromosome).toBe("chr2");
    expect(bzip23.strand).toBe("-");
    expect(bzip23.exons.length).toBe(4);
    expect(bzip23.cdsSeq.length).toBe(1074);
  });

  it("reconstructs spliced CDS base-for-base from IRGSP-1.0 genomic DNA and GFF3 coding exons", () => {
    for (const key of ["OsbZIP23", "OsDREB1A", "OsDREB1C"] as const) {
      const gene = RICE_REFERENCE_GENES[key];
      const { verified } = buildAndVerifyCdsGenomicMap(gene);
      expect(verified).toBe(true);
    }
  });

  it("rejects exon-junction candidates in multi-exon OsbZIP23 and aligns all remaining candidates to chr2 genomic DNA", () => {
    const bzip23 = RICE_REFERENCE_GENES.OsbZIP23;
    const rawCands = extractAndRankGrnaCandidates(bzip23.cdsSeq);
    expect(rawCands.length).toBe(200);

    const validation = validateCandidatesAgainstGenome(rawCands, bzip23);
    expect(validation.cdsReconstructedMatchesReference).toBe(true);
    expect(validation.rejectedJunctionCount).toBe(8);
    expect(validation.rejectedAlignmentCount).toBe(0);
    expect(validation.rejectedInvalidOrDuplicateCount).toBe(0);
    expect(validation.validatedCount).toBe(192);

    // Independently verify every single validated candidate against raw paddedGenomicPlusSeq
    for (const cand of validation.validatedCandidates) {
      const gStart = cand.genomicStart as number;
      const gEnd = cand.genomicEnd as number;
      const gStrand = cand.genomicStrand as "+" | "-";
      expect(gEnd - gStart + 1).toBe(23);
      expect(cand.guideSequence.length).toBe(20);
      expect(/^[ACGT]GG$/.test(cand.pamSequence)).toBe(true);

      const offset = gStart - bzip23.paddedGenomicStart;
      const plus23 = bzip23.paddedGenomicPlusSeq.slice(offset, offset + 23);
      const aligned = gStrand === "+" ? plus23 : reverseComplement(plus23);
      expect(aligned).toBe(cand.guideSequence + cand.pamSequence);

      if (cand.sequence30) {
        expect(cand.sequence30.length).toBe(30);
        expect(cand.sequence30.slice(4, 24)).toBe(cand.guideSequence);
        expect(cand.sequence30.slice(24, 27)).toBe(cand.pamSequence);
      }
    }
  });

  it("maps multi-exon forward (+) strand genes accurately and rejects splice-junction candidates", () => {
    // Construct a deterministic multi-exon '+' strand reference gene with a 30-bp intron separating two exons
    const exon1 = "AAAA" + "GCTAGCTAGCTAGCTAGCTA" + "CGG" + "TT"; // 29 bp -> internal fwd target at CDS 5..27
    const intron = "ACACACACACACACACACACACACACACAC"; // 30 bp intron
    const exon2 = "AAT" + "CGATCGATCGATCGATCGAT" + "TGG" + "CCC"; // 29 bp -> boundary spans Exon1/Exon2 + internal target in Exon2
    // Place an NGG PAM right across the Exon 1 -> Exon 2 splice junction:
    // Last 21 nt of exon1 + first 2 nt of exon2 = junction target if spliced, rejected in genome!
    const paddedPlusSeq = "TTTTT" + exon1 + intron + exon2 + "AAAAA";
    const paddedStart = 1000;
    const exon1Start = paddedStart + 5;
    const exon1End = exon1Start + exon1.length - 1;
    const exon2Start = exon1End + 1 + intron.length;
    const exon2End = exon2Start + exon2.length - 1;
    const cdsSeq = exon1 + exon2;

    const fwdGene: ReferenceGeneRecord = {
      symbol: "SYNTH_FWD_EXON",
      rapDbId: "SYNTH_01",
      chromosome: "chr1",
      strand: "+",
      paddedGenomicStart: paddedStart,
      paddedGenomicPlusSeq: paddedPlusSeq,
      cdsSeq,
      exons: [
        { exonNumber: 1, exonId: "E1", start: exon1Start, end: exon1End, codingStart: exon1Start, codingEnd: exon1End },
        { exonNumber: 2, exonId: "E2", start: exon2Start, end: exon2End, codingStart: exon2Start, codingEnd: exon2End },
      ],
    };

    const raw = extractAndRankGrnaCandidates(cdsSeq);
    const report = validateCandidatesAgainstGenome(raw, fwdGene);
    expect(report.cdsReconstructedMatchesReference).toBe(true);
    expect(report.validatedCount).toBeGreaterThanOrEqual(2);
    expect(report.rejectedAlignmentCount).toBe(0);

    for (const c of report.validatedCandidates) {
      expect(c.genomicCoordinatesVerified).toBe(true);
      expect(c.genomicCoordinateStatus).toBe("verified");
      expect(c.genomicStrand).toBe(c.transcriptStrand); // For '+' strand gene, genomic strand matches transcript strand
      const slice = paddedPlusSeq.slice(
        (c.genomicStart as number) - paddedStart,
        (c.genomicEnd as number) - paddedStart + 1
      );
      const oriented = c.genomicStrand === "+" ? slice : reverseComplement(slice);
      expect(oriented).toBe(c.guideSequence + c.pamSequence);
    }
  });

  it("handles missing exon annotations cleanly and explicitly marks coordinates unverified without fabrication", () => {
    const partialCds = "ATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGGAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTC";
    const unannotatedGene: ReferenceGeneRecord = {
      symbol: "NO_EXON_GENE",
      rapDbId: "NONE",
      chromosome: "chr17",
      strand: "-",
      paddedGenomicStart: 1,
      paddedGenomicPlusSeq: "",
      cdsSeq: partialCds,
      exons: [],
    };

    const { verified } = buildAndVerifyCdsGenomicMap(unannotatedGene);
    expect(verified).toBe(false);

    const raw = extractAndRankGrnaCandidates(partialCds);
    expect(raw.length).toBeGreaterThan(0);
    expect(() => validateCandidatesAgainstGenome(raw, unannotatedGene)).toThrow();

    const marked = markCandidatesWithUnverifiedCoordinates(
      raw,
      "Missing exon boundaries and genomic sequence"
    );
    for (const c of marked) {
      expect(c.genomicCoordinatesVerified).toBe(false);
      expect(c.genomicCoordinateStatus).toBe("unverified");
      expect(c.genomicAlignmentVerified).toBe(false);
      expect(c.genomicStart).toBeNull();
      expect(c.genomicEnd).toBeNull();
      expect(c.genomicStrand).toBeNull();
      expect(c.genomicCoordinates).toBeNull();
      expect(c.startPosition).toBeGreaterThanOrEqual(1);
    }
  });
});
