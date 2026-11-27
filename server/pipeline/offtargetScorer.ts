/**
 * TargetX Deterministic Off-Target Scoring Engine
 * Phase 5.7: Cutting Frequency Determination (CFD) + MIT Specificity Scoring
 *
 * Scientific References:
 * 1. CFD Scoring:
 *    Doench, J.G., Fusi, N., Sullender, M. et al. Optimized sgRNA design to maximize activity
 *    and minimize off-target effects of CRISPR-Cas9. Nat Biotechnol 34, 184-191 (2016).
 *    DOI: 10.1038/nbt.3437
 *
 * 2. MIT Specificity Scoring:
 *    Hsu, P.D., Scott, D.A., Weinstein, J.A. et al. DNA targeting specificity of RNA-guided
 *    Cas9 nucleases. Nat Biotechnol 31, 827-832 (2013).
 *    DOI: 10.1038/nbt.2647
 *
 * SCOPE & BOUNDARIES:
 * - This engine implements deterministic mathematical scoring for verified guide-target alignments.
 * - It does NOT perform genome-wide searches, index genomes, or declare guides biologically safe.
 * - Stage 5 remains unassessed when whole-genome search infrastructure is absent.
 * - Bulges/indels are rejected with explicit diagnostic errors per the canonical models.
 */

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface OffTargetAlignmentInput {
  /** 20-nt guide RNA sequence (5' to 3', T or U) */
  guideSequence: string;
  /** 20-nt target protospacer or 23-nt target with PAM (5' to 3') */
  targetSequence: string;
  /** 2-nt or 3-nt PAM (e.g. 'NGG', 'GG', 'NAG'). Inferred if targetSequence is 23-nt. */
  pamSequence?: string;
  /** Chromosome identifier (optional) */
  chromosome?: string;
  /** 1-based genomic start coordinate (optional) */
  position?: number;
  /** Genomic strand ('+' | '-') (optional) */
  strand?: '+' | '-';
  /** Alignment CIGAR string (e.g. '20M', '19M1D') (optional) */
  cigar?: string;
  /** Optional metadata */
  metadata?: Record<string, unknown>;
}

export interface CfdMismatchDetail {
  /** 1-based position (1 = 5' PAM-distal, 20 = 3' PAM-proximal adjacent to PAM) */
  position: number;
  /** Guide RNA base (A, C, G, U) */
  guideBase: string;
  /** Target protospacer base */
  targetBase: string;
  /** Opposing target DNA complement base */
  dnaCompBase: string;
  /** Empirical mismatch cutting factor in [0.0, 1.0] */
  penalty: number;
}

export interface CfdAlignmentResult {
  /** CFD cutting frequency score in [0.0, 1.0]. Null if invalid or unsupported bulge. */
  score: number | null;
  /** CFD score expressed as percentage [0.0, 100.0] */
  percentage: number | null;
  /** Number of mismatches between guide and target */
  mismatches: number;
  /** 1-based positions of mismatches (1..20) */
  mismatchPositions: number[];
  /** Detailed breakdown of each mismatch */
  mismatchDetails: CfdMismatchDetail[];
  /** 2-nt PAM core evaluated (e.g. 'GG', 'AG') */
  pam: string;
  /** PAM cleavage efficiency multiplier */
  pamPenalty: number;
  /** Evaluation status */
  status: 'valid' | 'unsupported_bulge' | 'invalid_input' | 'missing_data';
  /** Human-readable error description if status != 'valid' */
  error?: string;
}

export interface MitAlignmentResult {
  /** Single-hit cutting weight W_i on normalized scale [0.0, 1.0]. 1.0 for perfect match. Null if invalid or unsupported bulge. */
  hitScore: number | null;
  /** Single-hit cutting weight on percentage scale [0.0, 100.0] (hitScore * 100.0). 100.0 for perfect match. */
  hitPercentage: number | null;
  /** Number of mismatches */
  mismatches: number;
  /** 1-based positions of mismatches (1..20) */
  mismatchPositions: number[];
  /** Position penalty factor: Product of (1 - e_p) */
  positionTerm: number;
  /** Spacing penalty factor: 1 / (((19 - d_mean)/19)*4 + 1) */
  distanceTerm: number;
  /** Mismatch count factor: 1 / m^2 */
  mismatchCountTerm: number;
  /** Evaluation status */
  status: 'valid' | 'unsupported_bulge' | 'invalid_input' | 'missing_data';
  /** Human-readable error description if status != 'valid' */
  error?: string;
}

