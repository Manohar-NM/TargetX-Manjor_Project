/**
 * TargetX P0 Corrected Biological Pipeline Verification Script
 *
 * Test Query: "Improve drought resistance in rice (Oryza sativa) by targeting ABA signaling pathways."
 * Mode: "nlp"
 */

import { runBackendPipeline } from "../server/pipeline/stageHandlers";
import { RICE_REFERENCE_GENES } from "../server/pipeline/riceReferenceData";

async function main() {
  console.log("================================================================================");
  console.log("TARGETX CORRECTED P0 VERIFICATION: RICE ABA DROUGHT RESISTANCE PIPELINE");
  console.log("================================================================================");

  const testInput = "Improve drought resistance in rice (Oryza sativa) by targeting ABA signaling pathways.";
  console.log(`\n[Input Query]: "${testInput}"`);
  console.log(`[Input Mode]:  "nlp"`);

  const startTime = Date.now();
  const result = await runBackendPipeline({
    projectId: 9902,
    inputText: testInput,
    inputMode: "nlp",
  });
  const elapsed = Date.now() - startTime;

  console.log(`\nPipeline executed in ${elapsed} ms. Success: ${result?.success}`);

  if (!result || !result.success) {
    console.error("Pipeline execution failed:", result?.error);
    process.exit(1);
  }

  console.log("\n--------------------------------------------------------------------------------");
  console.log("STAGE 1: BIOLOGICAL TARGET IDENTIFICATION & NLP PARSING");
  console.log("--------------------------------------------------------------------------------");
  const stage1 = result.stages.find((s) => s.stageName === "ai_understanding");
  console.log(`Summary: ${stage1?.summary}`);
  console.log("Stage 1 Output Data:", JSON.stringify(stage1?.data, null, 2));

  console.log("\n--------------------------------------------------------------------------------");
  console.log("STAGE 2: GENE ID, EXON STRUCTURE & LOCUS RESOLUTION");
  console.log("--------------------------------------------------------------------------------");
  const stage2 = result.stages.find((s) => s.stageName === "gene_id");
  console.log(`Summary: ${stage2?.summary}`);
  console.log("Stage 2 Output Data:", JSON.stringify(stage2?.data, null, 2));

  console.log("\n--------------------------------------------------------------------------------");
  console.log("STAGE 3 & 4: PAM DETECTION + GENOMIC COORDINATE VALIDATION");
  console.log("--------------------------------------------------------------------------------");
  const stage3 = result.stages.find((s) => s.stageName === "pam_detection");
  const stage4 = result.stages.find((s) => s.stageName === "grna_generation");
  console.log(`Stage 3 Summary: ${stage3?.summary}`);
  console.log(`Stage 4 Summary: ${stage4?.summary}`);

  const gv = result.genomicValidation;
  if (gv) {
    console.log(`\nGenomic Validation Breakdown:`);
    console.log(`- Base-for-base CDS->IRGSP-1.0 reconstruction verified: ${gv.cdsReconstructedMatchesReference}`);
    console.log(`- Initial CDS PAM candidates:                           ${gv.totalInitialCandidates}`);
    console.log(`- Rejected crossing exon-intron junctions:              ${gv.rejectedJunctionCount}`);
    console.log(`- Rejected alignment mismatches:                        ${gv.rejectedAlignmentCount}`);
    console.log(`- Rejected invalid or duplicates:                       ${gv.rejectedInvalidOrDuplicateCount}`);
    console.log(`- Remaining genomically validated contiguous guides:    ${gv.validatedCount}`);
    console.log(`\nRejected Exon-Junction Candidates:`);
    for (const r of gv.rejectedCandidates) {
      console.log(`  [REJECTED] CDS ${r.cdsStart}..${r.cdsEnd} (${r.transcriptStrand}) exons=${JSON.stringify(r.exonsSpanned)} guide=${r.guideSequence} PAM=${r.pamSequence} reason=${r.reason}`);
    }
  }

  console.log("\n--------------------------------------------------------------------------------");
  console.log("STAGE 5: REAL ML IN-SILICO SURROGATE PREDICTIONS");
  console.log("--------------------------------------------------------------------------------");
  const stage5 = result.stages.find((s) => s.stageName === "efficiency");
  console.log(`Summary: ${stage5?.summary}`);
  console.log("Stage 5 Output Data:", JSON.stringify(stage5?.data, null, 2));

  // Verify weighted ensemble formula on first 3 scored guides
  const scoredEns = result.candidates.filter((c) => typeof c.ensembleScore === "number");
  console.log("\nEnsemble Weight Formula Verification (50% LightGBM + 35% GBR + 15% RF):");
  for (let i = 0; i < Math.min(3, scoredEns.length); i++) {
    const c = scoredEns[i];
    const rf = c.randomForestScore!;
    const gbr = c.xgboostScore!;
    const lgb = c.lightgbmScore!;
    const expectedEns = parseFloat((0.5 * lgb + 0.35 * gbr + 0.15 * rf).toFixed(6));
    console.log(`  ${c.guideName} (${c.genomicCoordinates}):`);
    console.log(`    Azimuth RF=${rf.toFixed(6)}, GBR=${gbr.toFixed(6)}, LGB=${lgb.toFixed(6)}`);
    console.log(`    Weighted Ensemble Expected=${expectedEns.toFixed(6)} | Actual=${c.ensembleScore?.toFixed(6)} | Diff=${Math.abs(expectedEns - c.ensembleScore!).toFixed(8)}`);
  }

  console.log("\n--------------------------------------------------------------------------------");
  console.log("TOP 5 GENOMICALLY VALIDATED gRNA CANDIDATES");
  console.log("--------------------------------------------------------------------------------");
  for (let i = 0; i < Math.min(5, result.candidates.length); i++) {
    const c = result.candidates[i];
    console.log(`[Rank ${c.finalRank}] ${c.guideName} (Exon ${c.exonNumber}):`);
    console.log(`  Guide (5'->3'):          ${c.guideSequence}  |  PAM: ${c.pamSequence}`);
    console.log(`  Genomic Coordinates:     ${c.genomicCoordinates} (Protospacer: ${c.genomicProtospacerStart}..${c.genomicProtospacerEnd}, PAM: ${c.genomicPamStart}..${c.genomicPamEnd})`);
    console.log(`  CDS-Relative Position:   ${c.startPosition}..${c.endPosition} (tx strand: ${c.transcriptStrand})`);
    console.log(`  30-mer Genomic Context:  ${c.sequence30}`);
    console.log(`  Heuristic Suitability:   ${c.heuristicScore}/100 (Confidence: ${c.confidence}, GC: ${(c.gcContent * 100).toFixed(1)}%)`);
    console.log(`  Azimuth Surrogate (RF):  ${c.randomForestScore ?? "N/A"}`);
    console.log(`  Azimuth Surrogate (GBR): ${c.xgboostScore ?? "N/A"}`);
    console.log(`  Azimuth Surrogate (LGB): ${c.lightgbmScore ?? "N/A"}`);
    console.log(`  Weighted Ensemble (50/35/15 Azimuth In-Silico Surrogate): ${c.ensembleScore ?? "N/A"}`);
    console.log(`  DeepSpCas9 v2 (HEK293T-trained In-Silico Surrogate 0-100): ${c.deepSpCas9Score ?? "N/A"}\n`);
  }

  console.log("--------------------------------------------------------------------------------");
  console.log("REPORT & RECOMMENDATIONS");
  console.log("--------------------------------------------------------------------------------");
  console.log(`Title: ${result.report.title}`);
  console.log(`Summary: ${result.report.summary}`);
  console.log(`Recommendations: ${result.report.recommendations}`);
  console.log("================================================================================");

  // Also print quick verification summary for OsDREB1A (AF300970.1) & OsDREB1C
  console.log("\n[Reference Cross-Check]:");
  console.log(`  OsDREB1A -> MSU: ${RICE_REFERENCE_GENES.OsDREB1A.msuLocusId}, RAP-DB: ${RICE_REFERENCE_GENES.OsDREB1A.rapDbId}, GenBank: ${RICE_REFERENCE_GENES.OsDREB1A.genbankId}, Locus: ${RICE_REFERENCE_GENES.OsDREB1A.locus}`);
  console.log(`  OsDREB1C -> MSU: ${RICE_REFERENCE_GENES.OsDREB1C.msuLocusId}, RAP-DB: ${RICE_REFERENCE_GENES.OsDREB1C.rapDbId}, RefSeq: ${RICE_REFERENCE_GENES.OsDREB1C.refSeqMrna}, Locus: ${RICE_REFERENCE_GENES.OsDREB1C.locus}`);
}

main().catch((err) => {
  console.error("FATAL in verify_p0_rice_aba:", err);
  process.exit(1);
});
