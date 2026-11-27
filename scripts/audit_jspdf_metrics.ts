import { jsPDF } from "jspdf";
import { generateTargetXPdfReport, PdfCandidateRow } from "../client/src/lib/generatePdfReport";

function auditJsPdfTextMetrics() {
  console.log("=== EXACT JSPDF KERNING & BOUNDARY AUDIT ===");

  const sampleCandidates: PdfCandidateRow[] = Array.from({ length: 10 }, (_, i) => ({
    rank: i + 1,
    id: `gRNA_${(i + 1).toString().padStart(2, "0")}`,
    sequence: i < 4 ? "GTTCTAGCCGTCAGGGTAAG" : "GGAGGAGGAGGAGGAGGAGG",
    pam: i < 4 ? "CGG" : "AGG",
    strand: "+",
    start: 8 + i * 3,
    end: 30 + i * 3,
    gc: i < 4 ? 55 : 70,
    heuristicScore: i === 0 ? 85 : i === 1 ? 75 : 70,
    efficiency: i === 1 ? null : 0.575 - i * 0.01,
  }));

  const doc = generateTargetXPdfReport({
    targetGene: "CRISPR Target: Improve drought resistance in rice (Oryza sativa) by targeting ABA signaling pathways and OsDREB1A stress responsive transcription factors",
    organism: "Oryza sativa",
    genome: "IRGSP-1.0",
    coordinates: "chr06:1234567..1234747 (+ strand, 180 bp scan)",
    candidates: sampleCandidates,
    saveToFile: false,
  });

  // Verify Heading EFFICIENCY (ML)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  const effHeading = "EFFICIENCY (ML)";
  const effHeadingW = doc.getTextWidth(effHeading);
  const effHeadingX = 165.0;
  console.log(`Heading '${effHeading}': X=${effHeadingX}mm, width=${effHeadingW.toFixed(2)}mm, RightEnd=${(effHeadingX + effHeadingW).toFixed(2)}mm (Margin: 196.0mm)`);

  if (effHeadingX + effHeadingW > 196.0) {
    console.error("FAIL: Heading EFFICIENCY (ML) overflows margin!");
  } else {
    console.log(`PASS: Heading EFFICIENCY (ML) has ${(196.0 - (effHeadingX + effHeadingW)).toFixed(2)}mm clearance!`);
  }

  // Verify candidate row efficiency values
  doc.setFont("courier", "bold");
  doc.setFontSize(7.2);
  const valSample = "0.58";
  const valW = doc.getTextWidth(valSample);
  const valX = 172.0;
  console.log(`Row Value '${valSample}': X=${valX}mm, width=${valW.toFixed(2)}mm, RightEnd=${(valX + valW).toFixed(2)}mm`);

  // Verify column headers
  console.log("\n--- COLUMN HEADERS CHECK ---");
  const headers = [
    { title: "RANK", x: 15.5 },
    { title: "ID", x: 25.0 },
    { title: "STRAND / LOCUS", x: 36.5 },
    { title: "SPACER (20-nt) + PAM", x: 60.0 },
    { title: "GC%", x: 108.0 },
    { title: "HEURISTIC", x: 119.0 },
    { title: "ENSEMBLE (ML)", x: 141.0 },
    { title: "DEEPSPCAS9*", x: 168.0 },
  ];

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.0);
  for (const h of headers) {
    const w = doc.getTextWidth(h.title);
    console.log(`Col '${h.title}': X=${h.x}mm, width=${w.toFixed(2)}mm, RightEnd=${(h.x + w).toFixed(2)}mm`);
  }

  // Verify candidate row values
  console.log("\n--- ROW VALUES CHECK ---");
  doc.setFont("courier", "bold");
  doc.setFontSize(7.0);
  const deepSample = "100.0%";
  const deepW = doc.getTextWidth(deepSample);
  const deepX = 172.0;
  console.log(`Row Value '${deepSample}': X=${deepX}mm, width=${deepW.toFixed(2)}mm, RightEnd=${(deepX + deepW).toFixed(2)}mm (Margin: 196.0mm)`);

  console.log("\n--- NUMBER OF PAGES ---");
  console.log(`Total Pages: ${doc.getNumberOfPages()}`);
}

auditJsPdfTextMetrics();