export interface MitAggregateOptions {
  /**
   * Expected scale for numerical hit inputs:
   * - 'normalized': Hit weights in [0.0, 1.0] (default). Perfect match is 1.0.
   * - 'percentage': Hit weights in [0.0, 100.0]. Perfect match is 100.0.
   * - 'auto': Interprets numbers > 1.0 as percentage scale, <= 1.0 as normalized.
   */
  scale?: 'normalized' | 'percentage' | 'auto';
}

export interface MitAggregateResult {
  /** Aggregate MIT specificity score in [0.0, 100.0] */
  aggregateScore: number;
  /** Total hit inputs submitted */
  totalHits: number;
  /** Number of valid hits incorporated into sum */
  validHitsCount: number;
  /** Sum of cutting weights on normalized scale [0.0, ...] */
  sumHitWeights: number;
  /** Sum of cutting weights on percentage scale [0.0, ...] (100 * sumHitWeights) */
  sumHitWeightsPercentage: number;
  /** Scale interpreted for numerical inputs */
  scale: 'normalized' | 'percentage';
  /** Status */
  status: 'valid' | 'empty';
}

export interface OffTargetScoringResult {
  cfd: CfdAlignmentResult;
  mit: MitAlignmentResult;
  status: 'valid' | 'unsupported_bulge' | 'invalid_input' | 'error';
  error?: string;
}

// ============================================================================
// Published Model Constants
// ============================================================================

/**
 * Hsu et al. (2013) Nature Biotechnology 31, 827-832.
 * Position-dependent mismatch penalties (0-indexed 0..19, representing 5' to 3' positions 1..20).
 * Position 0 is PAM-distal (5'); Position 19 is PAM-proximal (3', adjacent to PAM).
 */
export const MIT_POSITION_PENALTIES: readonly number[] = [
  0.0,    // Pos 1 (5', PAM-distal)
  0.0,    // Pos 2
  0.014,  // Pos 3
  0.0,    // Pos 4
  0.0,    // Pos 5
  0.395,  // Pos 6
  0.317,  // Pos 7
  0.0,    // Pos 8
  0.389,  // Pos 9
  0.079,  // Pos 10
  0.445,  // Pos 11
  0.508,  // Pos 12
  0.613,  // Pos 13
  0.851,  // Pos 14
  0.732,  // Pos 15
  0.828,  // Pos 16
  0.615,  // Pos 17
  0.804,  // Pos 18
  0.685,  // Pos 19
  0.583,  // Pos 20 (3', adjacent to PAM)
] as const;

export const CFD_PAM_WEIGHTS: Readonly<Record<string, number>> = {
  "AA": 0.0,
  "AC": 0.0,
  "GT": 0.016129031999999998,
  "AG": 0.25925925899999996,
  "CC": 0.0,
  "CA": 0.0,
  "CG": 0.107142857,
  "TT": 0.0,
  "GG": 1.0,
  "GC": 0.022222222000000003,
  "AT": 0.0,
  "GA": 0.06944444400000001,
  "TG": 0.038961038999999996,
  "TA": 0.0,
  "TC": 0.0,
  "CT": 0.0
} as const;

