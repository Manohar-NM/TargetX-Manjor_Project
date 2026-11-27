import { describe, expect, it } from "vitest";
import {
  calculateCfdScore,
  calculateMitHitScore,
  calculateAggregateMitScore,
  scoreOffTargetAlignment,
  validateAndNormalizeAlignment,
  dnaComplement,
  reverseComplement,
  MIT_POSITION_PENALTIES,
  CFD_PAM_WEIGHTS,
  CFD_MISMATCH_WEIGHTS,
  OffTargetAlignmentInput,
} from "./pipeline/offtargetScorer";

describe("TargetX Phase 5.7: Deterministic CFD & MIT Off-Target Scoring Engine", () => {
  // Test guides and sequences
  const GUIDE_20 = "GAGTCCGAGCAGAAGAAGAA"; // Canonical EMX1 spacer
  const TARGET_20_MATCH = "GAGTCCGAGCAGAAGAAGAA";
  const TARGET_23_MATCH_NGG = "GAGTCCGAGCAGAAGAAGAATGG";
  const TARGET_23_MATCH_NAG = "GAGTCCGAGCAGAAGAAGAATAG";
  const TARGET_23_MATCH_NGA = "GAGTCCGAGCAGAAGAAGAATGA";
  const TARGET_23_MATCH_INVALID_PAM = "GAGTCCGAGCAGAAGAAGAATAA";

  // ──────────────────────────────────────────────────────────────────────────
  // 1. Alignment Parsing & Input Validation
  // ──────────────────────────────────────────────────────────────────────────
  describe("Input Validation & Normalization", () => {
    it("accepts valid 20-nt guide and 20-nt target with explicit PAM", () => {
      const res = validateAndNormalizeAlignment({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_20_MATCH,
        pamSequence: "CGG",
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.guideRNA).toBe(GUIDE_20.replace(/T/g, "U"));
        expect(res.data.pam2).toBe("GG");
      }
    });

    it("accepts 23-nt target sequence containing embedded PAM", () => {
      const res = validateAndNormalizeAlignment({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NGG,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.targetSpacer).toBe(GUIDE_20.replace(/T/g, "U"));
        expect(res.data.pam2).toBe("GG");
      }
    });

    it("treats DNA (T) and RNA (U) interchangeably and identically", () => {
      const guideRNA = "GAGUCCGAGCAGAAGAAGAA";
      const resDNA = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_20_MATCH,
        pamSequence: "TGG",
      });
      const resRNA = calculateCfdScore({
        guideSequence: guideRNA,
        targetSequence: TARGET_20_MATCH,
        pamSequence: "UGG",
      });
      expect(resDNA.score).toBe(resRNA.score);
      expect(resDNA.percentage).toBe(resRNA.percentage);
    });

    it("rejects guide length != 20 nucleotides with invalid_input status", () => {
      const shortRes = calculateCfdScore({
        guideSequence: "GAGTCCGAGC",
        targetSequence: TARGET_20_MATCH,
      });
      expect(shortRes.status).toBe("invalid_input");
      expect(shortRes.score).toBeNull();
      expect(shortRes.error).toContain("exactly 20 nucleotides");

      const longRes = calculateMitHitScore({
        guideSequence: "GAGTCCGAGCAGAAGAAGAATTTT",
        targetSequence: TARGET_20_MATCH,
      });
      expect(longRes.status).toBe("invalid_input");
      expect(longRes.hitScore).toBeNull();
    });

    it("rejects target length not equal to 20 or 23 nucleotides", () => {
      const badTargetRes = scoreOffTargetAlignment({
        guideSequence: GUIDE_20,
        targetSequence: "GAGTCCGAGCAGAAGAAG", // 18 nt
      });
      expect(badTargetRes.status).toBe("invalid_input");
      expect(badTargetRes.cfd.score).toBeNull();
      expect(badTargetRes.mit.hitScore).toBeNull();
    });

    it("rejects non-IUPAC nucleotide characters (e.g. N, X, numbers)", () => {
      const resN = calculateCfdScore({
        guideSequence: "GAGTCCGAGCAGAAGAAGAN",
        targetSequence: TARGET_20_MATCH,
      });
      expect(resN.status).toBe("invalid_input");
      expect(resN.error).toContain("invalid nucleotide");

      const resX = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: "GAGTCCGAGCAGAAGAAGAX",
      });
      expect(resX.status).toBe("invalid_input");
      expect(resX.error).toContain("invalid nucleotide");
    });

    it("rejects mismatch between explicit pamSequence and 23-nt suffix", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NGG, // ends with TGG -> PAM 'GG'
        pamSequence: "NAG", // ends with AG -> conflict
      });
      expect(res.status).toBe("invalid_input");
      expect(res.error).toContain("Mismatch between explicit pamSequence");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. Strict Bulge & Indel Rejection Policy
  // ──────────────────────────────────────────────────────────────────────────
  describe("Bulge and Indel Rejection Policy", () => {
    it("rejects RNA bulge (-) with unsupported_bulge status and null score", () => {
      const res = calculateCfdScore({
        guideSequence: "GAGTCCGA-CAGAAGAAGAA",
        targetSequence: TARGET_20_MATCH,
      });
      expect(res.status).toBe("unsupported_bulge");
      expect(res.score).toBeNull();
      expect(res.error).toContain("canonical CFD and MIT scoring models");
    });

    it("rejects DNA bulge (.) in target sequence with unsupported_bulge", () => {
      const res = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: "GAGTCCGA.CAGAAGAAGAA",
      });
      expect(res.status).toBe("unsupported_bulge");
      expect(res.hitScore).toBeNull();
      expect(res.error).toContain("bulges or indel alignments are not supported");
    });

    it("rejects CIGAR insertion (I) or deletion (D) with unsupported_bulge", () => {
      const resCigarD = scoreOffTargetAlignment({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_20_MATCH,
        cigar: "10M1D9M",
      });
      expect(resCigarD.status).toBe("unsupported_bulge");
      expect(resCigarD.cfd.score).toBeNull();
      expect(resCigarD.mit.hitScore).toBeNull();

      const resCigarI = scoreOffTargetAlignment({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_20_MATCH,
        cigar: "19M1I",
      });
      expect(resCigarI.status).toBe("unsupported_bulge");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. CFD Scoring Engine (Doench et al., 2016)
  // ──────────────────────────────────────────────────────────────────────────
  describe("CFD Cutting Frequency Determination Engine", () => {
    it("calculates 1.0 (100%) for exact match with canonical NGG PAM", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NGG,
      });
      expect(res.status).toBe("valid");
      expect(res.score).toBe(1.0);
      expect(res.percentage).toBe(100.0);
      expect(res.mismatches).toBe(0);
      expect(res.pamPenalty).toBe(1.0);
      expect(res.pam).toBe("GG");
    });

    it("penalizes non-canonical NAG PAM with exact published weight (~0.2593)", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NAG,
      });
      expect(res.status).toBe("valid");
      expect(res.mismatches).toBe(0);
      expect(res.pam).toBe("AG");
      // Published Doench 2016 NAG penalty: 0.259259259
      expect(res.score).toBeCloseTo(0.25925926, 6);
      expect(res.percentage).toBeCloseTo(25.925926, 4);
    });

    it("penalizes non-canonical NGA PAM with exact published weight (~0.0694)", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NGA,
      });
      expect(res.status).toBe("valid");
      expect(res.pam).toBe("GA");
      // Published Doench 2016 NGA penalty: 0.069444444
      expect(res.score).toBeCloseTo(0.06944444, 6);
    });

    it("assigns 0.0 for non-functional PAM (e.g. NAA)", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_INVALID_PAM,
      });
      expect(res.status).toBe("valid");
      expect(res.score).toBe(0.0);
      expect(res.pamPenalty).toBe(0.0);
    });

    it("calculates single-mismatch CFD score with exact substitution lookup", () => {
      // GUIDE_20: GAGTCCGAGCAGAAGAAGAA (pos 20 is A)
      // Mismatch at pos 20: target has G at pos 20 -> GAGTCCGAGCAGAAGAAGAG
      // Target base G has complement C. Key: 'rA:dC,20'
      const targetMM20 = "GAGTCCGAGCAGAAGAAGAGTGG";
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: targetMM20,
      });
      expect(res.status).toBe("valid");
      expect(res.mismatches).toBe(1);
      expect(res.mismatchPositions).toEqual([20]);

      const expectedWeight = CFD_MISMATCH_WEIGHTS["rA:dC,20"]; // 0.764705882
      expect(expectedWeight).toBeDefined();
      expect(res.score).toBeCloseTo(expectedWeight, 6);
      expect(res.mismatchDetails[0].penalty).toBeCloseTo(expectedWeight, 6);
    });

    it("calculates multi-mismatch CFD score as exact product of penalties and PAM", () => {
      // Pos 1: Guide has G, Target has C -> target complement G. Key: 'rG:dG,1'
      // Pos 20: Guide has A, Target has G -> target complement C. Key: 'rA:dC,20'
      const targetMM1_20 = "CAGTCCGAGCAGAAGAAGAGTGG";
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: targetMM1_20,
      });
      expect(res.status).toBe("valid");
      expect(res.mismatches).toBe(2);
      expect(res.mismatchPositions).toEqual([1, 20]);

      const p1 = CFD_MISMATCH_WEIGHTS["rG:dG,1"];
      const p20 = CFD_MISMATCH_WEIGHTS["rA:dC,20"];
      const expectedScore = p1 * p20 * 1.0; // NGG PAM = 1.0
      expect(res.score).toBeCloseTo(expectedScore, 8);
    });

    it("strictly bounds all scores between 0.0 and 1.0", () => {
      const res = calculateCfdScore({
        guideSequence: GUIDE_20,
        targetSequence: "TTTTTTTTTTTTTTTTTTTTTGG",
      });
      expect(res.score).toBeGreaterThanOrEqual(0.0);
      expect(res.score).toBeLessThanOrEqual(1.0);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. MIT Specificity Scoring Engine (Hsu et al., 2013)
  // ──────────────────────────────────────────────────────────────────────────
  describe("MIT Specificity Scoring Engine", () => {
    it("calculates 1.0 for exact match hit score", () => {
      const res = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_20_MATCH,
      });
      expect(res.status).toBe("valid");
      expect(res.hitScore).toBe(1.0);
      expect(res.mismatches).toBe(0);
      expect(res.positionTerm).toBe(1.0);
      expect(res.distanceTerm).toBe(1.0);
      expect(res.mismatchCountTerm).toBe(1.0);
    });

    it("calculates single-mismatch hit score matching Hsu et al. weights", () => {
      // Pos 3 mismatch (index 2): penalty e_3 = 0.014
      // Target: GACTCCGAGCAGAAGAAGAA (pos 3 mutated from G to C)
      const targetMM3 = "GACTCCGAGCAGAAGAAGAA";
      const res3 = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: targetMM3,
      });
      expect(res3.status).toBe("valid");
      expect(res3.mismatches).toBe(1);
      expect(res3.mismatchPositions).toEqual([3]);
      // W = (1 - 0.014) * 1.0 * (1/1^2) = 0.986
      expect(res3.hitScore).toBeCloseTo(0.986, 6);
      expect(res3.positionTerm).toBeCloseTo(0.986, 6);
      expect(res3.distanceTerm).toBe(1.0);

      // Pos 20 mismatch (index 19, adjacent to PAM): penalty e_20 = 0.583
      // Target: GAGTCCGAGCAGAAGAAGAG (pos 20 mutated from A to G)
      const targetMM20 = "GAGTCCGAGCAGAAGAAGAG";
      const res20 = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: targetMM20,
      });
      expect(res20.status).toBe("valid");
      expect(res20.mismatches).toBe(1);
      // W = (1 - 0.583) * 1.0 * (1/1^2) = 0.417
      expect(res20.hitScore).toBeCloseTo(0.417, 6);
    });

    it("penalizes adjacent mismatches more heavily than spaced mismatches via distance term", () => {
      // Spaced mismatches: pos 1 and pos 20 (d_mean = 19)
      // d_mean = 19 -> (19 - 19)/19 * 4 + 1 = 1.0 -> distanceTerm = 1.0
      // pos 1 penalty = 0.0 -> (1 - 0) = 1.0
      // pos 20 penalty = 0.583 -> (1 - 0.583) = 0.417
      // count term = 1 / 4 = 0.25
      // W_spaced = 0.417 * 1.0 * 0.25 = 0.10425
      const targetSpaced = "CAGTCCGAGCAGAAGAAGAG"; // pos 1 and 20 mutated
      const resSpaced = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: targetSpaced,
      });
      expect(resSpaced.distanceTerm).toBeCloseTo(1.0, 6);
      expect(resSpaced.hitScore).toBeCloseTo(0.10425, 6);

      // Adjacent mismatches: pos 19 and pos 20 (d_mean = 1)
      // d_mean = 1 -> ((19 - 1)/19) * 4 + 1 = (18/19)*4 + 1 = 4.78947 -> distanceTerm = 1 / 4.78947 = 0.20879
      const targetAdjacent = "GAGTCCGAGCAGAAGAAGCC"; // pos 19 and 20 mutated
      const resAdjacent = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: targetAdjacent,
      });
      expect(resAdjacent.distanceTerm).toBeLessThan(resSpaced.distanceTerm);
      expect(resAdjacent.distanceTerm).toBeCloseTo(1.0 / (((19 - 1) / 19) * 4 + 1), 5);
      expect(resAdjacent.hitScore!).toBeLessThan(resSpaced.hitScore!);
    });

    it("calculates aggregate MIT Guide Specificity Score correctly", () => {
      // Scenario A: 0 off-targets -> Score = 100.0
      const agg0 = calculateAggregateMitScore([]);
      expect(agg0.aggregateScore).toBe(100.0);
      expect(agg0.totalHits).toBe(0);
      expect(agg0.status).toBe("empty");

      // Scenario B: 1 perfect off-target hit (W = 1.0) -> Score = 100 / (1 + 1) = 50.0
      const agg1 = calculateAggregateMitScore([1.0]);
      expect(agg1.aggregateScore).toBe(50.0);
      expect(agg1.sumHitWeights).toBe(1.0);
      expect(agg1.validHitsCount).toBe(1);

      // Scenario C: Multiple hits accumulate monotonically
      const aggMulti = calculateAggregateMitScore([1.0, 0.5, 0.25]);
      // S = 100 / (1 + 1.75) = 100 / 2.75 = 36.3636...
      expect(aggMulti.aggregateScore).toBeCloseTo(100.0 / 2.75, 4);
      expect(aggMulti.sumHitWeights).toBe(1.75);
    });

    it("accepts heterogeneous hit inputs in calculateAggregateMitScore", () => {
      const hitInput: OffTargetAlignmentInput = {
        guideSequence: GUIDE_20,
        targetSequence: "GACTCCGAGCAGAAGAAGAA", // pos 3 MM -> W = 0.986
      };
      const hitResult = calculateMitHitScore({
        guideSequence: GUIDE_20,
        targetSequence: "GAGTCCGAGCAGAAGAAGAG", // pos 20 MM -> W = 0.417
      });
      const rawWeight = 0.25;

      const agg = calculateAggregateMitScore([hitInput, hitResult, rawWeight]);
      expect(agg.totalHits).toBe(3);
      expect(agg.validHitsCount).toBe(3);
      expect(agg.sumHitWeights).toBeCloseTo(0.986 + 0.417 + 0.25, 4);
      expect(agg.aggregateScore).toBeCloseTo(100.0 / (1.0 + 0.986 + 0.417 + 0.25), 4);
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. Combined Evaluator (scoreOffTargetAlignment)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Combined Evaluator (scoreOffTargetAlignment)", () => {
    it("returns both CFD and MIT results for valid alignment", () => {
      const res = scoreOffTargetAlignment({
        guideSequence: GUIDE_20,
        targetSequence: TARGET_23_MATCH_NGG,
      });
      expect(res.status).toBe("valid");
      expect(res.cfd.score).toBe(1.0);
      expect(res.mit.hitScore).toBe(1.0);
      expect(res.cfd.status).toBe("valid");
      expect(res.mit.status).toBe("valid");
    });

    it("propagates unsupported_bulge status when gap is present", () => {
      const res = scoreOffTargetAlignment({
        guideSequence: "GAGTCCGAGCA-AAGAAGAA",
        targetSequence: TARGET_20_MATCH,
      });
      expect(res.status).toBe("unsupported_bulge");
      expect(res.cfd.score).toBeNull();
      expect(res.mit.hitScore).toBeNull();
    });

    it("propagates invalid_input when sequences are malformed", () => {
      const res = scoreOffTargetAlignment({
        guideSequence: "SHORT",
        targetSequence: TARGET_20_MATCH,
      });
      expect(res.status).toBe("invalid_input");
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 6. Deterministic Reproducibility
  // ──────────────────────────────────────────────────────────────────────────
  describe("Deterministic Reproducibility", () => {
    it("yields bitwise identical scores across 100 consecutive executions", () => {
      const input: OffTargetAlignmentInput = {
        guideSequence: GUIDE_20,
        targetSequence: "CAGTCCGAGCAGAAGAAGAGTGG",
      };

      const baseline = scoreOffTargetAlignment(input);

      for (let i = 0; i < 100; i++) {
        const current = scoreOffTargetAlignment(input);
        expect(current.cfd.score).toBe(baseline.cfd.score);
        expect(current.cfd.percentage).toBe(baseline.cfd.percentage);
        expect(current.mit.hitScore).toBe(baseline.mit.hitScore);
        expect(current.mit.distanceTerm).toBe(baseline.mit.distanceTerm);
        expect(current.mit.positionTerm).toBe(baseline.mit.positionTerm);
      }
    });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 7. Independent Published Reference Verification & Equivalence Suite
  // (Benchmarked directly against Doench et al. 2016 & Hsu et al. 2013 / CRISPOR)
  // ──────────────────────────────────────────────────────────────────────────
  describe("Independent Published Reference Verification & Equivalence Suite", () => {
    // Reference Guide: EMX1 wildtype spacer
    const WT = "GAGTCCGAGCAGAAGAAGAA";

    // 1. Perfect Match (NGG PAM)
    it("Benchmark 1: Perfect match (NGG PAM) yields CFD=1.0 (100%) and MIT=1.0 (100%)", () => {
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: WT, pamSequence: "TGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: WT });

      expect(cfd.status).toBe("valid");
      expect(cfd.score).toBe(1.0);
      expect(cfd.percentage).toBe(100.0);

      // MIT zero-mismatch edge case verification
      expect(mit.status).toBe("valid");
      expect(mit.mismatches).toBe(0);
      expect(mit.hitScore).toBe(1.0); // Normalized scale [0, 1]
      expect(mit.hitPercentage).toBe(100.0); // Percentage scale [0, 100]
      expect(mit.positionTerm).toBe(1.0);
      expect(mit.distanceTerm).toBe(1.0);
      expect(mit.mismatchCountTerm).toBe(1.0); // No division by zero
    });

    // 2. One Mismatch at PAM-distal position 3 (G -> C)
    it("Benchmark 2: One mismatch at pos 3 matches authoritative Doench & Hsu calculations", () => {
      const sg = "GACTCCGAGCAGAAGAAGAA"; // pos 3 mismatch
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: sg, pamSequence: "CGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: sg });

      // Expected Doench 2016 CFD: 0.38461538 (38.461538%)
      expect(cfd.score).toBeCloseTo(0.38461538, 8);
      expect(cfd.percentage).toBeCloseTo(38.461538, 6);

      // Expected Hsu 2013 MIT: 1 - 0.014 = 0.98600000 (98.600000%)
      expect(mit.hitScore).toBeCloseTo(0.986, 6);
      expect(mit.hitPercentage).toBeCloseTo(98.6, 4);
      expect(mit.distanceTerm).toBe(1.0); // 1 MM special case distance term = 1.0
    });

    // 3. One Mismatch at PAM-proximal position 20 (A -> G)
    it("Benchmark 3: One mismatch at pos 20 matches authoritative Doench & Hsu calculations", () => {
      const sg = "GAGTCCGAGCAGAAGAAGAG"; // pos 20 mismatch
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: sg, pamSequence: "TGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: sg });

      // Expected Doench 2016 CFD: 0.76470588 (76.470588%)
      expect(cfd.score).toBeCloseTo(0.76470588, 8);
      expect(cfd.percentage).toBeCloseTo(76.470588, 6);

      // Expected Hsu 2013 MIT: 1 - 0.583 = 0.41700000 (41.700000%)
      expect(mit.hitScore).toBeCloseTo(0.417, 6);
      expect(mit.hitPercentage).toBeCloseTo(41.7, 4);
    });

    // 4. Multiple Mismatches: 3 Mismatches at Pos 2, 10, 18
    it("Benchmark 4: 3 mismatches at pos 2, 10, 18 match multi-penalty products", () => {
      const sg = "GCGTCCGAGTAGAAGAAGCA"; // pos 2 (A->C), pos 10 (C->T), pos 18 (A->C)
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: sg, pamSequence: "TGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: sg });

      // Expected Doench 2016 CFD: 0.15299913 (15.299913%)
      expect(cfd.score).toBeCloseTo(0.15299913, 8);
      expect(cfd.percentage).toBeCloseTo(15.299913, 6);

      // Expected Hsu 2013 MIT: 0.01004041 (1.004041%)
      expect(mit.hitScore).toBeCloseTo(0.01004041, 8);
      expect(mit.hitPercentage).toBeCloseTo(1.004041, 6);
      expect(mit.mismatches).toBe(3);
    });

    // 5. Adjacent Mismatches at Pos 19 and 20 (d_mean = 1)
    it("Benchmark 5: Adjacent mismatches (pos 19, 20) are severely penalized by distance term", () => {
      const sg = "GAGTCCGAGCAGAAGAAGCC"; // pos 19 and 20 mutated
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: sg, pamSequence: "GGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: sg });

      // Expected Doench 2016 CFD: 0.04702194 (4.702194%)
      expect(cfd.score).toBeCloseTo(0.04702194, 8);

      // Expected Hsu 2013 MIT: 0.00685644 (0.685644%)
      expect(mit.hitScore).toBeCloseTo(0.00685644, 8);
      expect(mit.distanceTerm).toBeCloseTo(1.0 / (((19 - 1) / 19) * 4 + 1), 6);
    });

    // 6. Separated Mismatches at Pos 1 and 20 (d_mean = 19)
    it("Benchmark 6: Separated mismatches (pos 1, 20) receive distanceTerm = 1.0", () => {
      const sg = "CAGTCCGAGCAGAAGAAGAG"; // pos 1 and 20 mutated
      const cfd = calculateCfdScore({ guideSequence: WT, targetSequence: sg, pamSequence: "AGG" });
      const mit = calculateMitHitScore({ guideSequence: WT, targetSequence: sg });

      // Expected Doench 2016 CFD: 0.54621849 (54.621849%)
      expect(cfd.score).toBeCloseTo(0.54621849, 8);

      // Expected Hsu 2013 MIT: 0.10425000 (10.425000%)
      expect(mit.hitScore).toBeCloseTo(0.10425, 6);
      expect(mit.distanceTerm).toBeCloseTo(1.0, 6); // d_mean = 19 -> distanceTerm = 1.0
    });

    // 7. Noncanonical PAM Cleavage Multipliers
    it("Benchmark 7: Noncanonical PAM variants match published activity factors", () => {
      // NAG PAM: 0.25925926
      const nag = calculateCfdScore({ guideSequence: WT, targetSequence: WT, pamSequence: "CAG" });
      expect(nag.score).toBeCloseTo(0.25925926, 8);
      expect(nag.pamPenalty).toBeCloseTo(0.25925926, 8);

      // NGA PAM: 0.06944444
      const nga = calculateCfdScore({ guideSequence: WT, targetSequence: WT, pamSequence: "CGA" });
      expect(nga.score).toBeCloseTo(0.06944444, 8);

      // Non-functional PAM (NAA): 0.0
      const naa = calculateCfdScore({ guideSequence: WT, targetSequence: WT, pamSequence: "TAA" });
      expect(naa.score).toBe(0.0);
    });

    // 8. Reverse-Strand Alignment Handling
    it("Benchmark 8: Reverse-strand alignments correctly score via reverseComplement", () => {
      // Genomic target on '-' strand: 5'-TTCTTCTTCTGCTCGGACTC-3' (revcom of WT)
      // When aligned against guide, protospacer is reverse complement of genomic (+) strand
      const genomicMinusStrandSeq = reverseComplement(WT);
      expect(genomicMinusStrandSeq).toBe("TTCTTCTTCTGCTCGGACTC");

      // Caller re-orients reverse-strand genomic hit to protospacer strand
      const orientedProtospacer = reverseComplement(genomicMinusStrandSeq);
      expect(orientedProtospacer).toBe(WT);

      const res = scoreOffTargetAlignment({
        guideSequence: WT,
        targetSequence: orientedProtospacer,
        pamSequence: "TGG",
        strand: "-",
      });
      expect(res.status).toBe("valid");
      expect(res.cfd.score).toBe(1.0);
      expect(res.mit.hitScore).toBe(1.0);
    });

    // 9. Multiple Off-Target Hits Aggregation & Mathematical Equivalence
    it("Benchmark 9: Rigorous mathematical equivalence between normalized and percentage aggregation", () => {
      // 4 off-target hits with known published weights:
      // Hit 1: Perfect match (norm = 1.0, pct = 100.0)
      // Hit 2: Pos 3 MM (norm = 0.986, pct = 98.6)
      // Hit 3: Pos 20 MM (norm = 0.417, pct = 41.7)
      // Hit 4: Adjacent MM (norm = 0.00685644, pct = 0.685644)
      const hitScoresNorm = [1.0, 0.986, 0.417, 0.00685644];
      const hitScoresPct = [100.0, 98.6, 41.7, 0.685644];

      // Form 1: 100 / (1 + sum(normalized))
      const aggNorm = calculateAggregateMitScore(hitScoresNorm, { scale: "normalized" });

      // Form 2: 10000 / (100 + sum(percentage)) = 100 / (1 + sum(percentage / 100))
      const aggPct = calculateAggregateMitScore(hitScoresPct, { scale: "percentage" });

      // Auto-detect mode
      const aggAutoNorm = calculateAggregateMitScore(hitScoresNorm, { scale: "auto" });
      const aggAutoPct = calculateAggregateMitScore(hitScoresPct, { scale: "auto" });

      // Expected guide specificity score: 29.326748
      expect(aggNorm.aggregateScore).toBeCloseTo(29.326748, 6);
      expect(aggPct.aggregateScore).toBeCloseTo(29.326748, 6);
      expect(aggAutoNorm.aggregateScore).toBeCloseTo(29.326748, 6);
      expect(aggAutoPct.aggregateScore).toBeCloseTo(29.326748, 6);

      // Verify absolute numerical difference is zero (< 1e-12)
      const absDiff = Math.abs(aggNorm.aggregateScore - aggPct.aggregateScore);
      expect(absDiff).toBeLessThan(1e-12);

      // Verify sum representations
      expect(aggNorm.sumHitWeights).toBeCloseTo(2.40985644, 6);
      expect(aggPct.sumHitWeightsPercentage).toBeCloseTo(240.985644, 4);
    });

    // 10. No Off-Target Hits
    it("Benchmark 10: Zero off-target hits returns exactly 100.0 guide-level specificity", () => {
      const aggEmpty = calculateAggregateMitScore([]);
      expect(aggEmpty.aggregateScore).toBe(100.0);
      expect(aggEmpty.totalHits).toBe(0);
      expect(aggEmpty.validHitsCount).toBe(0);
      expect(aggEmpty.sumHitWeights).toBe(0.0);
      expect(aggEmpty.status).toBe("empty");
    });
  });
});
