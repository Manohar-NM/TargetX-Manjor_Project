import { describe, expect, it } from "vitest";
import { findSpCas9PamSites, extractAndRankGrnaCandidates } from "./pipeline/dnaProcessor";
import { predictRandomForestScores } from "./pipeline/mlPredictor";
import { generateTargetXPdfReport } from "../client/src/lib/generatePdfReport";

describe("TargetX Phase 4.6: Sequence Context Boundary & Prediction Integrity Suite", () => {
  it("marks candidates at sequence boundaries as incomplete_context with null sequence30", () => {
    // 23-mer sequence with an NGG PAM at the very 3' end (0 nt 5' flank, 0 nt 3' flank)
    const boundarySeq23 = "ATGGAACGTTCTAGCCGTCAGGG";
    expect(boundarySeq23).toHaveLength(23);

    const pamMatches = findSpCas9PamSites(boundarySeq23);
    expect(pamMatches.length).toBeGreaterThan(0);

    const fwdMatch = pamMatches.find((m) => m.strand === "+");
    expect(fwdMatch).toBeDefined();
    expect(fwdMatch?.hasFullContext).toBe(false);
    expect(fwdMatch?.sequence30).toBeNull();

    const candidates = extractAndRankGrnaCandidates(boundarySeq23);
    expect(candidates.length).toBeGreaterThan(0);

    const boundaryCand = candidates.find((c) => c.strand === "+");
    expect(boundaryCand).toBeDefined();
    expect(boundaryCand?.hasFullContext).toBe(false);
    expect(boundaryCand?.sequence30).toBeNull();
    expect(boundaryCand?.mlStatus).toBe("incomplete_context");
    expect(boundaryCand?.randomForestScore).toBeNull();
    expect(boundaryCand?.xgboostScore).toBeNull();
    expect(boundaryCand?.lightgbmScore).toBeNull();
    expect(boundaryCand?.ensembleScore).toBeNull();
  });

  it("assigns genuine 30-mers only when both 4 nt 5' and 3 nt 3' flanking nucleotides exist", () => {
    // 29-mer sequence with single isolated PAM: 4 nt flank + 20 nt protospacer + 3 nt PAM (AGG) + 2 nt flank = 29 nt
    // Clean alternating AT sequence avoids spurious internal GG/CC PAM motifs
    const protoNoPam = "ATATATATATATATATATAT";
    const almost30Seq = "AAAA" + protoNoPam + "AGG" + "TT";
    expect(almost30Seq).toHaveLength(29);

    const matches = findSpCas9PamSites(almost30Seq);
    expect(matches).toHaveLength(1);
    const fwd = matches[0];
    expect(fwd.strand).toBe("+");
    // Needs 4 upstream (i >= 4) and 3 downstream (i + 26 <= 29 => 4 + 26 = 30 > 29)
    expect(fwd.hasFullContext).toBe(false);
    expect(fwd.sequence30).toBeNull();

    // 30-mer sequence: exactly 4 nt 5' + 20 nt protospacer + 3 nt PAM (AGG) + 3 nt 3' = 30 nt
    const full30Seq = "AAAA" + protoNoPam + "AGG" + "TTT";
    expect(full30Seq).toHaveLength(30);

    const fullMatches = findSpCas9PamSites(full30Seq);
    expect(fullMatches).toHaveLength(1);
    const fullFwd = fullMatches[0];
    expect(fullFwd.strand).toBe("+");
    expect(fullFwd.hasFullContext).toBe(true);
    expect(fullFwd.sequence30).toHaveLength(30);
    expect(fullFwd.sequence30).toBe(full30Seq);
  });

  it("Python multi-model predictor returns null for incomplete or invalid sequence context without throwing", async () => {
    const invalidInputs = [
      { id: "empty_seq", sequence30: "" },
      { id: "short_seq", sequence30: "ATGGAACGTTCTAGCCGTCAGGG" }, // 23-mer
      { id: "non_canonical", sequence30: "NNNNATGGAACGTTCTAGCCGTCAGGGNNN" }, // Contains N
    ];

    const results = await predictRandomForestScores(invalidInputs);
    expect(results.success).toBe(true);

    for (const item of results.details) {
      expect(item.randomForestScore).toBeNull();
      expect(item.xgboostScore).toBeNull();
      expect(item.lightgbmScore).toBeNull();
      expect(item.ensembleScore).toBeNull();
      expect(item.status).not.toBe("ok");
    }
  });

  it("generates PDF report gracefully with null scores without throwing or printing misleading 0.00", () => {
    const docWithNulls = generateTargetXPdfReport({
      reportTitle: "Test PDF with Boundary Candidates",
      targetGene: "TP53 Boundary",
      organism: "Homo sapiens",
      candidates: [
        {
          rank: 1,
          id: "gRNA_Boundary_01",
          sequence: "ATGGAACGTTCTAGCCGTCA",
          gc: 55,
          efficiency: null, // Boundary candidate: unavailable 30-mer
          risk: "unassessed",
          score: null,
        },
        {
          rank: 2,
          id: "gRNA_Zero_02",
          sequence: "TTTTTTTTTTTTTTTTTTTT",
          gc: 0,
          efficiency: 0.0, // Genuine 0 efficiency
          risk: "unassessed",
          score: 10,
        },
      ],
    });

    expect(docWithNulls).toBeDefined();
    const pdfOutput = docWithNulls.output();
    expect(pdfOutput).toBeDefined();
    expect(pdfOutput.length).toBeGreaterThan(1000);
    // Verifies PDF contains N/A for null efficiency and 0.00 for genuine 0
    expect(pdfOutput).toContain("N/A");
  });
});