export const CFD_MISMATCH_WEIGHTS: Readonly<Record<string, number>> = {
  "rU:dT,12": 0.8,
  "rU:dT,13": 0.692307692,
  "rU:dC,5": 0.64,
  "rG:dA,14": 0.26666666699999997,
  "rG:dG,19": 0.448275862,
  "rG:dG,18": 0.47619047600000003,
  "rG:dG,15": 0.272727273,
  "rG:dG,14": 0.428571429,
  "rG:dG,17": 0.235294118,
  "rG:dG,16": 0.0,
  "rC:dC,20": 0.058823529000000006,
  "rG:dT,20": 0.9375,
  "rG:dG,13": 0.42105263200000004,
  "rG:dG,12": 0.529411765,
  "rU:dC,6": 0.571428571,
  "rU:dG,14": 0.28571428600000004,
  "rU:dT,18": 0.666666667,
  "rA:dG,13": 0.21052631600000002,
  "rA:dG,12": 0.263157895,
  "rA:dG,11": 0.4,
  "rA:dG,10": 0.333333333,
  "rA:dA,19": 0.538461538,
  "rA:dA,18": 0.5,
  "rA:dG,15": 0.272727273,
  "rA:dG,14": 0.214285714,
  "rA:dA,15": 0.2,
  "rA:dA,14": 0.533333333,
  "rA:dA,17": 0.133333333,
  "rA:dA,16": 0.0,
  "rA:dA,11": 0.307692308,
  "rA:dA,10": 0.882352941,
  "rA:dA,13": 0.3,
  "rA:dA,12": 0.333333333,
  "rG:dA,13": 0.3,
  "rG:dA,12": 0.384615385,
  "rG:dA,11": 0.384615385,
  "rG:dA,10": 0.8125,
  "rG:dA,17": 0.25,
  "rG:dA,16": 0.0,
  "rG:dA,15": 0.14285714300000002,
  "rG:dA,6": 0.666666667,
  "rG:dG,20": 0.428571429,
  "rG:dA,19": 0.666666667,
  "rG:dA,18": 0.666666667,
  "rU:dC,4": 0.625,
  "rG:dT,12": 0.933333333,
  "rG:dT,13": 0.923076923,
  "rU:dG,11": 0.666666667,
  "rC:dA,3": 0.6875,
  "rC:dA,2": 0.9090909090000001,
  "rC:dA,1": 1.0,
  "rC:dA,7": 0.8125,
  "rC:dA,6": 0.9285714290000001,
  "rC:dA,5": 0.636363636,
  "rC:dA,4": 0.8,
  "rC:dA,9": 0.875,
  "rC:dA,8": 0.875,
  "rU:dT,6": 0.8666666670000001,
  "rA:dG,20": 0.22727272699999998,
  "rG:dT,18": 0.692307692,
  "rU:dG,10": 0.533333333,
  "rG:dT,19": 0.7142857140000001,
  "rG:dA,20": 0.7,
  "rC:dT,20": 0.5,
  "rU:dC,2": 0.84,
  "rG:dG,10": 0.4,
  "rC:dA,17": 0.46666666700000003,
  "rC:dA,16": 0.307692308,
  "rC:dA,15": 0.066666667,
  "rC:dA,14": 0.7333333329999999,
  "rC:dA,13": 0.7,
  "rC:dA,12": 0.538461538,
  "rC:dA,11": 0.307692308,
  "rC:dA,10": 0.9411764709999999,
  "rG:dG,11": 0.428571429,
  "rU:dC,20": 0.176470588,
  "rG:dG,3": 0.384615385,
  "rC:dA,19": 0.46153846200000004,
  "rC:dA,18": 0.642857143,
  "rU:dG,17": 0.705882353,
  "rU:dG,16": 0.666666667,
  "rU:dG,15": 0.272727273,
  "rG:dG,2": 0.692307692,
  "rU:dG,13": 0.7894736840000001,
  "rU:dG,12": 0.947368421,
  "rG:dA,9": 0.533333333,
  "rG:dA,8": 0.625,
  "rG:dA,7": 0.571428571,
  "rG:dG,5": 0.7857142859999999,
  "rG:dA,5": 0.3,
  "rG:dA,4": 0.363636364,
  "rG:dA,3": 0.5,
  "rG:dA,2": 0.636363636,
  "rG:dA,1": 1.0,
  "rG:dG,4": 0.529411765,
  "rG:dG,1": 0.7142857140000001,
  "rA:dC,9": 0.666666667,
  "rG:dG,7": 0.6875,
  "rG:dT,5": 0.8666666670000001,
  "rU:dT,20": 0.5625,
  "rC:dC,15": 0.05,
  "rC:dC,14": 0.0,
  "rC:dC,17": 0.058823529000000006,
  "rC:dC,16": 0.153846154,
  "rC:dC,11": 0.25,
  "rC:dC,10": 0.38888888899999996,
  "rC:dC,13": 0.13636363599999998,
  "rC:dC,12": 0.444444444,
  "rC:dA,20": 0.3,
  "rC:dC,19": 0.125,
  "rC:dC,18": 0.133333333,
  "rA:dA,1": 1.0,
  "rA:dA,3": 0.705882353,
  "rA:dA,2": 0.727272727,
  "rA:dA,5": 0.363636364,
  "rA:dA,4": 0.636363636,
  "rA:dA,7": 0.4375,
  "rA:dA,6": 0.7142857140000001,
  "rA:dA,9": 0.6,
  "rA:dA,8": 0.428571429,
  "rU:dG,20": 0.090909091,
  "rC:dC,9": 0.6190476189999999,
  "rC:dC,8": 0.642857143,
  "rU:dT,10": 0.857142857,
  "rU:dT,11": 0.75,
  "rU:dT,16": 0.9090909090000001,
  "rU:dT,17": 0.533333333,
  "rU:dT,14": 0.6190476189999999,
  "rU:dT,15": 0.578947368,
  "rC:dC,1": 0.913043478,
  "rU:dT,3": 0.7142857140000001,
  "rC:dC,3": 0.5,
  "rC:dC,2": 0.695652174,
  "rC:dC,5": 0.6,
  "rC:dC,4": 0.5,
  "rC:dC,7": 0.470588235,
  "rC:dC,6": 0.5,
  "rU:dT,4": 0.47619047600000003,
  "rU:dT,8": 0.8,
  "rU:dT,9": 0.9285714290000001,
  "rA:dC,19": 0.375,
  "rA:dC,18": 0.4,
  "rA:dC,17": 0.176470588,
  "rA:dC,16": 0.192307692,
  "rA:dC,15": 0.65,
  "rA:dC,14": 0.46666666700000003,
  "rA:dC,13": 0.6521739129999999,
  "rA:dC,12": 0.7222222220000001,
  "rA:dC,11": 0.65,
  "rA:dC,10": 0.5555555560000001,
  "rU:dC,7": 0.588235294,
  "rC:dT,8": 0.65,
  "rC:dT,9": 0.857142857,
  "rC:dT,6": 0.9285714290000001,
  "rC:dT,7": 0.75,
  "rC:dT,4": 0.842105263,
  "rC:dT,5": 0.571428571,
  "rC:dT,2": 0.727272727,
  "rC:dT,3": 0.8666666670000001,
  "rC:dT,1": 1.0,
  "rA:dC,8": 0.7333333329999999,
  "rU:dT,1": 1.0,
  "rU:dC,3": 0.5,
  "rU:dC,1": 0.956521739,
  "rU:dT,2": 0.846153846,
  "rU:dG,19": 0.275862069,
  "rG:dT,14": 0.75,
  "rG:dT,15": 0.9411764709999999,
  "rG:dT,16": 1.0,
  "rG:dT,17": 0.933333333,
  "rG:dT,10": 0.933333333,
  "rG:dT,11": 1.0,
  "rA:dG,9": 0.571428571,
  "rA:dG,8": 0.428571429,
  "rA:dG,7": 0.4375,
  "rA:dG,6": 0.454545455,
  "rA:dG,5": 0.5,
  "rA:dG,4": 0.352941176,
  "rA:dG,3": 0.428571429,
  "rA:dG,2": 0.7857142859999999,
  "rA:dG,1": 0.857142857,
  "rU:dT,5": 0.5,
  "rG:dT,2": 0.846153846,
  "rA:dC,3": 0.611111111,
  "rA:dC,20": 0.764705882,
  "rG:dT,1": 0.9,
  "rG:dT,6": 1.0,
  "rG:dT,7": 1.0,
  "rG:dT,4": 0.9,
  "rC:dT,19": 0.428571429,
  "rG:dG,9": 0.538461538,
  "rG:dG,8": 0.615384615,
  "rG:dT,8": 1.0,
  "rG:dT,9": 0.642857143,
  "rU:dG,18": 0.428571429,
  "rU:dT,7": 0.875,
  "rG:dG,6": 0.681818182,
  "rA:dA,20": 0.6,
  "rU:dC,9": 0.6190476189999999,
  "rA:dG,17": 0.176470588,
  "rU:dC,8": 0.7333333329999999,
  "rA:dG,16": 0.0,
  "rA:dG,19": 0.20689655199999998,
  "rG:dT,3": 0.75,
  "rU:dG,3": 0.428571429,
  "rU:dG,2": 0.857142857,
  "rU:dG,1": 0.857142857,
  "rA:dG,18": 0.19047619,
  "rU:dG,7": 0.6875,
  "rU:dG,6": 0.9090909090000001,
  "rU:dG,5": 1.0,
  "rU:dG,4": 0.647058824,
  "rU:dG,9": 0.923076923,
  "rU:dG,8": 1.0,
  "rU:dC,19": 0.25,
  "rU:dC,18": 0.333333333,
  "rU:dC,13": 0.260869565,
  "rU:dC,12": 0.5,
  "rU:dC,11": 0.4,
  "rU:dC,10": 0.5,
  "rU:dC,17": 0.117647059,
  "rU:dC,16": 0.346153846,
  "rU:dC,15": 0.05,
  "rU:dC,14": 0.0,
  "rC:dT,10": 0.8666666670000001,
  "rC:dT,11": 0.75,
  "rC:dT,12": 0.7142857140000001,
  "rC:dT,13": 0.384615385,
  "rC:dT,14": 0.35,
  "rC:dT,15": 0.222222222,
  "rC:dT,16": 1.0,
  "rC:dT,17": 0.46666666700000003,
  "rC:dT,18": 0.538461538,
  "rA:dC,2": 0.8,
  "rA:dC,1": 1.0,
  "rA:dC,7": 0.705882353,
  "rA:dC,6": 0.7142857140000001,
  "rA:dC,5": 0.72,
  "rA:dC,4": 0.625,
  "rU:dT,19": 0.28571428600000004
} as const;

