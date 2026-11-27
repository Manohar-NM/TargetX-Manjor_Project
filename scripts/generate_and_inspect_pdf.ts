import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore, PdfCandidateRow } from "../client/src/lib/generatePdfReport";

async function main() {
  console.log("=== GENERATING REFERENCE PDF REPORT TX-REP-264407 ===");

  // 10 real candidate rows with various sequence contexts, tandem repeats, etc.
  const sampleCandidates: PdfCandidateRow[] = [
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
      efficiency: 0.575,
      deepSpCas9Score: 64.2,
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
      deepSpCas9Score: null,
    },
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
      efficiency: 0.565,
      deepSpCas9Score: 48.9,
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
      efficiency: 0.604,
    },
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
      efficiency: 0.437,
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
      efficiency: 0.489,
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
      efficiency: 0.498,
    },
    {
      rank: 8,
      id: "gRNA_08",
      sequence: "GGAGGAGGAGGAGGAGGAGG",
      pam: "AGG",
      strand: "+",
      start: 105,
      end: 127,
      gc: 70,
      heuristicScore: 70,
      efficiency: 0.498,
    },
    {
      rank: 9,
      id: "gRNA_09",
      sequence: "GGAGGAGGAGGAGGAGGAGG",
      pam: "AGG",
      strand: "+",
      start: 108,
      end: 130,
      gc: 70,
      heuristicScore: 70,
      efficiency: 0.498,
    },
    {
      rank: 10,
      id: "gRNA_10",
      sequence: "GGAGGAGGAGGAGGAGGAGG",
      pam: "AGG",
      strand: "+",
      start: 111,
      end: 133,
      gc: 70,
      heuristicScore: 70,
      efficiency: 0.498,
    },
  ];

  // Test with a long realistic biological target description to verify multi-line wrapping and box expansion
  const longTargetDescription = "CRISPR Target: Improve drought resistance in rice (Oryza sativa) by targeting ABA signaling pathways and OsDREB1A stress responsive transcription factors";

  const doc = generateTargetXPdfReport({
    reportTitle: "TargetX CRISPR Research & Analytics Report",
    targetGene: longTargetDescription,
    organism: "Oryza sativa",
    genome: "IRGSP-1.0",
    coordinates: "chr06:1234567..1234747 (+ strand, 180 bp scan)",
    pamType: "SpCas9 (5'-NGG-3')",
    goal: "Target identification and cleavage efficiency optimization for drought tolerance in rice crops.",
    recommendations: "1. Proceed with top-ranked candidates gRNA_01 and gRNA_02 for direct in vitro cleavage confirmation.\n2. Assemble SpCas9 ribonucleoprotein (RNP) complexes using synthetic 100-nt single guide RNA (sgRNA).\n3. Validate on-target indels via targeted amplicon next-generation sequencing (NGS).",
    candidates: sampleCandidates,
    saveToFile: false,
  });

  const pdfArrayBuffer = doc.output("arraybuffer");
  const pdfBuffer = Buffer.from(pdfArrayBuffer);
  const outPdfPath = path.resolve(process.cwd(), "TX-REP-264407_polished.pdf");
  fs.writeFileSync(outPdfPath, pdfBuffer);
  console.log(`Saved PDF to: ${outPdfPath} (${pdfBuffer.length} bytes)`);

  // Inspect page dimensions and verify all text streams
  const totalPages = doc.getNumberOfPages();
  console.log(`Total Pages: ${totalPages}`);

  const rawText = doc.output();
  console.log(`Contains LOGO validation:`, rawText.includes("LOGO r = 0.7570"));
  console.log(`Contains Held-out r=0.8410:`, rawText.includes("0.8410"));
  console.log(`Contains all 10 candidates:`, rawText.includes("gRNA_10"));
  console.log(`Contains wrapped target:`, rawText.includes("Oryza sativa"));
  console.log(`Contains ENSEMBLE (ML):`, rawText.includes("ENSEMBLE (ML)"));
  console.log(`Contains DEEPSPCAS9*:`, rawText.includes("DEEPSPCAS9*"));
  console.log(`Contains DeepSpCas9 score:`, rawText.includes("64.2%"));
  console.log(`Contains DeepSpCas9 research disclosure:`, rawText.includes("DeepSpCas9 v2 Research Track"));
}

main().catch(console.error);
