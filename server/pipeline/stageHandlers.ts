import * as db from "../db";
import {
  sanitizeDnaSequence,
  findSpCas9PamSites,
  extractAndRankGrnaCandidates,
  ProcessedGrnaCandidate,
} from "./dnaProcessor";
import {
  predictRandomForestScores,
  MlPredictionBatchResult,
  predictDeepSpCas9Scores,
  DeepSpCas9BatchResult,
  predictTreeShapAttributions,
  TreeShapBatchResult,
} from "./mlPredictor";
import { RICE_REFERENCE_GENES, RiceReferenceGeneRecord } from "./riceReferenceData";
import {
  validateCandidatesAgainstGenome,
  markCandidatesWithUnverifiedCoordinates,
  GenomicValidationReport,
} from "./genomicValidator";
import { emitPipelineEvent, serializeStageForEvent } from "./pipelineEvents";
import { assessProjectOffTargets, type Stage6AssessmentResult } from "./offtargetEngine";

/**
 * TargetX Backend Pipeline Stage Handler — Real Genomic & ML Processing
 *
 * Implements deterministic scientific pipeline:
 * 1. AI Understanding & Sequence Validation (Supports raw DNA, FASTA, reference gene symbols & NLP queries)
 * 2. Gene ID & Locus Resolution (Verified assembly coordinates, GFF3 exon boundaries, strand & accessions)
 * 3. Dual-Strand SpCas9 (NGG) PAM Detection (No artificial inflation)
 * 4. gRNA Candidate Generation & Contiguous Genomic Alignment Validation (Exon-junction rejection & deduplication)
 * 5. Multi-Model ML Efficiency (50% LightGBM, 35% GBR, 15% RF Azimuth in-silico surrogates) + DeepSpCas9 v2 (HEK293T in-silico surrogate)
 * 6. Off-Target Safety Profiling (Clearly documents whole-genome indexing requirements)
 * 7. Explainability & Sequence Attribution
 * 8. Ranking & Final Report Generation
 */

export type InitializedPipelineStageRecord = {
  id: number;
  projectId: number;
  stageName: (typeof PIPELINE_STAGE_NAMES)[number] | string;
  status: "pending" | "running" | "complete" | "partial" | "error";
  stageOrder: number;
  inputSummary: string | null;
  outputSummary: string | null;
  outputData: Record<string, unknown> | null;
  startedAt: Date | null;
  completedAt: Date | null;
  error: string | null;
};

export interface ExecutePipelineOptions {
  projectId: number;
  inputText: string;
  inputMode: "nlp" | "gene" | "sequence";
  targetGene?: string;
  organism?: string;
  genome?: string;
  pamType?: string;
  initialStages?: InitializedPipelineStageRecord[];
  skipInitialRunningStatusUpdate?: boolean;
}

export interface GeneRecord {
  symbol: string;
  name: string;
  locus: string;
  chr: string;
  genomicStart: number;
  genomicEnd: number;
  strand: "+" | "-";
  assembly: string;
  geneId: string;
  rapId?: string;
  ncbiGeneId?: string;
  refSeqMrna?: string;
  genbankId?: string | null;
  uniprotId?: string;
  species: string;
  pathway: string;
  biologicalObjective: string;
  seq: string;
  riceRef?: RiceReferenceGeneRecord;
}

export const SAMPLE_GENES: Record<string, GeneRecord> = {
  OsbZIP23: {
    symbol: RICE_REFERENCE_GENES.OsbZIP23.symbol,
    name: RICE_REFERENCE_GENES.OsbZIP23.name,
    geneId: RICE_REFERENCE_GENES.OsbZIP23.msuLocusId,
    rapId: RICE_REFERENCE_GENES.OsbZIP23.rapDbId,
    ncbiGeneId: RICE_REFERENCE_GENES.OsbZIP23.ncbiGeneId,
    refSeqMrna: RICE_REFERENCE_GENES.OsbZIP23.refSeqMrna,
    genbankId: RICE_REFERENCE_GENES.OsbZIP23.genbankId,
    uniprotId: RICE_REFERENCE_GENES.OsbZIP23.uniprotId,
    species: RICE_REFERENCE_GENES.OsbZIP23.species,
    assembly: RICE_REFERENCE_GENES.OsbZIP23.assembly,
    chr: RICE_REFERENCE_GENES.OsbZIP23.chromosome,
    genomicStart: RICE_REFERENCE_GENES.OsbZIP23.genomicStart,
    genomicEnd: RICE_REFERENCE_GENES.OsbZIP23.genomicEnd,
    strand: RICE_REFERENCE_GENES.OsbZIP23.strand,
    locus: RICE_REFERENCE_GENES.OsbZIP23.locus,
    pathway: RICE_REFERENCE_GENES.OsbZIP23.pathway,
    biologicalObjective: RICE_REFERENCE_GENES.OsbZIP23.biologicalObjective,
    seq: RICE_REFERENCE_GENES.OsbZIP23.cdsSeq,
    riceRef: RICE_REFERENCE_GENES.OsbZIP23,
  },
  OsDREB1A: {
    symbol: RICE_REFERENCE_GENES.OsDREB1A.symbol,
    name: RICE_REFERENCE_GENES.OsDREB1A.name,
    geneId: RICE_REFERENCE_GENES.OsDREB1A.msuLocusId,
    rapId: RICE_REFERENCE_GENES.OsDREB1A.rapDbId,
    ncbiGeneId: RICE_REFERENCE_GENES.OsDREB1A.ncbiGeneId,
    refSeqMrna: RICE_REFERENCE_GENES.OsDREB1A.refSeqMrna,
    genbankId: RICE_REFERENCE_GENES.OsDREB1A.genbankId,
    uniprotId: RICE_REFERENCE_GENES.OsDREB1A.uniprotId,
    species: RICE_REFERENCE_GENES.OsDREB1A.species,
    assembly: RICE_REFERENCE_GENES.OsDREB1A.assembly,
    chr: RICE_REFERENCE_GENES.OsDREB1A.chromosome,
    genomicStart: RICE_REFERENCE_GENES.OsDREB1A.genomicStart,
    genomicEnd: RICE_REFERENCE_GENES.OsDREB1A.genomicEnd,
    strand: RICE_REFERENCE_GENES.OsDREB1A.strand,
    locus: RICE_REFERENCE_GENES.OsDREB1A.locus,
    pathway: RICE_REFERENCE_GENES.OsDREB1A.pathway,
    biologicalObjective: RICE_REFERENCE_GENES.OsDREB1A.biologicalObjective,
    seq: RICE_REFERENCE_GENES.OsDREB1A.cdsSeq,
    riceRef: RICE_REFERENCE_GENES.OsDREB1A,
  },
  OsDREB1C: {
    symbol: RICE_REFERENCE_GENES.OsDREB1C.symbol,
    name: RICE_REFERENCE_GENES.OsDREB1C.name,
    geneId: RICE_REFERENCE_GENES.OsDREB1C.msuLocusId,
    rapId: RICE_REFERENCE_GENES.OsDREB1C.rapDbId,
    ncbiGeneId: RICE_REFERENCE_GENES.OsDREB1C.ncbiGeneId,
    refSeqMrna: RICE_REFERENCE_GENES.OsDREB1C.refSeqMrna,
    genbankId: RICE_REFERENCE_GENES.OsDREB1C.genbankId,
    uniprotId: RICE_REFERENCE_GENES.OsDREB1C.uniprotId,
    species: RICE_REFERENCE_GENES.OsDREB1C.species,
    assembly: RICE_REFERENCE_GENES.OsDREB1C.assembly,
    chr: RICE_REFERENCE_GENES.OsDREB1C.chromosome,
    genomicStart: RICE_REFERENCE_GENES.OsDREB1C.genomicStart,
    genomicEnd: RICE_REFERENCE_GENES.OsDREB1C.genomicEnd,
    strand: RICE_REFERENCE_GENES.OsDREB1C.strand,
    locus: RICE_REFERENCE_GENES.OsDREB1C.locus,
    pathway: RICE_REFERENCE_GENES.OsDREB1C.pathway,
    biologicalObjective: RICE_REFERENCE_GENES.OsDREB1C.biologicalObjective,
    seq: RICE_REFERENCE_GENES.OsDREB1C.cdsSeq,
    riceRef: RICE_REFERENCE_GENES.OsDREB1C,
  },
  TP53: {
    symbol: "TP53",
    name: "Tumor protein p53",
    geneId: "ENSG00000141510",
    rapId: "NCBI_7157",
    genbankId: "NM_000546.6",
    species: "Homo sapiens",
    assembly: "GRCh38",
    chr: "chr17",
    genomicStart: 7668402,
    genomicEnd: 7687550,
    strand: "-",
    locus: "chr17:7,668,402-7,687,550 (-)",
    pathway: "p53 signaling pathway / DNA damage checkpoint",
    biologicalObjective: "Tumor suppression and cell cycle arrest",
    seq: "ATGGAGGAGCCGCAGTCAGATCCTAGCGTCGAGCCCCCTCTGAGTCAGGAAACATTTTCAGACCTATGGAAACTACTTCCTGAAAACAACGTTCTGTCCCCCTTGCCGTCCCAAGCAATGGATGATTTGATGCTGTCCCCGGACGATATTGAACAATGGTTCACTGAAGACCCAGGTCCAGATGAAGCTCCCAGAATGCCAGAGGCTGCTCCCCGCGTGGCCCCTGCACCAGCAGCTCCTACACCGGCGGCCCC",
  },
  EGFR: {
    symbol: "EGFR",
    name: "Epidermal growth factor receptor",
    geneId: "ENSG00000146648",
    rapId: "NCBI_1956",
    genbankId: "NM_005228.5",
    species: "Homo sapiens",
    assembly: "GRCh38",
    chr: "chr7",
    genomicStart: 55086724,
    genomicEnd: 55275031,
    strand: "+",
    locus: "chr7:55,086,724-55,275,031 (+)",
    pathway: "ErbB signaling pathway / RTK-Ras signaling",
    biologicalObjective: "Oncogenic driver kinase regulation",
    seq: "ATGCGACCCTCCGGGACGGCCGGGGCAGCGCTCCTGGCGCTGCTGGCTGCGCTCTGCCCGGCGAGTCGGGCTCTGGAGGAAAAGAAAGTTTGCCAAGGCACGAGTAACAAGCTCACGCAGTTGGGCACTTTTGAAGATCATTTTCTCAGCCTCCAGAGGATGTTCAATAACTGTGAGGTGGTCCTTGGGAATTTGGAAATTACCTATGTGCAGAGGAATTATGATCTTTCCTTCTTAAAGACCATCCAGGAGGTG",
  },
  BRCA1: {
    symbol: "BRCA1",
    name: "BRCA1 DNA repair associated",
    geneId: "ENSG00000012048",
    rapId: "NCBI_672",
    genbankId: "NM_007294.4",
    species: "Homo sapiens",
    assembly: "GRCh38",
    chr: "chr17",
    genomicStart: 43044295,
    genomicEnd: 43125483,
    strand: "-",
    locus: "chr17:43,044,295-43,125,483 (-)",
    pathway: "Homologous recombination DNA double-strand break repair",
    biologicalObjective: "DNA repair integrity and tumor predisposition analysis",
    seq: "ATGGATTTATCTGCTCTTCGCGTTGAAGAAGTACAAAATGTCATTAATGCTATGCAGAAAATCTTAGAGTGTCCCATCTGTCTGGAGTTGATCAAGGAACCTGTCTCCACAAAGTGTGACCACATATTTTGCAAATTTTGTATGCTGAAACTTCTCAACCAGAAGAAAGGGCCTTCACAGTGTCCTTTATGTAAGAATGAGATAACCAAAAGGAGCCTACAAGAAAGTACGAGATTTAGTCAACTTGTTGAAGAGCTAT",
  },
};