// ============================================================================
// Alignment Parsing & Validation
// ============================================================================

interface NormalizedAlignment {
  guideRNA: string; // 20-nt uppercase RNA (A, C, G, U)
  targetSpacer: string; // 20-nt uppercase RNA (A, C, G, U)
  pam2: string; // 2-nt uppercase PAM core (e.g. 'GG')
  rawPam: string;
}

type ValidationResult =
  | { ok: true; data: NormalizedAlignment }
  | { ok: false; status: 'unsupported_bulge' | 'invalid_input'; error: string };

/**
 * Get the DNA complement of a single nucleotide base.
 */
export function dnaComplement(base: string): string {
  switch (base.toUpperCase()) {
    case 'A': return 'T';
    case 'C': return 'G';
    case 'G': return 'C';
    case 'T':
    case 'U': return 'A';
    default: return 'N';
  }
}

/**
 * Computes the reverse complement of a DNA or RNA sequence.
 * Preserves orientation: input 5'->3' returns 5'->3' reverse complement.
 * Handles A <-> T (or U) and C <-> G.
 */
export function reverseComplement(sequence: string): string {
  if (!sequence) return '';
  const comp: Record<string, string> = {
    A: 'T', C: 'G', G: 'C', T: 'A', U: 'A',
    a: 't', c: 'g', g: 'c', t: 'a', u: 'a',
    N: 'N', n: 'n',
  };
  return sequence
    .split('')
    .reverse()
    .map((b) => comp[b] || 'N')
    .join('');
}

