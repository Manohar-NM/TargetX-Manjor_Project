import { describe, expect, it } from "vitest";
import {
  generateTargetXPdfReport,
  calculateGrnaHeuristicScore,
  PdfCandidateRow,
} from "../client/src/lib/generatePdfReport";

describe("TargetX Phase 4.9: Research Report Integrity & Scientific Consistency", () => {
  it("computes deterministic biological heuristic score accurately without ML dependency", () => {
    // Optimal GC (50%), G at pos 20, no poly-T, no homopolymers -> 85.0
    const optimalGuide = "GTTCTAGCCGTCAGGGTAAG";
    const score1 = calculateGrnaHeuristicScore(optimalGuide);
    expect(score1).toBe(85.0);

    // Tandem repeat GGAGGAGGAGGAGGAGGAGG: GC 70% (+10), G at pos 20 (+10), no poly-T -> 70.0
    const repeatGuide = "GGAGGAGGAGGAGGAGGAGG";
    const score2 = calculateGrnaHeuristicScore(repeatGuide);
    expect(score2).toBe(70.0);

    // Guide with poly-T termination signal (TTTT) -> severe penalty (-35)
    const polyTGuide = "GTTCTAGCCGTTTTGGTAAG";
    const scorePolyT = calculateGrnaHeuristicScore(polyTGuide);
    expect(scorePolyT).toBeLessThan(score1);
  });

  it("never invents missing biological target gene information", () => {
    // When targetGene is undefined/null
    const docUnspecified = generateTargetXPdfReport({
      saveToFile: false,
      candidates: [],
    });
    // In jsPDF, doc.output() returns the raw PDF stream as string
    const pdfOutputUnspecified = docUnspecified.output();
    expect(pdfOutputUnspecified).not.toContain("OsDREB1A / TP53");
    expect(pdfOutputUnspecified).toContain("Custom Sequence");

    // When targetGene is explicitly provided
    const docExplicit = generateTargetXPdfReport({
      targetGene: "TP53",
      organism: "Homo sapiens",
      genome: "hg38",
      coordinates: "chr17:7668402..7687550",
      saveToFile: false,
    });
    const pdfOutputExplicit = docExplicit.output();
    expect(pdfOutputExplicit).toContain("TP53");
    expect(pdfOutputExplicit).toContain("chr17:7668402..7687550");
  });

  it("dynamically references real candidate IDs in wet-lab protocol, never TX-007 / TX-003", () => {
    const candidates: PdfCandidateRow[] = [
      {
        rank: 1,
        id: "gRNA_01",
        sequence: "GTTCTAGCCGTCAGGGTAAG",
        pam: "CGG",
        strand: "+",
        start: 8,
        end: 30,
        gc: 55,
        heuristicScore: 85,
        efficiency: 0.58,
      },
      {
        rank: 2,
        id: "gRNA_02",
        sequence: "ATGGAACGTTCTAGCCGTCA",
        pam: "GGG",
        strand: "+",
        start: 1,
        end: 23,
        gc: 50,
        heuristicScore: 75,
        efficiency: null,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Must NOT contain fictional TX-007 or TX-003
    expect(pdfOutput).not.toContain("TX-007");
    expect(pdfOutput).not.toContain("TX-003");

    // Must dynamically reference top candidates gRNA_01 and gRNA_02
    expect(pdfOutput).toContain("gRNA_01");
    expect(pdfOutput).toContain("gRNA_02");
  });

  it("distinguishes tandem repeat duplicate spacer sequences via distinct physical coordinates", () => {
    // Tandem (AGG)n repeat producing identical 20-nt spacers spaced by 3 bp
    const repeatCandidates: PdfCandidateRow[] = [
      {
        rank: 5,
        id: "gRNA_05",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 96,
        end: 118,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.44,
      },
      {
        rank: 6,
        id: "gRNA_06",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 99,
        end: 121,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.49,
      },
      {
        rank: 7,
        id: "gRNA_07",
        sequence: "GGAGGAGGAGGAGGAGGAGG",
        pam: "AGG",
        strand: "+",
        start: 102,
        end: 124,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.50,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates: repeatCandidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Verify coordinates are rendered for each distinct locus
    expect(pdfOutput).toContain("96..118");
    expect(pdfOutput).toContain("99..121");
    expect(pdfOutput).toContain("102..124");
  });

  it("discloses ranking criteria and displays both heuristic suitability and ML continuous surrogate", () => {
    const candidates: PdfCandidateRow[] = [
      {
        rank: 3,
        id: "gRNA_03",
        sequence: "CTAGCCGTCAGGGTAAGCGG",
        pam: "CGG",
        strand: "+",
        start: 11,
        end: 33,
        gc: 65,
        heuristicScore: 70,
        efficiency: 0.57,
      },
      {
        rank: 4,
        id: "gRNA_04",
        sequence: "AGCCGTCAGGGTAAGCGGCG",
        pam: "GGG",
        strand: "+",
        start: 13,
        end: 35,
        gc: 70,
        heuristicScore: 70,
        efficiency: 0.60,
      },
    ];

    const doc = generateTargetXPdfReport({
      candidates,
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Discloses that ranking is primary by Heuristic Suitability with coordinate tie-breaking
    expect(pdfOutput).toContain("Ranking Rationale");
    expect(pdfOutput).toContain("Deterministic Sequence Quality Heuristic");

    // Both scores are present
    expect(pdfOutput).toContain("70/100");
    expect(pdfOutput).toContain("0.60");
    expect(pdfOutput).toContain("0.57");
  });

  it("labels feature attribution as Rule Set 2 linear weights and discloses non-causal interpretation", () => {
    const doc = generateTargetXPdfReport({
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Correct section title
    expect(pdfOutput).toContain("EMPIRICAL SEQUENCE FEATURE ATTRIBUTION");
    expect(pdfOutput).toContain("RULE SET 2");

    // Must not call feature weights SHAP in user-facing title
    expect(pdfOutput).not.toContain("SHAP VALUES SUMMARY");

    // Methodological disclosure
    expect(pdfOutput).toContain("Methodological Disclosure");
    expect(pdfOutput).toContain("Doench et al.");
  });

  it("includes all required scientific disclosures (surrogate metric, UNASSESSED off-target, inactive models)", () => {
    const doc = generateTargetXPdfReport({
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    // Azimuth surrogate metric and LOGO correlation
    expect(pdfOutput).toContain("Continuous Surrogate Metric");
    expect(pdfOutput).toContain("0.7570");
    expect(pdfOutput).toContain("0.8410");

    // Off-target status UNASSESSED
    expect(pdfOutput).toContain("UNASSESSED");

    // Inactive research models
    expect(pdfOutput).toContain("DeepSpCas9");
    expect(pdfOutput).toContain("DeepCRISPR");
  });

  it("handles zero-PAM targets without throwing errors or breaking layout", () => {
    const doc = generateTargetXPdfReport({
      candidates: [],
      targetGene: "Zero-PAM Test Region",
      goal: "Knockout attempt on non-canonical sequence",
      saveToFile: false,
    });
    const pdfOutput = doc.output();

    expect(pdfOutput).toContain("Zero-PAM Test Region");
    expect(pdfOutput).toContain("zero synthetic candidates");
  });
});