export const PIPELINE_STAGE_NAMES = [
  "ai_understanding",
  "gene_id",
  "pam_detection",
  "grna_generation",
  "efficiency",
  "offtarget",
  "explainability",
  "ranking",
] as const;

export async function initializeProjectPipelineStages(projectId: number) {
  const existing = await db.getPipelineStages(projectId);
  if (existing && existing.length > 0) {
    return existing.map((s) => ({
      ...s,
      outputData: s.outputData as Record<string, unknown> | null,
    }));
  }

  await db.createPipelineStagesBatch(
    PIPELINE_STAGE_NAMES.map((stageName, i) => ({
      projectId,
      stageName,
      stageOrder: i,
    }))
  );

  const created = await db.getPipelineStages(projectId);
  return created.map((s) => ({
    ...s,
    outputData: s.outputData as Record<string, unknown> | null,
  }));
}

export async function runBackendPipeline(options: ExecutePipelineOptions) {
  const { projectId, inputText, inputMode } = options;
  console.log(`[Pipeline Engine] Starting 8-stage analysis for Project #${projectId} (Mode: ${inputMode})`);

  let stages: Array<{
    id: number;
    projectId: number;
    stageName: string;
    status: "pending" | "running" | "complete" | "partial" | "error";
    stageOrder: number;
    inputSummary: string | null;
    outputSummary: string | null;
    outputData: Record<string, unknown> | null;
    startedAt: Date | null;
    completedAt: Date | null;
    error: string | null;
  }> = [];

  const stageNames = PIPELINE_STAGE_NAMES;

  // Helper to mark stage progress (resilient to database unavailability)
  const updateStage = async (
    index: number,
    status: "running" | "complete" | "partial" | "error",
    outputSummary?: string,
    outputData?: Record<string, unknown>,
    errorDetail?: string
  ) => {
    const stage = stages[index];
    if (stage) {
      const now = new Date();
      const effectiveError = errorDetail ?? (status === "error" ? outputSummary : undefined);
      stage.status = status;
      stage.outputSummary = outputSummary || null;
      if (outputData !== undefined) {
        stage.outputData = outputData;
      }
      stage.error = effectiveError ?? null;
      if (status === "running") {
        stage.startedAt = now;
        stage.completedAt = null;
      } else {
        if (!stage.startedAt) stage.startedAt = now;
        stage.completedAt = now;
      }

      // Push real-time SSE update immediately (Stage 8 completion waits for DB persistence below)
      if (index < 7 || status === "running" || status === "error") {
        emitPipelineEvent({
          type: "stage_update",
          projectId,
          stage: serializeStageForEvent(stage),
          emittedAt: now.toISOString(),
        });
      }

      try {
        await db.updatePipelineStage(stage.id, {
          status,
          outputSummary,
          outputData,
          startedAt: status === "running" ? now : undefined,
          completedAt: status === "running" ? null : now,
          error: effectiveError,
        });
      } catch {
        // Silently continue in-memory if DB update fails
      }
    }
  };

  try {
    // ── STAGE INITIALIZATION ──
    if (options.initialStages && options.initialStages.length === stageNames.length) {
      stages = options.initialStages.map((s) => ({ ...s }));
    } else {
      try {
        stages = await initializeProjectPipelineStages(projectId);
      } catch (dbErr) {
        console.warn(`[Pipeline Engine] DB stages initialization skipped (DB offline): ${(dbErr as Error).message}`);
        stages = stageNames.map((name, i) => ({
          id: i + 1,
          projectId,
          stageName: name,
          status: "pending" as const,
          stageOrder: i,
          inputSummary: null,
          outputSummary: null,
          outputData: null,
          startedAt: new Date(),
          completedAt: null,
          error: null,
        }));
      }
    }

    if (!options.skipInitialRunningStatusUpdate) {
      try {
        await db.updateProjectStatus(projectId, "running");
      } catch {}
    }

    // ── STAGE 1: AI Understanding & Input Sanitization ──
    await updateStage(0, "running", "Validating DNA input / parsing biological target objective...");

    let targetSequence = "";
    let targetSymbol = "Custom Sequence";
    let targetLocus = "seq:1-N";
    let targetChr = "seq";
    let geneData: GeneRecord | null = null;
    let detectedOrganism = options.organism || "Homo sapiens";
    let detectedGenome = options.genome || "GRCh38";
    let detectedObjective = "Gene knockout / modification";

    if (inputMode === "sequence") {
      const sanitized = sanitizeDnaSequence(inputText);
      if (!sanitized.valid) {
        const errorMsg = sanitized.error || "Invalid DNA sequence supplied.";
        await updateStage(0, "error", errorMsg);
        try {
          await db.updateProjectStatus(projectId, "error");
        } catch {}
        console.error(`[Pipeline Engine] Validation failed: ${errorMsg}`);
        return {
          success: false,
          projectId,
          error: errorMsg,
          stages,
          candidates: [],
        };
      }
      targetSequence = sanitized.sequence;
      targetSymbol = sanitized.header ? sanitized.header.split(" ")[0].substring(0, 32) : "Custom DNA";
      targetLocus = `seq:1-${targetSequence.length}`;
      targetChr = "seq";

      const aiSummary = `Sequence verified: ${targetSymbol} (${targetSequence.length} bp). Format: Canonical DNA (A,C,G,T). PAM: SpCas9 NGG.`;
      await updateStage(0, "complete", aiSummary, {
        mode: "sequence",
        length: targetSequence.length,
        header: sanitized.header || null,
        pamType: "NGG",
      });
    } else {
      // "gene" or "nlp" mode — Verified Entity & Pathway Resolution
      const textLower = inputText.toLowerCase();
      const textUpper = inputText.toUpperCase();

      // 1. Detect Organism & Reference Genome from NLP query
      if (
        textLower.includes("rice") ||
        textLower.includes("oryza") ||
        textLower.includes("sativa") ||
        textLower.includes("japonica")
      ) {
        detectedOrganism = "Oryza sativa";
        detectedGenome = "IRGSP-1.0";
      } else if (textLower.includes("human") || textLower.includes("homo sapiens")) {
        detectedOrganism = "Homo sapiens";
        detectedGenome = "GRCh38";
      }

      // 2. Detect explicit gene / accession or biological pathway objective
      let detectedGeneKey = "OsbZIP23";

      if (
        textUpper.includes("OSDREB1C") ||
        textUpper.includes("DREB1C") ||
        textUpper.includes("LOC_OS06G03670") ||
        textUpper.includes("OS06G0127100")
      ) {
        detectedGeneKey = "OsDREB1C";
        detectedObjective = "CBF/DREB1 transcriptional regulation in abiotic stress";
        detectedOrganism = "Oryza sativa";
        detectedGenome = "IRGSP-1.0";
      } else if (
        textUpper.includes("OSDREB1A") ||
        textUpper.includes("DREB1A") ||
        textUpper.includes("CBF3") ||
        textUpper.includes("LOC_OS09G35030") ||
        textUpper.includes("OS09G0522200") ||
        textUpper.includes("AF300970")
      ) {
        detectedGeneKey = "OsDREB1A";
        detectedObjective = "DRE/CRT abiotic stress response regulation";
        detectedOrganism = "Oryza sativa";
        detectedGenome = "IRGSP-1.0";
      } else if (
        textUpper.includes("OSBZIP23") ||
        textUpper.includes("BZIP23") ||
        textUpper.includes("LOC_OS02G52780") ||
        textUpper.includes("OS02G0766700") ||
        textUpper.includes("OSABF2") ||
        textUpper.includes("OSAREB1")
      ) {
        detectedGeneKey = "OsbZIP23";
        detectedObjective = "Improve drought resistance by targeting ABA signaling pathways";
        detectedOrganism = "Oryza sativa";
        detectedGenome = "IRGSP-1.0";
      } else if (textUpper.includes("TP53") || textUpper.includes("P53")) {
        detectedGeneKey = "TP53";
        detectedObjective = "Tumor suppression and DNA damage response regulation";
        detectedOrganism = "Homo sapiens";
        detectedGenome = "GRCh38";
      } else if (textUpper.includes("EGFR")) {
        detectedGeneKey = "EGFR";
        detectedObjective = "Receptor tyrosine kinase signaling regulation";
        detectedOrganism = "Homo sapiens";
        detectedGenome = "GRCh38";
      } else if (textUpper.includes("BRCA1") || textUpper.includes("BRCA")) {
        detectedGeneKey = "BRCA1";
        detectedObjective = "Homologous recombination DNA repair regulation";
        detectedOrganism = "Homo sapiens";
        detectedGenome = "GRCh38";
      } else if (
        textLower.includes("aba") ||
        textLower.includes("abscisic") ||
        textLower.includes("drought") ||
        textLower.includes("dehydration") ||
        textLower.includes("osmotic") ||
        textLower.includes("water stress")
      ) {
        // Core ABA-dependent drought signaling target in Oryza sativa: OsbZIP23 (LOC_Os02g52780 / Os02g0766700)
        detectedGeneKey = "OsbZIP23";
        detectedObjective = "Improve drought resistance by targeting ABA signaling pathways";
        detectedOrganism = "Oryza sativa";
        detectedGenome = "IRGSP-1.0";
      } else if (detectedOrganism === "Oryza sativa") {
        detectedGeneKey = "OsbZIP23";
        detectedObjective = "Rice abiotic stress tolerance";
      }

      geneData = SAMPLE_GENES[detectedGeneKey] || SAMPLE_GENES.OsbZIP23;
      targetSequence = geneData.seq;
      targetSymbol = geneData.symbol;
      targetLocus = geneData.locus;
      targetChr = geneData.chr;

      const exonLabel = geneData.riceRef ? `${geneData.riceRef.exons.length} verified exon(s)` : "unverified exon boundaries (partial CDS snippet)";
      const aiSummary = `NLP Target parsed: Identified organism "${detectedOrganism}" (Genome: ${detectedGenome}), Objective: "${detectedObjective}". Selected target ${geneData.symbol} (ID: ${geneData.geneId}, RAP-DB: ${geneData.rapId || "N/A"}, RefSeq: ${geneData.refSeqMrna || geneData.genbankId || "N/A"}), CDS length ${targetSequence.length} bp across ${exonLabel}. Dual-strand SpCas9 PAM: NGG.`;
      await updateStage(0, "complete", aiSummary, {
        mode: inputMode,
        organism: detectedOrganism,
        genome: detectedGenome,
        biologicalObjective: detectedObjective,
        pathway: geneData.pathway,
        gene: geneData.symbol,
        geneDetails: {
          symbol: geneData.symbol,
          synonyms: geneData.riceRef?.synonyms || [],
          name: geneData.name,
          msuLocusId: geneData.geneId,
          rapDbId: geneData.rapId,
          ncbiGeneId: geneData.ncbiGeneId,
          refSeqMrna: geneData.refSeqMrna,
          genbankId: geneData.genbankId,
          uniprotId: geneData.uniprotId,
          locus: geneData.locus,
          chr: geneData.chr,
          strand: geneData.strand,
          genomicStart: geneData.genomicStart,
          genomicEnd: geneData.genomicEnd,
          exonCount: geneData.riceRef?.exons.length ?? null,
          genomicCoordinatesVerified: Boolean(geneData.riceRef),
        },
        relatedPathwayTargets:
          detectedOrganism === "Oryza sativa"
            ? [
                {
                  symbol: "OsDREB1A",
                  msuLocusId: RICE_REFERENCE_GENES.OsDREB1A.msuLocusId,
                  rapDbId: RICE_REFERENCE_GENES.OsDREB1A.rapDbId,
                  locus: RICE_REFERENCE_GENES.OsDREB1A.locus,
                  note: "ABA-independent DRE/CRT cold/drought regulon (AF300970.1)",
                },
                {
                  symbol: "OsDREB1C",
                  msuLocusId: RICE_REFERENCE_GENES.OsDREB1C.msuLocusId,
                  rapDbId: RICE_REFERENCE_GENES.OsDREB1C.rapDbId,
                  locus: RICE_REFERENCE_GENES.OsDREB1C.locus,
                  note: "CBF1/DREB1C stress & photosynthetic regulon",
                },
              ]
            : [],
        pam: "NGG",
        length: targetSequence.length,
      });
    }

    // ── STAGE 2: Gene ID & Locus Retrieval (GFF3 / Exon Structure) ──
    await updateStage(1, "running", "Resolving locus identifiers, species assembly, and exon annotations...");

    if (geneData) {
      try {
        await db.updateProjectMetadata(projectId, {
          targetGene: geneData.rapId
            ? `${geneData.symbol} (${geneData.geneId} / ${geneData.rapId})`
            : `${geneData.symbol} (${geneData.geneId})`,
          organism: geneData.species,
          genome: geneData.assembly,
          targetSequence,
          description: `${geneData.name} — ${geneData.locus} (${geneData.assembly})`,
        });
      } catch {}
    }

    const hasVerifiedExons = Boolean(geneData?.riceRef);
    const exonCount = geneData?.riceRef?.exons.length ?? null;
    const geneSummary = geneData
      ? hasVerifiedExons
        ? `Locus resolved: ${targetSymbol} (MSU: ${geneData.geneId}, RAP-DB: ${geneData.rapId || "N/A"}, NCBI Gene: ${geneData.ncbiGeneId || "N/A"}, ${targetLocus}, ${geneData.assembly}). Annotated with ${exonCount} exon(s); spliced CDS ${targetSequence.length} bp (${geneData.riceRef?.proteinLength ?? "N/A"} aa).`
        : `Target resolved: ${targetSymbol} (${geneData.geneId}, ${targetLocus}, ${geneData.assembly}), ${targetSequence.length} bp sequence. Genomic exon boundaries and reference chromosome flanking DNA unavailable; base-level genomic coordinates will be marked unverified.`
      : `Locus resolved: ${targetSymbol} (${targetLocus}), Sequence Length: ${targetSequence.length} bp`;

    await updateStage(1, "complete", geneSummary, {
      symbol: targetSymbol,
      name: geneData?.name || targetSymbol,
      msuLocusId: geneData?.geneId || targetSymbol,
      rapDbId: geneData?.rapId || null,
      ncbiGeneId: geneData?.ncbiGeneId || null,
      refSeqMrna: geneData?.refSeqMrna || null,
      genbankId: geneData?.genbankId || null,
      uniprotId: geneData?.uniprotId || null,
      organism: geneData?.species || detectedOrganism,
      assembly: geneData?.assembly || detectedGenome,
      locus: targetLocus,
      chromosome: hasVerifiedExons ? targetChr : null,
      genomicStart: hasVerifiedExons ? geneData!.genomicStart : null,
      genomicEnd: hasVerifiedExons ? geneData!.genomicEnd : null,
      strand: hasVerifiedExons ? geneData!.strand : null,
      exons: geneData?.riceRef?.exons || null,
      exonCount,
      genomicCoordinatesVerified: hasVerifiedExons,
      coordinateStatus: hasVerifiedExons ? "verified" : "unverified",
      references: geneData?.riceRef?.references || null,
      pathway: geneData?.pathway || "General targeting",
      sequenceLength: targetSequence.length,
      coordinateSystem: hasVerifiedExons
        ? `${geneData!.assembly} 1-based genomic (GFF3/Ensembl Plants) & CDS-relative`
        : "1-based sequence-relative (genomic exon coordinates unverified)",
    });

    // ── STAGE 3: Dual-Strand SpCas9 PAM Detection ──
    await updateStage(2, "running", "Scanning sense (+) and antisense (-) strands for SpCas9 (5'-NGG-3') PAM sites...");

    const pamMatches = findSpCas9PamSites(targetSequence);
    const forwardCount = pamMatches.filter((p) => p.strand === "+").length;
    const reverseCount = pamMatches.filter((p) => p.strand === "-").length;

    const pamSummary = `Initial CDS scan detected ${pamMatches.length} SpCas9 (NGG) PAM sites (${forwardCount} sense (+), ${reverseCount} antisense (-)). Proceeding to genomic coordinate & exon-junction alignment validation.`;
    await updateStage(2, "complete", pamSummary, {
      totalPamCount: pamMatches.length,
      forwardCount,
      reverseCount,
      totalCdsPamCount: pamMatches.length,
      cdsForwardCount: forwardCount,
      cdsReverseCount: reverseCount,
    });

    // ── STAGE 4: gRNA Candidate Generation & Genomic Coordinate Validation ──
    await updateStage(3, "running", "Extracting 20-nt spacers, 30-mer context, and verifying genomic exon boundaries...");

    let candidates: ProcessedGrnaCandidate[] = extractAndRankGrnaCandidates(targetSequence);
    let genomicValidation: GenomicValidationReport | null = null;

    if (geneData?.riceRef) {
      genomicValidation = validateCandidatesAgainstGenome(candidates, geneData.riceRef);
      candidates = genomicValidation.validatedCandidates;
    } else {
      const reason = geneData
        ? `Exon annotations and chromosomal reference DNA unavailable for ${geneData.symbol} (${geneData.assembly}); linear CDS-to-genomic arithmetic disabled to prevent fabricated coordinates.`
        : "Custom DNA sequence input lacks genomic locus/exon annotation; positions are sequence-relative only.";
      candidates = markCandidatesWithUnverifiedCoordinates(candidates, reason);
    }

    const genPlusCount = candidates.filter((c) => c.strand === "+").length;
    const genMinusCount = candidates.filter((c) => c.strand === "-").length;

    const grnaSummary = genomicValidation
      ? `Genomic validation complete on ${targetChr} (${geneData?.assembly}): ${genomicValidation.totalInitialCandidates} CDS PAM candidates scanned -> ${genomicValidation.rejectedJunctionCount} rejected crossing exon-intron junctions, ${genomicValidation.rejectedAlignmentCount} alignment mismatches, ${genomicValidation.rejectedInvalidOrDuplicateCount} invalid/duplicates -> ${candidates.length} contiguous genomic gRNAs verified (${genPlusCount} chr (+), ${genMinusCount} chr (-)).`
      : `Generated ${candidates.length} sequence-relative gRNA candidates (${genPlusCount} (+), ${genMinusCount} (-)). Genomic exon coordinates marked UNVERIFIED (exon/chromosomal reference unavailable; no coordinates fabricated).`;

    await updateStage(3, "complete", grnaSummary, {
      initialCdsCandidates: genomicValidation?.totalInitialCandidates ?? candidates.length,
      rejectedExonJunctionCount: genomicValidation?.rejectedJunctionCount ?? 0,
      rejectedAlignmentCount: genomicValidation?.rejectedAlignmentCount ?? 0,
      rejectedInvalidOrDuplicateCount: genomicValidation?.rejectedInvalidOrDuplicateCount ?? 0,
      rejectedCandidates: genomicValidation?.rejectedCandidates ?? [],
      validatedGenomicCandidateCount: genomicValidation ? candidates.length : 0,
      candidateCount: candidates.length,
      cdsReconstructedMatchesReference: genomicValidation?.cdsReconstructedMatchesReference ?? null,
      genomicCoordinatesVerified: Boolean(genomicValidation),
      coordinateStatus: genomicValidation ? "verified" : "unverified",
      genomicForwardGuides: genomicValidation ? genPlusCount : 0,
      genomicReverseGuides: genomicValidation ? genMinusCount : 0,
      sequenceRelativeForwardGuides: genPlusCount,
      sequenceRelativeReverseGuides: genMinusCount,
    });

    // ── STAGE 5: On-Target Efficiency (In-Silico Surrogate ML Ensemble + DeepSpCas9 v2) ──
    await updateStage(
      4,
      "running",
      `Running Python Azimuth ensemble (LightGBM/GBR/RF) & DeepSpCas9 v2 inference on ${candidates.filter((c) => c.hasFullContext && c.sequence30).length} eligible 30-mer candidate(s)...`
    );

    // Execute Multi-Model ML inference (Random Forest, Gradient Boosting, LightGBM) on verified genomic 30-mers
    const candidatesWithContext = candidates.filter((c) => c.hasFullContext && c.sequence30);
    let mlResults: MlPredictionBatchResult = {
      success: false,
      status: "error",
      model: "random_forest_efficiency_v1.joblib",
      scores: new Map(),
      xgboostScores: new Map(),
      lightgbmScores: new Map(),
      ensembleScores: new Map(),
      details: [],
      predictions: [],
      inferenceTimeMs: 0,
    };

    let deepSpCas9Results: DeepSpCas9BatchResult = {
      success: false,
      status: "error",
      model: "deepspcas9_cnn_v2.pt",
      scores: new Map(),
      details: [],
      predictions: [],
      summary: { total: 0, scored: 0, failed: 0 },
      inferenceTimeMs: 0,
    };

    if (candidatesWithContext.length > 0) {
      const candidateInputs = candidatesWithContext.map((c) => ({
        id: c.guideName,
        sequence30: c.sequence30!,
      }));

      // Run Tree Ensemble first, then DeepSpCas9 sequentially so RF (~48 MB artifact)
      // and PyTorch memory are never resident simultaneously on 512 MB instances.
      emitPipelineEvent({
        type: "substage_update",
        projectId,
        stageOrder: 4,
        operationId: "s4_rf",
        status: "running",
        resultText: `Scoring ${candidateInputs.length} eligible 30-mers...`,
        emittedAt: new Date().toISOString(),
      });

      try {
        const res = await predictRandomForestScores(candidateInputs, { timeoutMs: 60000 });
        mlResults = res;
        const ok = res.status === "success" || res.status === "partial";
        const failed = res.failedModels || {};
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_rf",
          status: failed.randomForest ? "warning" : ok ? "completed" : "failed",
          resultText: failed.randomForest
            ? `Warning: ${failed.randomForest}`
            : `Completed in ${res.inferenceTimeMs}ms`,
          emittedAt: new Date().toISOString(),
        });
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_gbr",
          status: failed.xgboost ? "warning" : ok ? "completed" : "failed",
          resultText: failed.xgboost
            ? `Warning: ${failed.xgboost}`
            : `Completed in ${res.inferenceTimeMs}ms`,
          emittedAt: new Date().toISOString(),
        });
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_lgb",
          status: failed.lightgbm ? "warning" : ok ? "completed" : "failed",
          resultText: failed.lightgbm
            ? `Warning: ${failed.lightgbm}`
            : `Completed in ${res.inferenceTimeMs}ms`,
          emittedAt: new Date().toISOString(),
        });
      } catch (mlErr) {
        console.warn("[Pipeline Stage 5] ML predictor execution exception:", mlErr);
        mlResults.error = (mlErr as Error).message;
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_rf",
          status: "failed",
          resultText: mlResults.error,
          emittedAt: new Date().toISOString(),
        });
      }

      emitPipelineEvent({
        type: "substage_update",
        projectId,
        stageOrder: 4,
        operationId: "s4_deep",
        status: "running",
        resultText: `Evaluating ${candidateInputs.length} 30-mers via DeepSpCas9 v2...`,
        emittedAt: new Date().toISOString(),
      });

      try {
        const res = await predictDeepSpCas9Scores(candidateInputs, { timeoutMs: 60000 });
        deepSpCas9Results = res;
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_deep",
          status:
            res.status === "success"
              ? "completed"
              : res.status === "partial"
                ? "warning"
                : "warning",
          resultText:
            res.status === "success"
              ? `Completed in ${res.inferenceTimeMs}ms (${res.summary?.scored ?? 0}/${candidateInputs.length})`
              : `Warning: ${res.error || res.status}`,
          emittedAt: new Date().toISOString(),
        });
      } catch (deepErr) {
        console.warn("[Pipeline Stage 5] DeepSpCas9 research predictor execution exception:", deepErr);
        deepSpCas9Results.error = (deepErr as Error).message;
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 4,
          operationId: "s4_deep",
          status: "warning",
          resultText: deepSpCas9Results.error,
          emittedAt: new Date().toISOString(),
        });
      }
    }

    // Attach genuine ML prediction results without fallback to heuristics
    for (const cand of candidates) {
      if (cand.hasFullContext && cand.sequence30) {
        if (mlResults.status === "success" || mlResults.status === "partial") {
          cand.randomForestScore = mlResults.scores.get(cand.guideName) ?? null;
          cand.xgboostScore = mlResults.xgboostScores.get(cand.guideName) ?? null;
          cand.lightgbmScore = mlResults.lightgbmScores.get(cand.guideName) ?? null;
          cand.ensembleScore = mlResults.ensembleScores.get(cand.guideName) ?? null;
          const anyTreeScore =
            cand.randomForestScore !== null ||
            cand.xgboostScore !== null ||
            cand.lightgbmScore !== null ||
            cand.ensembleScore !== null;
          if (!anyTreeScore) {
            cand.mlStatus = "inference_failed";
          } else if (mlResults.status === "partial") {
            cand.mlStatus = "partial";
          } else {
            cand.mlStatus = "ok";
          }
        } else {
          cand.randomForestScore = null;
          cand.xgboostScore = null;
          cand.lightgbmScore = null;
          cand.ensembleScore = null;
          cand.mlStatus = "inference_failed";
        }

        // Auxiliary research track: DeepSpCas9 v2 HEK293T-trained in-silico score (0-100 scale)
        if (deepSpCas9Results.status === "success" || deepSpCas9Results.status === "partial") {
          cand.deepSpCas9Score = deepSpCas9Results.scores.get(cand.guideName) ?? null;
        } else {
          cand.deepSpCas9Score = null;
        }
      } else {
        cand.randomForestScore = null;
        cand.xgboostScore = null;
        cand.lightgbmScore = null;
        cand.ensembleScore = null;
        cand.deepSpCas9Score = null;
        cand.mlStatus = "incomplete_context";
      }
    }

    // Save candidate records in a single batch with all 30 biological features, verified/unverified coordinates & genuine model predictions
    const candidatePayloads = candidates.map((cand) => ({
      projectId,
      guideName: cand.guideName,
      guideSequence: cand.guideSequence,
      pamSequence: cand.pamSequence,
      chromosome: genomicValidation ? targetChr : null,
      startPosition: (cand.genomicStart as number | null) ?? cand.startPosition,
      endPosition: (cand.genomicEnd as number | null) ?? cand.endPosition,
      strand: cand.strand,
      gcContent: cand.gcContent,
      scores: {
        xgboostScore: cand.xgboostScore ?? null,
        lightgbmScore: cand.lightgbmScore ?? null,
        randomForestScore: cand.randomForestScore ?? null,
        ensembleScore: cand.ensembleScore ?? null,
        deepSpCas9Score: cand.deepSpCas9Score ?? null,
      },
      finalRank: cand.finalRank,
      confidence: cand.confidence,
      totalOfftargetSites: 0,
      offTargetRisk: "unassessed" as const,
      seedMismatchCount: 0,
      features: {
        position1A: cand.position1A,
        position1G: cand.position1G,
        position1T: cand.position1T,
        position1C: cand.position1C,
        position2A: cand.position2A,
        position2G: cand.position2G,
        position2T: cand.position2T,
        position2C: cand.position2C,
        gcContentSkew: cand.gcContentSkew,
        firstNucleotideA: cand.firstNucleotideA,
        firstNucleotideT: cand.firstNucleotideT,
        firstNucleotideG: cand.firstNucleotideG,
        firstNucleotideC: cand.firstNucleotideC,
        dinucleotideAA: cand.dinucleotideAA,
        dinucleotideTT: cand.dinucleotideTT,
        dinucleotideGG: cand.dinucleotideGG,
        dinucleotideCC: cand.dinucleotideCC,
        dinucleotideAT: cand.dinucleotideAT,
        dinucleotideGC: cand.dinucleotideGC,
        trimerGC: cand.trimerGC,
        trimerAA: cand.trimerAA,
        trimerGG: cand.trimerGG,
        trimerTT: cand.trimerTT,
        selfComplementarity: cand.selfComplementarity,
        tm: cand.tm,
        homopolymerRunMax: cand.homopolymerRunMax,
        pamDistance: cand.pamStart,
        hasPolyT: cand.hasPolyT ? 1 : 0,
        position20G: cand.position20G,
        heuristicScore: cand.heuristicScore,
      },
    }));

    let insertedIds: number[] = [];
    try {
      insertedIds = await db.createGrnaCandidatesBatch(candidatePayloads);
    } catch {
      // In-memory fallback if DB write fails
    }

    const savedCandidates = candidates.map((cand, idx) => ({
      ...cand,
      dbId: insertedIds[idx] ?? idx + 1,
    }));

    const avgHeuristic =
      candidates.length > 0
        ? (candidates.reduce((sum, c) => sum + c.heuristicScore, 0) / candidates.length).toFixed(1)
        : "N/A";
    const scoredRfCandidates = candidates.filter((c) => c.randomForestScore !== null);
    const scoredXgbCandidates = candidates.filter((c) => c.xgboostScore !== null);
    const scoredLgbCandidates = candidates.filter((c) => c.lightgbmScore !== null);
    const scoredMlCandidates = candidates.filter((c) => c.ensembleScore !== null);
    const meanOrNa = (arr: Array<number | null | undefined>, digits: number) => {
      const nums = arr.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      return nums.length > 0 ? (nums.reduce((s, v) => s + v, 0) / nums.length).toFixed(digits) : "N/A";
    };
    const avgRfScore = meanOrNa(scoredRfCandidates.map((c) => c.randomForestScore), 3);
    const avgXgbScore = meanOrNa(scoredXgbCandidates.map((c) => c.xgboostScore), 3);
    const avgLgbScore = meanOrNa(scoredLgbCandidates.map((c) => c.lightgbmScore), 3);
    const avgEnsembleScore = meanOrNa(scoredMlCandidates.map((c) => c.ensembleScore), 3);

    const scoredDeepSpCas9 = candidates.filter((c) => c.deepSpCas9Score !== null);
    const avgDeepSpCas9 = meanOrNa(scoredDeepSpCas9.map((c) => c.deepSpCas9Score), 1);

    // Aggregate genuine model/inference error reporting for Stage 5
    const failedModelsMap: Record<string, string> = { ...(mlResults.failedModels || {}) };
    if (candidatesWithContext.length > 0 && deepSpCas9Results.status !== "success") {
      failedModelsMap.deepSpCas9 =
        deepSpCas9Results.error || `DeepSpCas9 runner status: ${deepSpCas9Results.status}`;
    }

    const missingRfCount = candidatesWithContext.filter((c) => c.randomForestScore === null).length;
    const missingXgbCount = candidatesWithContext.filter((c) => c.xgboostScore === null).length;
    const missingLgbCount = candidatesWithContext.filter((c) => c.lightgbmScore === null).length;
    const missingEnsCount = candidatesWithContext.filter((c) => c.ensembleScore === null).length;
    const missingDeepCount = candidatesWithContext.filter((c) => c.deepSpCas9Score === null).length;
    const hasMissingScoresOnValid30mers =
      missingRfCount > 0 || missingXgbCount > 0 || missingLgbCount > 0 || missingEnsCount > 0 || missingDeepCount > 0;

    const totalEligible = candidatesWithContext.length;
    const totalAnyModelScored = candidatesWithContext.filter(
      (c) => c.ensembleScore !== null || c.deepSpCas9Score !== null
    ).length;

    const errorReasons: string[] = [];
    if (mlResults.error) errorReasons.push(`TreeEnsemble: ${mlResults.error}`);
    if (deepSpCas9Results.error) errorReasons.push(`DeepSpCas9: ${deepSpCas9Results.error}`);
    for (const [mKey, mErr] of Object.entries(failedModelsMap)) {
      if (!errorReasons.some((r) => r.includes(mErr))) {
        errorReasons.push(`${mKey}: ${mErr}`);
      }
    }
    if (hasMissingScoresOnValid30mers && errorReasons.length === 0) {
      errorReasons.push(
        `Missing predictions on eligible 30-mer candidates (RF missing: ${missingRfCount}, GBR missing: ${missingXgbCount}, LGB missing: ${missingLgbCount}, DeepSpCas9 missing: ${missingDeepCount}).`
      );
    }
    const mlErrorSummary = errorReasons.join(" | ") || undefined;

    let stage5Status: "complete" | "partial" | "error" = "complete";
    if (totalEligible > 0) {
      if (totalAnyModelScored === 0) {
        stage5Status = "error";
      } else if (
        mlResults.status !== "success" ||
        deepSpCas9Results.status !== "success" ||
        hasMissingScoresOnValid30mers ||
        Object.keys(failedModelsMap).length > 0
      ) {
        stage5Status = "partial";
      }
    }

    const effSummary =
      stage5Status === "error"
        ? `On-Target ML Efficiency Scoring FAILED across all ${totalEligible} eligible 30-mer guides (${mlErrorSummary || "subprocess failure"}). Scores persisted as NULL without heuristic fallback.`
        : stage5Status === "partial"
          ? `On-Target ML Scoring PARTIAL (failed models: ${Object.keys(failedModelsMap).join(", ") || "incomplete subset"}; ${mlErrorSummary || "partial model output"}). Surviving predictions preserved — Azimuth Ensemble Mean: ${avgEnsembleScore} (${scoredMlCandidates.length}/${candidates.length}), DeepSpCas9 v2 Mean: ${avgDeepSpCas9}/100 (${scoredDeepSpCas9.length}/${candidates.length}).`
          : `On-Target In-Silico Efficiency Scoring complete: Sequence Quality Heuristic (Mean: ${avgHeuristic}/100), Azimuth In-Silico Surrogate Ensemble (RF: ${avgRfScore}, GBR: ${avgXgbScore}, LGB: ${avgLgbScore}, Weighted Ensemble [50% LGB + 35% GBR + 15% RF]: ${avgEnsembleScore}; Scored: ${scoredMlCandidates.length}/${candidates.length} guides). Auxiliary Benchmark: DeepSpCas9 v2 HEK293T-trained In-Silico Surrogate (Mean: ${avgDeepSpCas9}/100, Scored: ${scoredDeepSpCas9.length}/${candidates.length}). DISCLAIMER: Models are trained on human/mammalian datasets (Doench et al., 2016; Kim et al., 2019); values are computational surrogates, not experimentally validated editing percentages.`;

    await updateStage(
      4,
      stage5Status,
      effSummary,
      {
        candidateCount: candidates.length,
        eligible30merCount: totalEligible,
        averageHeuristicScore: avgHeuristic,
        averageMlScore: avgEnsembleScore !== "N/A" ? avgEnsembleScore : avgRfScore,
        averageRfScore: avgRfScore,
        averageXgbScore: avgXgbScore,
        averageLgbScore: avgLgbScore,
        averageEnsembleScore: avgEnsembleScore,
        averageDeepSpCas9Score: avgDeepSpCas9,
        mlStageStatus: stage5Status,
        failedModels: failedModelsMap,
        errorDetails: mlErrorSummary ?? null,
        azimuthInSilicoSurrogateEnsemble: {
          scoreType: "In-silico Azimuth Rule Set 2 surrogate score (Doench et al., 2016)",
          trainingDomain: "Mammalian (human/mouse) cell screening datasets",
          riceEmpiricalValidation: false,
          averageRandomForestScore: avgRfScore,
          averageGbrScore: avgXgbScore,
          averageLightgbmScore: avgLgbScore,
          averageWeightedEnsembleScore: avgEnsembleScore,
          scoredCount: scoredMlCandidates.length,
          incompleteContextCount: candidates.length - totalEligible,
          missingValid30merCount: missingEnsCount,
          ensembleFormula: "0.50 * LightGBM + 0.35 * GBR + 0.15 * RandomForest",
          models: {
            randomForest: mlResults.models?.randomForest ?? null,
            gradientBoostingRegressor: mlResults.models?.xgboost ?? null,
            lightgbm: mlResults.models?.lightgbm ?? null,
          },
          failedModels: mlResults.failedModels || {},
          status: mlResults.status,
          error: mlResults.error ?? null,
        },
        deepSpCas9ResearchTrack: {
          model: "deepspcas9_cnn_v2.pt",
          scoreType: "In-silico DeepSpCas9 v2 HEK293T surrogate score (0-100 scale, Kim et al., 2019)",
          trainingDomain: "Human HEK293T lentiviral library",
          riceEmpiricalValidation: false,
          status: deepSpCas9Results.status,
          error: deepSpCas9Results.error ?? null,
          averageHek293tSurrogateScore: avgDeepSpCas9,
          scoredCount: scoredDeepSpCas9.length,
          missingValid30merCount: missingDeepCount,
        },
        scientificDisclosure:
          "Azimuth ensemble outputs are in-silico surrogate scores and DeepSpCas9 v2 outputs are HEK293T-trained in-silico surrogate scores. Neither represents experimentally established editing percentages in the target organism.",
      },
      mlErrorSummary
    );

    if (stage5Status === "error") {
      try {
        await db.updateProjectStatus(projectId, "error");
      } catch {}
      emitPipelineEvent({
        type: "project_status",
        projectId,
        status: "error",
        error: mlErrorSummary || "ML efficiency scoring failed across all models.",
        emittedAt: new Date().toISOString(),
      });
      console.error(`[Pipeline Engine] Stage 5 failed for project #${projectId}: ${mlErrorSummary}`);
      return {
        success: false,
        projectId,
        error: mlErrorSummary || "ML efficiency scoring failed across all models.",
        stages,
        candidates: savedCandidates,
      };
    }

    // ── STAGE 6: Off-Target Analysis (Idea B Remote Worker -> Idea A Streaming Genome Scanner) ──
    await updateStage(
      5,
      "running",
      `Checking whole-genome off-target worker / reference availability for ${detectedGenome} (${savedCandidates.length} candidate(s))...`
    );

    emitPipelineEvent({
      type: "substage_update",
      projectId,
      stageOrder: 5,
      operationId: "s5_index",
      status: "running",
      resultText: `Checking off-target engine & ${detectedGenome} index...`,
      emittedAt: new Date().toISOString(),
    });

    const stage6Result: Stage6AssessmentResult = await assessProjectOffTargets({
      candidates: savedCandidates.map((c) => ({
        id: c.guideName,
        dbId: c.dbId,
        guideSequence: c.guideSequence,
        pamSequence: c.pamSequence,
        chromosome: genomicValidation ? targetChr : null,
        startPosition: (c.genomicStart as number | null) ?? c.startPosition,
        endPosition: (c.genomicEnd as number | null) ?? c.endPosition,
        strand: (c.genomicStrand as "+" | "-" | null) ?? c.strand,
        genomicCoordinatesVerified: Boolean(c.genomicCoordinatesVerified),
      })),
      genome: detectedGenome,
      organism: detectedOrganism,
      maxMismatches: 3,
      pamRule: "NGG",
      onProgress: (msg) => {
        emitPipelineEvent({
          type: "substage_update",
          projectId,
          stageOrder: 5,
          operationId: "s5_index",
          status: "running",
          resultText: msg,
          emittedAt: new Date().toISOString(),
        });
      },
    });

    const offTargetSummaryMap = new Map(
      stage6Result.summaries.map((s) => [s.candidateId, s])
    );

    for (const cand of savedCandidates as Array<(typeof savedCandidates)[number] & {
      totalOfftargetSites?: number;
      offTargetRisk?: "low" | "medium" | "high" | "unassessed";
      seedMismatchCount?: number;
      maxCfdScore?: number | null;
      aggregateMitScore?: number | null;
    }>) {
      const s = offTargetSummaryMap.get(cand.guideName);
      if (s) {
        cand.totalOfftargetSites = s.totalOfftargetSites;
        cand.offTargetRisk = s.offTargetRisk;
        cand.seedMismatchCount = s.seedMismatchCount;
        cand.maxCfdScore = s.maxCfdScore;
        cand.aggregateMitScore = s.aggregateMitScore;
      } else {
        cand.totalOfftargetSites = 0;
        cand.offTargetRisk = "unassessed";
        cand.seedMismatchCount = 0;
      }
    }

    const isStage6Assessed =
      stage6Result.assessmentState === "ASSESSED_WITH_HITS" ||
      stage6Result.assessmentState === "ASSESSED_ZERO_HITS";

    if (isStage6Assessed) {
      const dbSites: Array<{
        candidateId: number;
        projectId: number;
        chromosome: string;
        position: number;
        strand?: string;
        mismatchCount: number;
        mismatchPositions?: number[];
        pamSequence?: string;
        cleavageProbability?: number;
        severity?: "safe" | "caution" | "risk" | "critical";
        genomicContext?: string;
        isInCodingRegion?: boolean;
      }> = [];

      const dbCandidateUpdates: Array<{
        candidateId: number;
        totalOfftargetSites: number;
        offTargetRisk: "low" | "medium" | "high" | "unassessed";
        seedMismatchCount: number;
      }> = [];

      for (const s of stage6Result.summaries) {
        if (typeof s.dbId === "number") {
          dbCandidateUpdates.push({
            candidateId: s.dbId,
            totalOfftargetSites: s.totalOfftargetSites,
            offTargetRisk: s.offTargetRisk,
            seedMismatchCount: s.seedMismatchCount,
          });
          // Store top 50 highest-risk hits per guide in offTargetSites table
          for (const h of s.hits.slice(0, 50)) {
            dbSites.push({
              candidateId: s.dbId,
              projectId,
              chromosome: h.chromosome,
              position: h.position,
              strand: h.strand,
              mismatchCount: h.mismatchCount,
              mismatchPositions: h.mismatchPositions,
              pamSequence: h.pam3,
              cleavageProbability: h.cfdScore,
              severity: h.severity,
              genomicContext:
                h.nearbyGene ||
                `${h.matchedSequence23} (MIT=${h.mitHitScore.toFixed(3)})`,
              isInCodingRegion: Boolean(h.isInCodingRegion),
            });
          }
        }
      }

      try {
        if (dbSites.length > 0) {
          await db.createOffTargetSitesBatch(dbSites);
        }
        if (dbCandidateUpdates.length > 0) {
          await db.updateCandidateOffTargetSummariesBatch(projectId, dbCandidateUpdates);
        }
      } catch (offPersistErr) {
        console.warn("[Pipeline Stage 6] Off-target DB persistence error:", offPersistErr);
      }

      emitPipelineEvent({
        type: "substage_update",
        projectId,
        stageOrder: 5,
        operationId: "s5_index",
        status: "completed",
        resultText: `${stage6Result.assessmentState}: ${stage6Result.totalOffTargetSitesFound} sites across ${stage6Result.candidatesEvaluated} guides`,
        emittedAt: new Date().toISOString(),
      });

      await updateStage(5, "complete", stage6Result.reason, {
        status: "assessed",
        assessment: stage6Result.assessmentState,
        assessmentState: stage6Result.assessmentState,
        engine: stage6Result.engine,
        referenceRequired: stage6Result.assemblyId,
        referenceSource: stage6Result.referenceSource,
        referenceChecksum: stage6Result.referenceChecksum,
        maxMismatches: stage6Result.maxMismatches,
        pamRule: stage6Result.pamRule,
        bulgesSupported: stage6Result.bulgesSupported,
        candidatesEvaluated: stage6Result.candidatesEvaluated,
        candidatesSkipped: stage6Result.candidatesSkipped,
        onTargetRecoveredCount: stage6Result.onTargetRecoveredCount,
        totalOffTargetSitesFound: stage6Result.totalOffTargetSitesFound,
        durationMs: stage6Result.durationMs,
        scientificDisclosure:
          "CFD (Doench 2016) and MIT (Hsu 2013) scores are computational off-target cleavage propensity models, not experimentally measured editing frequencies.",
      });
    } else if (stage6Result.assessmentState === "FAILED") {
      emitPipelineEvent({
        type: "substage_update",
        projectId,
        stageOrder: 5,
        operationId: "s5_index",
        status: "failed",
        resultText: stage6Result.error || stage6Result.reason,
        emittedAt: new Date().toISOString(),
      });

      await updateStage(
        5,
        "partial",
        stage6Result.reason,
        {
          status: "failed",
          assessment: "failed",
          assessmentState: "FAILED",
          engine: stage6Result.engine,
          referenceRequired: stage6Result.assemblyId,
          maxMismatches: stage6Result.maxMismatches,
          pamRule: stage6Result.pamRule,
          totalOffTargetSitesFound: 0,
          errorDetails: stage6Result.error || stage6Result.reason,
        },
        stage6Result.error || stage6Result.reason
      );
    } else {
      emitPipelineEvent({
        type: "substage_update",
        projectId,
        stageOrder: 5,
        operationId: "s5_index",
        status: "warning",
        resultText: `UNASSESSED (${stage6Result.assemblyId} index/worker unavailable)`,
        emittedAt: new Date().toISOString(),
      });

      const offtargetSummary = `Off-target genome alignment: ${stage6Result.reason} Whole-genome off-target search unassessed; no synthetic sites fabricated.`;
      await updateStage(5, "complete", offtargetSummary, {
        status: "unassessed",
        assessment: "unassessed",
        assessmentState: "UNASSESSED",
        engine: stage6Result.engine,
        totalOffTargetSitesFound: 0,
        referenceRequired: stage6Result.assemblyId,
        maxMismatches: stage6Result.maxMismatches,
        pamRule: stage6Result.pamRule,
      });
    }

    // ── STAGE 7: Explainability (Genuine TreeSHAP when ML succeeded; explicitly labeled Heuristic fallback otherwise) ──
    await updateStage(6, "running", "Computing shap.TreeExplainer feature attributions across eligible candidates...");

    const boostedMlCandidates = savedCandidates.filter(
      (c) => c.hasFullContext && c.sequence30 && (c.lightgbmScore !== null || c.xgboostScore !== null)
    );
    let shapResultBatch: TreeShapBatchResult | null = null;
    if (boostedMlCandidates.length > 0) {
      try {
        shapResultBatch = await predictTreeShapAttributions(
          boostedMlCandidates.map((c) => ({ id: c.guideName, sequence30: c.sequence30! })),
          { timeoutMs: 60000 }
        );
      } catch (shapErr) {
        console.warn("[Pipeline Stage 7] TreeSHAP attribution exception:", shapErr);
      }
    }

    const shapDbRows: Array<{
      candidateId: number;
      projectId: number;
      featureName: string;
      shapValue: number;
      featureValue?: number;
      contribution?: number;
      direction?: "positive" | "negative";
      attributionType: "tree_shap" | "heuristic";
      modelName: string | null;
    }> = [];

    let usedTreeShap = false;
    let treeShapExplainedCount = 0;
    let heuristicExplainedCount = 0;
    let explainabilityModelUsed = "sequence_quality_heuristic_rules";

    if (
      shapResultBatch &&
      (shapResultBatch.status === "success" || shapResultBatch.status === "partial") &&
      shapResultBatch.explainedCount > 0
    ) {
      usedTreeShap = true;
      explainabilityModelUsed =
        shapResultBatch.modelUsed || "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)";
      const expByGuideName = new Map(shapResultBatch.explanations.map((e) => [e.id, e]));

      for (const cand of boostedMlCandidates) {
        const exp = expByGuideName.get(cand.guideName);
        if (!exp || exp.attributionType !== "tree_shap" || exp.features.length === 0) continue;
        treeShapExplainedCount++;
        // Persist top 6 biological feature group Shapley values per explained candidate
        for (const feat of exp.features.slice(0, 6)) {
          shapDbRows.push({
            candidateId: cand.dbId,
            projectId,
            featureName: feat.featureName,
            shapValue: feat.shapValue,
            featureValue: feat.featureValue,
            contribution: feat.contribution,
            direction: feat.direction,
            attributionType: "tree_shap",
            modelName: exp.modelUsed || explainabilityModelUsed,
          });
        }
      }
    } else if (savedCandidates.length > 0) {
      // Explicit rule-based heuristic feature explanations (NEVER labeled as SHAP values)
      explainabilityModelUsed = "sequence_quality_heuristic_rules";
      for (const cand of savedCandidates) {
        heuristicExplainedCount++;
        const heuristicFeatures = [
          {
            name: "heuristic_gc_balance",
            val: cand.gcContent,
            weight:
              cand.gcContent >= 0.4 && cand.gcContent <= 0.6
                ? 25
                : (cand.gcContent >= 0.35 && cand.gcContent < 0.4) || (cand.gcContent > 0.6 && cand.gcContent <= 0.7)
                  ? 10
                  : cand.gcContent < 0.3 || cand.gcContent > 0.8
                    ? -20
                    : 0,
          },
          {
            name: "heuristic_poly_t_termination",
            val: cand.hasPolyT ? 1 : 0,
            weight: cand.hasPolyT ? -35 : 0,
          },
          {
            name: "heuristic_position_20_nucleotide",
            val: cand.position20G,
            weight: cand.guideSequence[19] === "G" ? 10 : cand.guideSequence[19] === "T" ? -10 : 0,
          },
          {
            name: "heuristic_homopolymer_stability",
            val: cand.homopolymerRunMax,
            weight: cand.homopolymerRunMax >= 5 ? -15 : 0,
          },
        ];
        for (const hf of heuristicFeatures) {
          shapDbRows.push({
            candidateId: cand.dbId,
            projectId,
            featureName: hf.name,
            shapValue: hf.weight,
            featureValue: hf.val,
            contribution: hf.weight,
            direction: hf.weight >= 0 ? "positive" : "negative",
            attributionType: "heuristic",
            modelName: explainabilityModelUsed,
          });
        }
      }
    }

    try {
      if (shapDbRows.length > 0) {
        await db.createShapResultsBatch(shapDbRows);
      }
    } catch {}

    const stage7AttributionType: "tree_shap" | "heuristic" | "unavailable" = usedTreeShap
      ? "tree_shap"
      : savedCandidates.length > 0
        ? "heuristic"
        : "unavailable";
    const explainedCount = usedTreeShap ? treeShapExplainedCount : heuristicExplainedCount;
    const allCandidatesExplained = savedCandidates.length > 0 && explainedCount === savedCandidates.length;
    const stage7Status: "complete" | "partial" =
      boostedMlCandidates.length > 0 && (!usedTreeShap || shapResultBatch?.status === "partial")
        ? "partial"
        : "complete";

    const attributionSummary = usedTreeShap
      ? `TreeSHAP attribution complete (${explainabilityModelUsed}): genuine Shapley attributions computed for ${treeShapExplainedCount} of ${savedCandidates.length} candidates (${savedCandidates.length - treeShapExplainedCount} excluded due to incomplete 30-mer context or unavailable tree predictions). Scope: covers normalized LightGBM + GradientBoosting component (50:35 weights); Random Forest (15% ensemble weight) is EXCLUDED (not a complete-ensemble explanation).`
      : savedCandidates.length > 0
        ? `Heuristic Sequence Feature Explanations generated (non-SHAP deterministic scoring weights) for ${heuristicExplainedCount} of ${savedCandidates.length} candidates (${boostedMlCandidates.length > 0 ? `TreeSHAP unavailable: ${shapResultBatch?.error || "explainer offline"}` : "no ML 30-mer candidates eligible"}).`
        : "No candidates available for feature explanation.";

    await updateStage(
      6,
      stage7Status,
      attributionSummary,
      {
        attributionMethod: usedTreeShap
          ? "TreeSHAP (LightGBM + GradientBoosting 50:35 normalized subset; Random Forest 15% excluded)"
          : savedCandidates.length > 0
            ? "Heuristic Sequence Feature Explanations (Deterministic Scoring Rules — Non-SHAP)"
            : "Unavailable (0 candidates)",
        attributionType: stage7AttributionType,
        isGenuineShap: usedTreeShap,
        isCompleteEnsembleExplanation: false,
        excludedModels: usedTreeShap
          ? ["random_forest_efficiency_v1.joblib (15% ensemble weight)"]
          : ["random_forest_efficiency_v1.joblib", "xgboost_efficiency_v1.joblib", "lightgbm_efficiency_v1.joblib"],
        coverageNote: usedTreeShap
          ? "Attributions explain ONLY the normalized LightGBM + GradientBoosting component (50:35 weights, 85% of full ensemble); Random Forest's 15% contribution is excluded."
          : "Rule-based sequence heuristic weights only; not ML Shapley explanations.",
        modelUsed: explainabilityModelUsed,
        treeShapCandidateCount: treeShapExplainedCount,
        heuristicCandidateCount: heuristicExplainedCount,
        explainedCandidateCount: explainedCount,
        totalCandidateCount: savedCandidates.length,
        allCandidatesExplained,
        shapWeights: shapResultBatch?.weights ?? null,
        failedModels: shapResultBatch?.failedModels ?? null,
      },
      stage7Status === "partial" ? shapResultBatch?.error || "TreeSHAP partial or unavailable" : undefined
    );

    // ── STAGE 8: Ranking & Final Report Generation ──
    await updateStage(7, "running", "Compiling candidate rankings, ML summaries, and persisted research report...");

    // Compute auxiliary ML rank index without modifying primary finalRank (Phase 1 preserves ranking algorithm)
    const ensembleSorted = [...savedCandidates]
      .filter((c) => typeof c.ensembleScore === "number")
      .sort((a, b) => (b.ensembleScore ?? -1) - (a.ensembleScore ?? -1));
    const mlRankByGuide = new Map<string, number>();
    ensembleSorted.forEach((c, idx) => mlRankByGuide.set(c.guideName, idx + 1));

    const deepSorted = [...savedCandidates]
      .filter((c) => typeof c.deepSpCas9Score === "number")
      .sort((a, b) => (b.deepSpCas9Score ?? -1) - (a.deepSpCas9Score ?? -1));
    const deepRankByGuide = new Map<string, number>();
    deepSorted.forEach((c, idx) => deepRankByGuide.set(c.guideName, idx + 1));

    const annotateReportCandidate = (c: (typeof savedCandidates)[number]) => ({
      guideName: c.guideName,
      guideSequence: c.guideSequence,
      pamSequence: c.pamSequence,
      strand: c.strand,
      chromosome: genomicValidation ? targetChr : null,
      startPosition: (c.genomicStart as number | null) ?? c.startPosition,
      endPosition: (c.genomicEnd as number | null) ?? c.endPosition,
      genomicCoordinates: c.genomicCoordinates ?? null,
      genomicCoordinatesVerified: Boolean(c.genomicCoordinatesVerified),
      gcContent: c.gcContent,
      heuristicScore: c.heuristicScore,
      finalRank: c.finalRank,
      rankingBasis: "heuristicScore_desc_then_startPosition_asc",
      mlEnsembleRank: mlRankByGuide.get(c.guideName) ?? null,
      deepSpCas9Rank: deepRankByGuide.get(c.guideName) ?? null,
      randomForestScore: c.randomForestScore,
      xgboostScore: c.xgboostScore,
      lightgbmScore: c.lightgbmScore,
      ensembleScore: c.ensembleScore,
      deepSpCas9Score: c.deepSpCas9Score,
      mlStatus: c.mlStatus,
      offTargetRisk: (c as any).offTargetRisk || "unassessed",
      totalOfftargetSites: (c as any).totalOfftargetSites ?? 0,
      maxCfdScore: (c as any).maxCfdScore ?? null,
      aggregateMitScore: (c as any).aggregateMitScore ?? null,
    });

    const topByHeuristicRank = savedCandidates.slice(0, 5).map(annotateReportCandidate);
    const topByMlEnsemble = ensembleSorted.slice(0, 5).map(annotateReportCandidate);
    const topByDeepSpCas9 = deepSorted.slice(0, 5).map(annotateReportCandidate);

    const reportTitle = `TargetX CRISPR Analysis Report — ${targetSymbol} (${geneData?.geneId || targetChr})`;
    const topGuide = savedCandidates[0];
    const topMlGuide = ensembleSorted[0];
    const topGuideInfo =
      savedCandidates.length > 0
        ? `Top heuristic-ranked guide ${topGuide.guideName} (Rank #${topGuide.finalRank} by Heuristic Suitability ${topGuide.heuristicScore}/100; ${topGuide.guideSequence}, PAM ${topGuide.pamSequence}, ${topGuide.genomicCoordinatesVerified ? `verified locus ${topGuide.genomicCoordinates}` : `sequence-relative ${topGuide.startPosition}..${topGuide.endPosition} [genomic coordinates unverified]`}) achieved Azimuth in-silico ensemble score ${topGuide.ensembleScore ?? "N/A"} (RF: ${topGuide.randomForestScore ?? "N/A"}, GBR: ${topGuide.xgboostScore ?? "N/A"}, LGB: ${topGuide.lightgbmScore ?? "N/A"}; DeepSpCas9 HEK293T surrogate: ${topGuide.deepSpCas9Score !== null ? topGuide.deepSpCas9Score : "N/A"}/100).${topMlGuide && topMlGuide.guideName !== topGuide.guideName ? ` Highest Azimuth ML ensemble guide is ${topMlGuide.guideName} (ensembleScore=${topMlGuide.ensembleScore}, Heuristic Rank #${topMlGuide.finalRank}).` : ""}`
        : "No SpCas9 PAM sites (NGG) passed validation.";

    const validationScopeLabel = genomicValidation
      ? `${candidates.length} contiguous genomic SpCas9 gRNA candidates (${genomicValidation.rejectedJunctionCount} exon-junction candidates rejected)`
      : `${candidates.length} sequence-relative SpCas9 gRNA candidates (genomic coordinates unverified; no exon-junction validation possible without exon reference)`;

    const execSummary = `Processed ${detectedOrganism} target ${targetSymbol} (${geneData ? `ID: ${geneData.geneId}${geneData.rapId ? `, RAP-DB: ${geneData.rapId}` : ""}, ${targetLocus}, ` : ""}${detectedGenome}). Generated ${validationScopeLabel}. ${topGuideInfo}`;

    const isRice = detectedOrganism.toLowerCase().includes("oryza");
    const validationProtocolNote = isRice
      ? "rice protoplast / callus empirical validation"
      : `${detectedOrganism} cell-based / RNP empirical validation`;

    const offTargetRecommendationNote = isStage6Assessed
      ? `Genome-wide off-target search (${stage6Result.engine}, ${stage6Result.assemblyId}, <= ${stage6Result.maxMismatches} mismatches) evaluated ${stage6Result.candidatesEvaluated} guide(s) and detected ${stage6Result.totalOffTargetSitesFound} potential off-target site(s); CFD/MIT metrics are computational predictions requiring experimental confirmation.`
      : stage6Result.assessmentState === "FAILED"
        ? `Genome-wide off-target alignment failed (${stage6Result.error || stage6Result.reason}); off-target risk remains unverified.`
        : `Genome-wide off-target risk remains UNASSESSED (no whole-genome off-target worker or staged ${detectedGenome} reference attached).`;

    const recommendations =
      savedCandidates.length > 0
        ? `Consider ${validationProtocolNote} prioritizing candidates evaluated across BOTH Heuristic Quality (${topGuide.guideName}, Heuristic ${topGuide.heuristicScore}/100)${topMlGuide ? ` and top Azimuth ML Ensemble prediction (${topMlGuide.guideName}, ensemble ${topMlGuide.ensembleScore})` : ""}. Note: Azimuth ensemble (0–1) and DeepSpCas9 v2 (0–100% HEK293T) are distinct mammalian in-silico surrogates and do not measure empirical editing efficiency in ${detectedOrganism}; ${offTargetRecommendationNote}`
        : "Consider targeting with an alternative CRISPR endonuclease (e.g. Cas12a/Cpf1 for T-rich PAMs) as no SpCas9 NGG sites are present.";

    const reportResultsPayload = {
      target: {
        symbol: targetSymbol,
        organism: detectedOrganism,
        genome: detectedGenome,
        genomicCoordinatesVerified: Boolean(genomicValidation),
        coordinateStatus: genomicValidation ? "verified" : "unverified",
      },
      counts: {
        initialPamSites: genomicValidation?.totalInitialCandidates ?? savedCandidates.length,
        rejectedExonJunction: genomicValidation?.rejectedJunctionCount ?? 0,
        finalCandidates: savedCandidates.length,
        eligible30merCandidates: totalEligible,
        mlEnsembleScoredCount: scoredMlCandidates.length,
        deepSpCas9ScoredCount: scoredDeepSpCas9.length,
      },
      rankingMethodology: {
        primaryRankOrder: "heuristicScore_desc_then_startPosition_asc",
        mlReRankingApplied: false,
        note: "Candidate finalRank preserves the deterministic Sequence Quality Heuristic ordering (0–100); ML Ensemble (0–1) and DeepSpCas9 v2 (0–100) rankings are computed separately below for scientific transparency.",
      },
      scoreDistinction: {
        heuristicQualityScore: {
          scale: "0-100 deterministic rule score",
          mean: avgHeuristic,
        },
        azimuthWeightedEnsemble: {
          scale: "0.0-1.0 continuous Azimuth Rule Set 2 surrogate (50% LightGBM + 35% GBR + 15% RF)",
          status: stage5Status,
          failedModels: failedModelsMap,
          meanEnsemble: avgEnsembleScore,
          meanRandomForest: avgRfScore,
          meanGbr: avgXgbScore,
          meanLightgbm: avgLgbScore,
        },
        deepSpCas9ResearchTrack: {
          scale: "0.0-100.0% HEK293T indel surrogate (Kim et al., 2019)",
          status: deepSpCas9Results.status,
          mean: avgDeepSpCas9,
        },
        offTargetAnalysis: {
          status: isStage6Assessed
            ? "assessed"
            : stage6Result.assessmentState === "FAILED"
              ? "failed"
              : "unassessed",
          assessmentState: stage6Result.assessmentState,
          engine: stage6Result.engine,
          assemblyId: stage6Result.assemblyId,
          maxMismatches: stage6Result.maxMismatches,
          candidatesEvaluated: stage6Result.candidatesEvaluated,
          onTargetRecoveredCount: stage6Result.onTargetRecoveredCount,
          totalOffTargetSitesFound: stage6Result.totalOffTargetSitesFound,
        },
      },
      explainability: {
        attributionType: stage7AttributionType,
        attributionMethod: usedTreeShap
          ? "TreeSHAP (LightGBM + GradientBoosting 50:35 normalized subset; Random Forest 15% excluded)"
          : "Heuristic Sequence Feature Explanations (Non-SHAP)",
        isGenuineShap: usedTreeShap,
        isCompleteEnsembleExplanation: false,
        excludedModels: usedTreeShap ? ["random_forest_efficiency_v1.joblib (15% ensemble weight)"] : [],
        coverageNote: usedTreeShap
          ? "Covers normalized LightGBM + GradientBoosting component (50:35); Random Forest's 15% contribution is excluded."
          : "Heuristic rules only; not ML Shapley values.",
        modelUsed: explainabilityModelUsed,
        explainedCandidateCount: explainedCount,
        totalCandidateCount: savedCandidates.length,
      },
      topByHeuristicRank,
      topByMlEnsemble,
      topByDeepSpCas9,
    };

    try {
      await db.createReport({
        projectId,
        reportTitle,
        executiveSummary: execSummary,
        methodology:
          `${genomicValidation ? `${detectedGenome} Exon-Aware Genomic Target Validation` : "Sequence-Relative Scan (Genomic Coordinates Unverified)"} + Heuristic Suitability Ranking (finalRank) + Azimuth In-Silico Surrogate Ensemble (50% LGB, 35% GBR, 15% RF) + DeepSpCas9 v2 HEK293T Surrogate + ${usedTreeShap ? "TreeSHAP Attribution" : "Heuristic Feature Explanations"}`,
        results: reportResultsPayload,
        topCandidates: topByHeuristicRank,
        recommendations,
      });
    } catch {}

    await updateStage(7, "complete", `Report generated: ${reportTitle}`, {
      reportTitle,
      candidatesCount: savedCandidates.length,
      stage5Status,
      explainabilityType: stage7AttributionType,
    });

    try {
      await db.updateProjectStatus(projectId, "complete");
    } catch {}

    // Notify live SSE clients only AFTER candidates, SHAP rows, report & project status are persisted
    const finalStage = stages[7];
    if (finalStage) {
      emitPipelineEvent({
        type: "stage_update",
        projectId,
        stage: serializeStageForEvent(finalStage),
        emittedAt: new Date().toISOString(),
      });
    }
    emitPipelineEvent({
      type: "project_status",
      projectId,
      status: stage5Status === "partial" || stage7Status === "partial" ? "partial" : "complete",
      emittedAt: new Date().toISOString(),
    });
    console.log(`[Pipeline Engine] SUCCESS! Project #${projectId} analysis completed (${savedCandidates.length} candidates, Stage 5: ${stage5Status}).`);

    return {
      success: true,
      projectId,
      targetGene: targetSymbol,
      msuLocusId: geneData?.geneId,
      rapDbId: geneData?.rapId,
      ncbiGeneId: geneData?.ncbiGeneId,
      refSeqMrna: geneData?.refSeqMrna,
      genbankId: geneData?.genbankId,
      uniprotId: geneData?.uniprotId,
      organism: geneData?.species || detectedOrganism,
      genome: geneData?.assembly || detectedGenome,
      locus: targetLocus,
      strand: geneData?.strand,
      sequenceLength: targetSequence.length,
      genomicValidation,
      stages: stages.map((s) => ({
        stageName: s.stageName,
        status: s.status,
        summary: s.outputSummary,
        data: s.outputData,
        error: s.error,
      })),
      candidates: savedCandidates,
      report: {
        title: reportTitle,
        summary: execSummary,
        recommendations,
        results: reportResultsPayload,
        topCandidates: topByHeuristicRank,
      },
    };
  } catch (error) {
    const errMsg = (error as Error).message || "Unexpected pipeline error";
    console.error(`[Pipeline Engine] ERROR executing pipeline for project #${projectId}:`, error);
    const activeStage = stages.find((s) => s.status === "running") || stages[0];
    if (activeStage) {
      await updateStage(activeStage.stageOrder, "error", errMsg, undefined, errMsg);
    }
    try {
      await db.updateProjectStatus(projectId, "error");
    } catch {}
    emitPipelineEvent({
      type: "project_status",
      projectId,
      status: "error",
      error: errMsg,
      emittedAt: new Date().toISOString(),
    });
    return {
      success: false,
      projectId,
      error: errMsg,
      stages,
      candidates: [],
    };
  }
}