/**
 * Validates alignment input and checks for unsupported bulges, invalid lengths, and invalid bases.
 */
export function validateAndNormalizeAlignment(input: OffTargetAlignmentInput): ValidationResult {
  if (!input || typeof input.guideSequence !== 'string' || typeof input.targetSequence !== 'string') {
    return {
      ok: false,
      status: 'invalid_input',
      error: 'Guide sequence and target sequence must be non-empty strings.',
    };
  }

  const rawGuide = input.guideSequence.trim().toUpperCase();
  const rawTarget = input.targetSequence.trim().toUpperCase();

  // 1. Check for bulges / gaps in sequences or CIGAR
  if (
    rawGuide.includes('-') ||
    rawGuide.includes('.') ||
    rawTarget.includes('-') ||
    rawTarget.includes('.') ||
    (input.cigar && /[ID]/.test(input.cigar))
  ) {
    return {
      ok: false,
      status: 'unsupported_bulge',
      error:
        'RNA/DNA bulges or indel alignments are not supported by canonical CFD and MIT scoring models (Doench 2016, Hsu 2013).',
    };
  }

  // 2. Validate guide length
  if (rawGuide.length !== 20) {
    return {
      ok: false,
      status: 'invalid_input',
      error: `Guide sequence must be exactly 20 nucleotides long; received ${rawGuide.length} nt.`,
    };
  }

  // 3. Validate target length and extract PAM
  let targetSpacer: string;
  let rawPam: string = (input.pamSequence || '').trim().toUpperCase();

  if (rawTarget.length === 20) {
    targetSpacer = rawTarget;
    if (!rawPam) {
      // Default to canonical NGG if no PAM provided
      rawPam = 'NGG';
    }
  } else if (rawTarget.length === 23) {
    targetSpacer = rawTarget.slice(0, 20);
    const targetPam = rawTarget.slice(20, 23);
    if (rawPam && rawPam.slice(-2) !== targetPam.slice(-2)) {
      return {
        ok: false,
        status: 'invalid_input',
        error: `Mismatch between explicit pamSequence (${rawPam}) and target PAM suffix (${targetPam}).`,
      };
    }
    rawPam = targetPam;
  } else {
    return {
      ok: false,
      status: 'invalid_input',
      error: `Target sequence must be either 20 nt (spacer only) or 23 nt (spacer + 3-nt PAM); received ${rawTarget.length} nt.`,
    };
  }

  // 4. Validate nucleotide characters (A, C, G, T, U)
  const validBaseRegex = /^[ACGTU]+$/;
  if (!validBaseRegex.test(rawGuide)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: `Guide sequence contains invalid nucleotide characters: ${rawGuide}`,
    };
  }
  if (!validBaseRegex.test(targetSpacer)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: `Target spacer contains invalid nucleotide characters: ${targetSpacer}`,
    };
  }

  // 5. Extract 2-nt core PAM for CFD (last 2 bases of PAM)
  const pam2 = rawPam.length >= 2 ? rawPam.slice(-2) : 'GG';
  if (!/^[ACGTU]{2}$/.test(pam2)) {
    return {
      ok: false,
      status: 'invalid_input',
      error: `PAM core must contain 2 valid bases; received '${pam2}'.`,
    };
  }

  const guideRNA = rawGuide.replace(/T/g, 'U');
  const targetRNA = targetSpacer.replace(/T/g, 'U');

  return {
    ok: true,
    data: {
      guideRNA,
      targetSpacer: targetRNA,
      pam2,
      rawPam,
    },
  };
}

// ============================================================================
// Core Scoring Algorithms
// ============================================================================

/**
 * Calculates the Cutting Frequency Determination (CFD) score for a single guide-target alignment.
 *
 * Implements the verified Doench et al. (2016) formulation:
 * CFD = (Product of mismatch penalties) * (PAM penalty)
 *
 * @param input OffTargetAlignmentInput containing guide, target, and PAM.
 * @returns CfdAlignmentResult
 */
export function calculateCfdScore(input: OffTargetAlignmentInput): CfdAlignmentResult {
  const validation = validateAndNormalizeAlignment(input);
  if (!validation.ok) {
    return {
      score: null,
      percentage: null,
      mismatches: 0,
      mismatchPositions: [],
      mismatchDetails: [],
      pam: '',
      pamPenalty: 0.0,
      status: validation.status,
      error: validation.error,
    };
  }

  const { guideRNA, targetSpacer, pam2 } = validation.data;

  let product = 1.0;
  const mismatchPositions: number[] = [];
  const mismatchDetails: CfdMismatchDetail[] = [];

  for (let i = 0; i < 20; i++) {
    const gBase = guideRNA[i];
    const tBase = targetSpacer[i];

    if (gBase === tBase) {
      // Watson-Crick canonical match
      continue;
    }

    const pos = i + 1; // 1-based index (1 = 5', 20 = 3')
    mismatchPositions.push(pos);

    // Opposing DNA base on target strand is the complement of the target base
    const dnaComp = dnaComplement(tBase);
    const key = `r${gBase}:d${dnaComp},${pos}`;
    const penalty = CFD_MISMATCH_WEIGHTS[key] ?? 0.0;

    product *= penalty;
    mismatchDetails.push({
      position: pos,
      guideBase: gBase,
      targetBase: tBase,
      dnaCompBase: dnaComp,
      penalty,
    });
  }

  // PAM weight lookup (2-nt core)
  const pamPenalty = CFD_PAM_WEIGHTS[pam2] ?? 0.0;
  const rawScore = product * pamPenalty;
  const score = Math.max(0.0, Math.min(1.0, rawScore));
  const percentage = score * 100.0;

  return {
    score,
    percentage,
    mismatches: mismatchPositions.length,
    mismatchPositions,
    mismatchDetails,
    pam: pam2,
    pamPenalty,
    status: 'valid',
  };
}

/**
 * Calculates the MIT off-target cutting weight (W_i) for a single guide-target alignment.
 *
 * Implements the verified Hsu et al. (2013) formulation:
 * W_i = [Product_{p in M} (1 - e_p)] * [1 / (((19 - d_mean)/19) * 4 + 1)] * [1 / (m^2)]
 *
 * @param input OffTargetAlignmentInput
 * @returns MitAlignmentResult
 */
export function calculateMitHitScore(input: OffTargetAlignmentInput): MitAlignmentResult {
  const validation = validateAndNormalizeAlignment(input);
  if (!validation.ok) {
    return {
      hitScore: null,
      hitPercentage: null,
      mismatches: 0,
      mismatchPositions: [],
      positionTerm: 0.0,
      distanceTerm: 0.0,
      mismatchCountTerm: 0.0,
      status: validation.status,
      error: validation.error,
    };
  }

  const { guideRNA, targetSpacer } = validation.data;
  const mismatchPositions: number[] = [];

  for (let i = 0; i < 20; i++) {
    if (guideRNA[i] !== targetSpacer[i]) {
      mismatchPositions.push(i + 1); // 1-based index (1..20)
    }
  }

  const m = mismatchPositions.length;

  // Exact match: cutting weight is 1.0 (normalized) and 100.0 (percentage)
  if (m === 0) {
    return {
      hitScore: 1.0,
      hitPercentage: 100.0,
      mismatches: 0,
      mismatchPositions: [],
      positionTerm: 1.0,
      distanceTerm: 1.0,
      mismatchCountTerm: 1.0,
      status: 'valid',
    };
  }

  // Term 1: Product of position-specific terms (1 - e_p)
  let positionTerm = 1.0;
  for (const pos of mismatchPositions) {
    const penalty = MIT_POSITION_PENALTIES[pos - 1] ?? 0.0;
    positionTerm *= 1.0 - penalty;
  }

  // Term 2: Distance / spacing term
  let distanceTerm = 1.0;
  if (m > 1) {
    // Mean distance between consecutive mismatch positions
    // For sorted positions p_1 < p_2 < ... < p_m:
    // d_mean = sum_{k=1}^{m-1} (p_{k+1} - p_k) / (m - 1) = (p_m - p_1) / (m - 1)
    const dMean = (mismatchPositions[m - 1] - mismatchPositions[0]) / (m - 1);
    distanceTerm = 1.0 / (((19.0 - dMean) / 19.0) * 4.0 + 1.0);
  }

  // Term 3: Mismatch count factor 1 / m^2
  const mismatchCountTerm = 1.0 / (m * m);

  const rawHit = positionTerm * distanceTerm * mismatchCountTerm;
  const hitScore = Math.max(0.0, Math.min(1.0, rawHit));
  const hitPercentage = hitScore * 100.0;

  return {
    hitScore,
    hitPercentage,
    mismatches: m,
    mismatchPositions,
    positionTerm,
    distanceTerm,
    mismatchCountTerm,
    status: 'valid',
  };
}

/**
 * Calculates the aggregate MIT Guide Specificity Score across a collection of off-target hits.
 *
 * Implements the authoritative Hsu et al. (2013) / CRISPOR formulation:
 *
 * In normalized scale (w_i in [0, 1]):
 *   S_guide = 100 / (1 + Sum_{j in offtargets} w_j)
 *
 * In percentage scale (S_i in [0, 100], where S_i = 100 * w_i):
 *   S_guide = 10000 / (100 + Sum_{j in offtargets} S_j) = 100 / (1 + Sum_{j in offtargets} (S_j / 100))
 *
 * When no off-targets are detected, returns 100.0.
 *
 * @param hits Array of inputs, MitAlignmentResults, or raw cutting weights.
 * @param options Optional configuration for input scale ('normalized' | 'percentage' | 'auto').
 * @returns MitAggregateResult
 */
export function calculateAggregateMitScore(
  hits: (OffTargetAlignmentInput | MitAlignmentResult | number)[],
  options: MitAggregateOptions = {}
): MitAggregateResult {
  const chosenScale = options.scale ?? 'auto';

  if (!hits || hits.length === 0) {
    return {
      aggregateScore: 100.0,
      totalHits: 0,
      validHitsCount: 0,
      sumHitWeights: 0.0,
      sumHitWeightsPercentage: 0.0,
      scale: chosenScale === 'percentage' ? 'percentage' : 'normalized',
      status: 'empty',
    };
  }

  // Determine effective scale for numerical inputs if 'auto'
  let effectiveScale: 'normalized' | 'percentage' = chosenScale === 'percentage' ? 'percentage' : 'normalized';
  if (chosenScale === 'auto') {
    const hasPercentageNumbers = hits.some(
      (h) => typeof h === 'number' && !isNaN(h) && h > 1.0
    );
    if (hasPercentageNumbers) {
      effectiveScale = 'percentage';
    }
  }

  let sumHitWeightsNorm = 0.0;
  let validHitsCount = 0;

  for (const hit of hits) {
    let normWeight: number | null = null;

    if (typeof hit === 'number') {
      if (!isNaN(hit) && hit >= 0.0) {
        normWeight = effectiveScale === 'percentage' ? hit / 100.0 : hit;
      }
    } else if ('hitScore' in hit) {
      if (hit.status === 'valid' && hit.hitScore !== null) {
        normWeight = hit.hitScore;
      }
    } else if ('guideSequence' in hit && 'targetSequence' in hit) {
      const result = calculateMitHitScore(hit);
      if (result.status === 'valid' && result.hitScore !== null) {
        normWeight = result.hitScore;
      }
    }

    if (normWeight !== null) {
      sumHitWeightsNorm += normWeight;
      validHitsCount++;
    }
  }

  const aggregateScore = 100.0 / (1.0 + sumHitWeightsNorm);

  return {
    aggregateScore: Math.max(0.0, Math.min(100.0, aggregateScore)),
    totalHits: hits.length,
    validHitsCount,
    sumHitWeights: sumHitWeightsNorm,
    sumHitWeightsPercentage: sumHitWeightsNorm * 100.0,
    scale: effectiveScale,
    status: 'valid',
  };
}

/**
 * Evaluates both CFD and MIT off-target metrics for a given guide-target alignment.
 *
 * @param input OffTargetAlignmentInput
 * @returns OffTargetScoringResult
 */
export function scoreOffTargetAlignment(input: OffTargetAlignmentInput): OffTargetScoringResult {
  const cfd = calculateCfdScore(input);
  const mit = calculateMitHitScore(input);

  if (cfd.status === 'unsupported_bulge' || mit.status === 'unsupported_bulge') {
    return {
      cfd,
      mit,
      status: 'unsupported_bulge',
      error: cfd.error || mit.error,
    };
  }

  if (cfd.status !== 'valid' || mit.status !== 'valid') {
    return {
      cfd,
      mit,
      status: 'invalid_input',
      error: cfd.error || mit.error,
    };
  }

  return {
    cfd,
    mit,
    status: 'valid',
  };
}
