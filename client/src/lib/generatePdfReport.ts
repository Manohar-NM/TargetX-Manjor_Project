import { jsPDF } from "jspdf";
import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface PdfCandidateRow {
  rank: number;
  id: string;
  sequence: string;
  pam?: string;
  strand?: string;
  start?: number;
  end?: number;
  gc: number;
  heuristicScore?: number | null;
  efficiency: number | null;
  risk?: string;
  score?: number | null;
  deepSpCas9Score?: number | null;
}

export interface PdfShapSummaryItem {
  featureName: string;
  avgShapValue: number;
  avgFeatureValue?: number;
  attributionType?: string | null;
  modelName?: string | null;
  candidateCount?: number;
}

export interface PdfReportOptions {
  reportTitle?: string;
  targetGene?: string;
  organism?: string;
  genome?: string;
  coordinates?: string;
  chromosome?: string;
  pamType?: string;
  goal?: string;
  executiveSummary?: string;
  methodology?: string;
  recommendations?: string;
  candidates?: PdfCandidateRow[];
  reportResults?: Record<string, any> | null;
  shapSummary?: PdfShapSummaryItem[];
  genomicCoordinatesVerified?: boolean;
  saveToFile?: boolean;
}

/**
 * Computes deterministic biological sequence heuristic suitability score (0.0 to 100.0).
 * Matches server/pipeline/dnaProcessor.ts calculateGrnaFeatures logic exactly.
 */
export function calculateGrnaHeuristicScore(guideSequence: string): number {
  if (!guideSequence) return 50.0;
  const guide = guideSequence.toUpperCase();
  const len = guide.length;

  // 1. GC Content
  const gCount = (guide.match(/G/g) || []).length;
  const cCount = (guide.match(/C/g) || []).length;
  const gcContent = len > 0 ? (gCount + cCount) / len : 0;

  // 2. Poly-T termination signal (>= 4 consecutive Ts)
  const hasPolyT = /TTTT/.test(guide);

  // 3. Homopolymer Run Max
  const homopolymerMatches = guide.match(/(.)\1+/g) || [];
  let homopolymerRunMax = 1;
  for (const m of homopolymerMatches) {
    if (m.length > homopolymerRunMax) {
      homopolymerRunMax = m.length;
    }
  }

  // 4. Basic self-complementarity / hairpin check (4-nt inverted repeats)
  let hasSelfComplementarityRisk = false;
  if (len >= 8) {
    const prefix = guide.substring(0, 4);
    const suffix = guide.substring(len - 4);
    const complementMap: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" };
    const revCompSuffix = suffix
      .split("")
      .reverse()
      .map((b) => complementMap[b] || b)
      .join("");
    if (prefix === revCompSuffix) {
      hasSelfComplementarityRisk = true;
    }
  }

  // 5. Transparent Empirical Heuristic Suitability Score (0.0 to 100.0)
  let score = 50.0;

  // GC balance
  if (gcContent >= 0.4 && gcContent <= 0.6) {
    score += 25.0;
  } else if ((gcContent >= 0.35 && gcContent < 0.4) || (gcContent > 0.6 && gcContent <= 0.7)) {
    score += 10.0;
  } else if (gcContent < 0.3 || gcContent > 0.8) {
    score -= 20.0;
  }

  // Poly-T termination penalty
  if (hasPolyT) {
    score -= 35.0;
  }

  // Positional preferences (Position 20: 3' end immediately adjacent to PAM)
  if (guide[19] === "G") {
    score += 10.0;
  } else if (guide[19] === "T") {
    score -= 10.0;
  }

  // Homopolymer penalty
  if (homopolymerRunMax >= 5) {
    score -= 15.0;
  }

  // Self-complementarity penalty
  if (hasSelfComplementarityRisk) {
    score -= 10.0;
  }

  return parseFloat(Math.max(0.0, Math.min(100.0, score)).toFixed(1));
}

export function generateTargetXPdfReport(options: PdfReportOptions = {}) {
  const {
    reportTitle = "TargetX CRISPR Research & Analytics Report",
    targetGene,
    organism,
    genome = "hg38",
    coordinates,
    chromosome,
    pamType = "SpCas9 (5'-NGG-3')",
    goal,
    executiveSummary,
    methodology,
    recommendations,
    candidates = [],
    reportResults = null,
    shapSummary = [],
    genomicCoordinatesVerified,
    saveToFile = true,
  } = options;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Color Palette: Zinc Neutrals + Teal Accent (#0F766E)
  const zinc950 = [9, 9, 11];
  const zinc800 = [39, 39, 42];
  const zinc600 = [82, 82, 91];
  const zinc400 = [161, 161, 170];
  const zinc200 = [228, 228, 231];
  const zinc50 = [250, 250, 250];
  const tealAccent = [15, 118, 110]; // #0F766E

  // Helper for footer
  const renderFooter = (pageNumber: number, totalPages: number) => {
    doc.setDrawColor(zinc200[0], zinc200[1], zinc200[2]);
    doc.setLineWidth(0.5);
    doc.line(14, pageHeight - 17, pageWidth - 14, pageHeight - 17);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(zinc400[0], zinc400[1], zinc400[2]);
    doc.text(
      "TargetX CRISPR Computational Platform — Generated for laboratory synthesis and verification.",
      14,
      pageHeight - 12
    );
    doc.text(`Page ${pageNumber} of ${totalPages}`, pageWidth - 30, pageHeight - 12);
  };

  // 1. Header Banner
  doc.setFillColor(zinc950[0], zinc950[1], zinc950[2]);
  doc.rect(0, 0, pageWidth, 34, "F");

  // Teal Accent Line
  doc.setFillColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.rect(0, 32, pageWidth, 2, "F");

  // Title Text
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14.5);
  doc.text("TARGETX | CRISPR GUIDE RNA DESIGN REPORT", 14, 14);

  doc.setFontSize(8.5);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.text("RESEARCH VERIFICATION & SCIENTIFIC EVALUATION", 14, 21);

  doc.setFontSize(7.5);
  doc.setFont("courier", "normal");
  doc.setTextColor(zinc400[0], zinc400[1], zinc400[2]);
  const timestamp = new Date().toISOString().replace("T", " ").substring(0, 19);
  doc.text(`DATE: ${timestamp} UTC | REF: TX-REP-${Date.now().toString().slice(-6)}`, 14, 28);

  let y = 39;

  // 2. Project Metadata Section (Biological Target Specification)
  // Ensure missing locus is never fabricated; wrap multi-line text and allow vertical expansion
  const displayTargetLocus = targetGene && targetGene.trim() !== "" && targetGene !== "Target Locus"
    ? targetGene
    : "Custom Sequence (No designated locus)";
  const displayOrganism = organism && organism.trim() !== ""
    ? `${organism} (${genome})`
    : `Homo sapiens (${genome})`;
  const isUnverifiedCoord =
    genomicCoordinatesVerified === false ||
    reportResults?.target?.coordinateStatus === "unverified";
  const displayCoordinates = coordinates && coordinates.trim() !== ""
    ? coordinates
    : isUnverifiedCoord
      ? "Sequence-Relative (Genomic Coordinates Unverified)"
      : chromosome
        ? `${chromosome}: Locus Scan`
        : "Dual-Strand Target Scan";

  const col1X = 18;
  const col1Width = 86;
  const col2X = 112;
  const col2Width = 80;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);

  // Compute wrapped text lines for Column 1
  const locusLines = doc.splitTextToSize(`Target Locus: ${displayTargetLocus}`, col1Width);
  const organismLines = doc.splitTextToSize(`Organism: ${displayOrganism}`, col1Width);
  const coordLines = doc.splitTextToSize(`Target Coordinates: ${displayCoordinates}`, col1Width);

  // Compute wrapped text lines for Column 2
  const pamLines = doc.splitTextToSize(`PAM Specificity: ${pamType}`, col2Width);
  const mlLines = doc.splitTextToSize(`ML Architecture: 50% LGB + 35% GBR + 15% Opt RF`, col2Width);
  const valLines = doc.splitTextToSize(`Generalization: LOGO r = 0.7570 | Held-out r = 0.8410`, col2Width);

  const col1LineCount = locusLines.length + organismLines.length + coordLines.length;
  const col2LineCount = pamLines.length + mlLines.length + valLines.length;
  const maxLineCount = Math.max(col1LineCount, col2LineCount);
  const lineGap = 4.2;
  const boxInnerHeight = Math.max(col1LineCount * lineGap, col2LineCount * lineGap) + 8;
  const metadataBoxHeight = Math.max(26, boxInnerHeight + 3);

  // Draw background box
  doc.setFillColor(zinc50[0], zinc50[1], zinc50[2]);
  doc.roundedRect(14, y, pageWidth - 28, metadataBoxHeight, 2, 2, "F");
  doc.setDrawColor(zinc200[0], zinc200[1], zinc200[2]);
  doc.roundedRect(14, y, pageWidth - 28, metadataBoxHeight, 2, 2, "D");

  // Box Title
  doc.setTextColor(zinc950[0], zinc950[1], zinc950[2]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.text("BIOLOGICAL TARGET SPECIFICATION", 18, y + 5.5);

  // Render Column 1 Lines
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);

  let c1Y = y + 10.5;
  doc.text(locusLines, col1X, c1Y);
  c1Y += locusLines.length * lineGap;
  doc.text(organismLines, col1X, c1Y);
  c1Y += organismLines.length * lineGap;
  doc.text(coordLines, col1X, c1Y);

  // Render Column 2 Lines
  let c2Y = y + 10.5;
  doc.text(pamLines, col2X, c2Y);
  c2Y += pamLines.length * lineGap;
  doc.text(mlLines, col2X, c2Y);
  c2Y += mlLines.length * lineGap;
  doc.text(valLines, col2X, c2Y);

  y += metadataBoxHeight + 4;

  // 3. Executive Summary & Synthesis
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.text("1. RESEARCH OBJECTIVE & PIPELINE SYNTHESIS", 14, y);
  y += 4.5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(zinc800[0], zinc800[1], zinc800[2]);

  const displayGoal = goal && goal.trim() !== ""
    ? goal
    : "SpCas9 guide RNA target identification, biological suitability assessment, and ML efficiency evaluation.";

  let topCandidateSummary = "No SpCas9 PAM sites (NGG) were detected in the target sequence; zero synthetic candidates were fabricated.";
  if (candidates.length > 0) {
    const topCand = candidates[0];
    const topHeur = topCand.heuristicScore !== null && topCand.heuristicScore !== undefined
      ? topCand.heuristicScore
      : topCand.score !== null && topCand.score !== undefined
        ? topCand.score
        : calculateGrnaHeuristicScore(topCand.sequence);
    const topEff = topCand.efficiency !== null && topCand.efficiency !== undefined
      ? `predicted continuous Azimuth surrogate score of ${topCand.efficiency.toFixed(3)}`
      : "ML efficiency unavailable due to incomplete 30-mer sequence context (< 4 bp 5' upstream)";
    topCandidateSummary = `Top-ranked candidate ${topCand.id} achieved a sequence heuristic suitability of ${topHeur}/100 and ${topEff}.`;
  }

  const synthesisText = executiveSummary ||
    `Objective: "${displayGoal}"\n` +
    `TargetX executed an 8-stage computational workflow combining deterministic biological sequence suitability scoring with weighted multi-model tree inference (50% LightGBM, 35% GBR, 15% Optimized Random Forest). Models output continuous Azimuth efficacy surrogates (unseen-gene leave-one-group-out Spearman r = 0.7570; held-out test r = 0.8410). Off-target risk is reported as UNASSESSED without indexed whole-genome reference alignment. ${topCandidateSummary}`;

  const splitSummary = doc.splitTextToSize(synthesisText, pageWidth - 28);
  doc.text(splitSummary, 14, y);
  y += splitSummary.length * 3.6 + 3.5;

  // 4. Ranked gRNA Candidates Table
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.text("2. RANKED gRNA CANDIDATES", 14, y);
  y += 4;

  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.2);
  doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);
  const topMlFromResults = Array.isArray(reportResults?.topByMlEnsemble)
    ? reportResults.topByMlEnsemble[0]
    : null;
  const mlStageStatusFromResults = reportResults?.scoreDistinction?.azimuthWeightedEnsemble?.status;
  const mlFailedModelsFromResults = reportResults?.scoreDistinction?.azimuthWeightedEnsemble?.failedModels
    ? Object.keys(reportResults.scoreDistinction.azimuthWeightedEnsemble.failedModels)
    : [];
  const mlComparisonSuffix =
    topMlFromResults && candidates[0] && topMlFromResults.guideName !== candidates[0].id
      ? ` Highest ML Ensemble candidate: ${topMlFromResults.guideName} (ens=${Number(topMlFromResults.ensembleScore).toFixed(3)}, Heuristic Rank #${topMlFromResults.finalRank}).`
      : "";
  const partialWarningSuffix =
    mlStageStatusFromResults === "partial"
      ? ` ML Stage Status: PARTIAL (failed/omitted models: ${mlFailedModelsFromResults.join(", ") || "subset"}).`
      : "";

  const rankingNote =
    "Ranking Rationale: Candidates are ranked primarily by Deterministic Sequence Quality Heuristic Suitability (0–100), with genomic coordinate tie-breaking. Multi-model ML ensemble continuous Azimuth efficiency surrogates (0.00–1.00) are reported alongside for cutting efficiency evaluation. DeepSpCas9* denotes independent research predictions of physical indel percentage (0–100%) in HEK293T context (Kim et al., 2019 test set verified, r=0.7861; unweighted research benchmark)." +
    mlComparisonSuffix +
    partialWarningSuffix;
  const splitRankingNote = doc.splitTextToSize(rankingNote, pageWidth - 28);
  doc.text(splitRankingNote, 14, y);
  y += splitRankingNote.length * 3.2 + 2;

  // Table Header Bar (width = 182mm, starts at 14mm, ends at 196mm)
  doc.setFillColor(zinc950[0], zinc950[1], zinc950[2]);
  doc.rect(14, y, pageWidth - 28, 6.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.0);

  // Column Headers (All columns strictly positioned within 14mm to 196mm)
  doc.text("RANK", 15.5, y + 4.5);
  doc.text("ID", 25.0, y + 4.5);
  doc.text("STRAND / LOCUS", 36.5, y + 4.5);
  doc.text("SPACER (20-nt) + PAM", 60.0, y + 4.5);
  doc.text("GC%", 108.0, y + 4.5);
  doc.text("HEURISTIC", 119.0, y + 4.5);
  doc.text("ENSEMBLE (ML)", 141.0, y + 4.5);
  doc.text("DEEPSPCAS9*", 168.0, y + 4.5);
  y += 6.5;

  // Table Rows (top 10 max, fully readable)
  if (candidates.length === 0) {
    doc.setFillColor(zinc50[0], zinc50[1], zinc50[2]);
    doc.rect(14, y, pageWidth - 28, 6.5, "F");
    doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.text("No SpCas9 PAM sites (NGG) were detected in the target sequence; zero synthetic candidates fabricated.", 18, y + 4.5);
    y += 8.5;
  } else {
    doc.setFont("courier", "normal");
    doc.setFontSize(7.0);

    candidates.slice(0, 10).forEach((cand, idx) => {
      if (idx % 2 === 0) {
        doc.setFillColor(zinc50[0], zinc50[1], zinc50[2]);
        doc.rect(14, y, pageWidth - 28, 5.5, "F");
      }

      doc.setTextColor(zinc950[0], zinc950[1], zinc950[2]);
      doc.text(`#${cand.rank}`, 15.5, y + 3.9);
      doc.text(cand.id, 25.0, y + 3.9);

      const locusDisplay = cand.start !== undefined && cand.end !== undefined
        ? `${cand.strand || "+"}[${cand.start}..${cand.end}]`
        : `${cand.strand || "+"}`;
      doc.text(locusDisplay, 36.5, y + 3.9);

      const seqDisplay = cand.sequence.length === 20
        ? `${cand.sequence} ${cand.pam || "NGG"}`
        : cand.sequence;
      doc.text(seqDisplay, 60.0, y + 3.9);

      doc.text(`${cand.gc}%`, 108.0, y + 3.9);

      // Heuristic Suitability
      const heurVal = cand.heuristicScore !== null && cand.heuristicScore !== undefined
        ? cand.heuristicScore
        : cand.score !== null && cand.score !== undefined && cand.score > 1.0
          ? cand.score
          : calculateGrnaHeuristicScore(cand.sequence);
      doc.text(`${heurVal}/100`, 119.0, y + 3.9);

      // ML Efficiency Continuous Surrogate
      doc.setFont("courier", "bold");
      const effDisplay = cand.efficiency !== null && cand.efficiency !== undefined
        ? cand.efficiency.toFixed(2)
        : "N/A";
      doc.text(effDisplay, 145.0, y + 3.9);

      // DeepSpCas9 v2 Predicted Indel % (Research Track)
      const deepDisplay = cand.deepSpCas9Score !== null && cand.deepSpCas9Score !== undefined
        ? `${cand.deepSpCas9Score.toFixed(1)}%`
        : "N/A";
      doc.text(deepDisplay, 172.0, y + 3.9);
      doc.setFont("courier", "normal");

      y += 5.5;
    });
    y += 3.5;
  }

  // 5. Feature Attribution Summary (Section 3)
  // Uses persisted TreeSHAP (50:35 LGB+GBR subset; RF 15% excluded) or persisted heuristic rules when available
  const hasPersistedTreeShap =
    shapSummary.some((s) => s.attributionType === "tree_shap") ||
    reportResults?.explainability?.attributionType === "tree_shap";
  const hasPersistedShapRows = shapSummary.length > 0;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  if (hasPersistedTreeShap) {
    doc.text("3. TREESHAP FEATURE ATTRIBUTION (LGB 50% + GBR 35%; RF 15% EXCLUDED)", 14, y);
  } else if (hasPersistedShapRows) {
    doc.text("3. EMPIRICAL SEQUENCE FEATURE ATTRIBUTION (HEURISTIC RULES — NON-SHAP)", 14, y);
  } else {
    doc.text("3. EMPIRICAL SEQUENCE FEATURE ATTRIBUTION (RULE SET 2 REFERENCE — NO SHAP)", 14, y);
  }
  y += 4;

  doc.setFillColor(zinc50[0], zinc50[1], zinc50[2]);
  doc.roundedRect(14, y, pageWidth - 28, 19, 2, 2, "F");
  doc.setDrawColor(zinc200[0], zinc200[1], zinc200[2]);
  doc.roundedRect(14, y, pageWidth - 28, 19, 2, 2, "D");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(zinc950[0], zinc950[1], zinc950[2]);

  if (hasPersistedTreeShap && hasPersistedShapRows) {
    const expCount =
      shapSummary[0]?.candidateCount ?? reportResults?.explainability?.explainedCandidateCount;
    const totalCount = reportResults?.explainability?.totalCandidateCount ?? candidates.length;
    doc.text(
      `Persisted TreeSHAP (Normalized 50:35 LGB+GBR; RF 15% Excluded${expCount ? `, ${expCount}/${totalCount} candidates` : ""}):`,
      18,
      y + 5
    );
    const top4 = shapSummary.slice(0, 4);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.1);
    top4.forEach((row, idx) => {
      const signed = row.avgShapValue >= 0 ? `+${row.avgShapValue.toFixed(4)}` : row.avgShapValue.toFixed(4);
      const colX = idx < 2 ? 18 : 112;
      const rowY = idx % 2 === 0 ? y + 10.5 : y + 15;
      doc.setTextColor(row.avgShapValue >= 0 ? tealAccent[0] : zinc600[0], row.avgShapValue >= 0 ? tealAccent[1] : zinc600[1], row.avgShapValue >= 0 ? tealAccent[2] : zinc600[2]);
      doc.text(`${signed}  ${row.featureName}`.slice(0, 44), colX, rowY);
    });
  } else if (hasPersistedTreeShap) {
    doc.text("TreeSHAP Attribution Scope (Persisted Report Metadata):", 18, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);
    const covNote =
      reportResults?.explainability?.coverageNote ||
      "TreeSHAP covers normalized LightGBM (50) + GBR (35) component; Random Forest (15%) is excluded.";
    doc.text(doc.splitTextToSize(covNote, pageWidth - 36).slice(0, 2), 18, y + 10.5);
  } else if (hasPersistedShapRows) {
    doc.text("Persisted Heuristic Feature Weights (Non-SHAP Deterministic Scoring Rules):", 18, y + 5);
    const top4 = shapSummary.slice(0, 4);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.1);
    top4.forEach((row, idx) => {
      const signed = row.avgShapValue >= 0 ? `+${row.avgShapValue.toFixed(3)}` : row.avgShapValue.toFixed(3);
      const colX = idx < 2 ? 18 : 112;
      const rowY = idx % 2 === 0 ? y + 10.5 : y + 15;
      doc.setTextColor(row.avgShapValue >= 0 ? tealAccent[0] : zinc600[0], row.avgShapValue >= 0 ? tealAccent[1] : zinc600[1], row.avgShapValue >= 0 ? tealAccent[2] : zinc600[2]);
      doc.text(`${signed}  ${row.featureName}`.slice(0, 44), colX, rowY);
    });
  } else {
    doc.text("Static Reference Feature Weights (Doench et al. Rule Set 2 — Not Candidate-Specific SHAP):", 18, y + 5);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
    doc.text("+0.142  gc_content (Reference weight: 40% - 60%)", 18, y + 10.5);
    doc.text("+0.087  position_1_guanine (Reference motif weight)", 18, y + 15);
    doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);
    doc.text("-0.031  homopolymer_run (Reference run penalty)", 112, y + 10.5);
    doc.text("-0.048  poly_T_termination (Reference Pol III drop)", 112, y + 15);
  }

  y += 21;

  doc.setFont("helvetica", "italic");
  doc.setFontSize(6.8);
  doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);
  const attrDisclosure = hasPersistedTreeShap
    ? "Methodological Disclosure: Displayed values are mean shap.TreeExplainer attributions covering ONLY the normalized LightGBM (50) + GradientBoostingRegressor (35) subset (weights 0.588 / 0.412, 85% of full ensemble). Random Forest (15% ensemble weight) is EXCLUDED, so these do NOT represent complete-ensemble or Doench et al. causal biological rates."
    : hasPersistedShapRows
      ? "Methodological Disclosure: Displayed records are deterministic heuristic sequence weights (non-SHAP) rather than Doench et al. Rule Set 2 ML coefficients or TreeExplainer SHAP game-theoretic values for the 3-model ensemble."
      : "Methodological Disclosure: Static reference coefficients are derived from Doench et al. (2016) Rule Set 2 on Azimuth knockout data when candidate-specific TreeSHAP records are absent; they do NOT represent TreeExplainer SHAP game-theoretic values or direct causal in vivo cleavage rates.";
  const splitAttrDisclosure = doc.splitTextToSize(attrDisclosure, pageWidth - 28);
  doc.text(splitAttrDisclosure, 14, y);
  y += splitAttrDisclosure.length * 3.0 + 2.5;

  // 6. Recommended Wet-Lab Validation Protocol (Section 4)
  // Dynamic top candidate IDs matching table, never hardcoded fictional TX-007/TX-003
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.text("4. RECOMMENDED WET-LAB VALIDATION PROTOCOL", 14, y);
  y += 4;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  doc.setTextColor(zinc800[0], zinc800[1], zinc800[2]);

  if (recommendations && recommendations.trim() !== "") {
    const splitRecs = doc.splitTextToSize(recommendations, pageWidth - 28);
    doc.text(splitRecs, 14, y);
    y += splitRecs.length * 3.4 + 2.5;
  } else {
    const topIds = candidates.length > 0
      ? candidates.slice(0, Math.min(2, candidates.length)).map((c) => c.id).join(" and ")
      : "N/A";
    const rec1 = candidates.length > 0
      ? `1. Proceed with top-ranked candidate(s) ${topIds} for direct in vitro cleavage confirmation.`
      : "1. No SpCas9 PAM sites detected. Evaluate alternative CRISPR nucleases (e.g. Cas12a/Cpf1 for T-rich PAMs).";
    doc.text(rec1, 14, y);
    doc.text("2. Assemble SpCas9 ribonucleoprotein (RNP) complexes using synthetic 100-nt single guide RNA (sgRNA).", 14, y + 4.2);
    doc.text("3. Validate on-target indels via targeted amplicon next-generation sequencing (NGS).", 14, y + 8.4);
    y += 11.5;
  }

  // 7. Model Generalization Protocols & Scientific Disclosures (Section 5)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.2);
  doc.setTextColor(tealAccent[0], tealAccent[1], tealAccent[2]);
  doc.text("5. MODEL GENERALIZATION & SCIENTIFIC VALIDATION PROTOCOLS", 14, y);
  y += 3.8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(zinc600[0], zinc600[1], zinc600[2]);

  const validationExplanations = [
    "• Unseen-Gene Generalization (LOGO r = 0.7570 | Spearman rho = 0.7721 | RMSE = 0.0951): Evaluated via strict 17-fold Leave-One-Gene-Out (LeaveOneGroupOut) cross-validation across all 5,310 Azimuth 2.0 guides. In each fold, all guides targeting 1 gene are completely withheld (zero gene overlap) while models train on the remaining 16 genes. Validates true de novo generalization to unseen genomic loci without target gene memorization.",
    "• Within-Gene Held-Out Benchmark (r = 0.8410): Evaluated via random 80/20 train/test guide partition (N = 1,062 held-out test guides, random_state = 42). Reflects guide sequence interpolation within familiar genetic contexts where target genes are represented in both partitions.",
    "• Continuous Surrogate Metric: Models predict continuous Azimuth cleavage surrogates (0.00–1.00; r = 0.7570 surrogate vs r = 0.4647 on raw wet-lab knockout rank), reflecting relative enzymatic efficacy rather than absolute in vivo indel percentages.",
    "• DeepSpCas9 v2 Research Track (Kim et al. 2019 test set r = 0.7861 | Spearman rho = 0.7751 | R² = 0.6097 | RMSE = 12.70%): Independent CNN architecture predicting physical indel percentage (0–100%) in HEK293T context. Serves as an unweighted research reference and does not alter production ensemble weights (50% LGB / 35% GBR / 15% RF) or candidate ranking.",
    "• Off-Target & Safety Notice: Off-target status is UNASSESSED (Genome-wide indexed reference alignment was not performed; zero synthetic off-target sites are fabricated). DeepCRISPR, CRISPR-Net, and DeepHF remain unassessed pending independent benchmarking.",
  ];

  for (const item of validationExplanations) {
    const splitItem = doc.splitTextToSize(item, pageWidth - 28);
    doc.text(splitItem, 14, y);
    y += splitItem.length * 2.8 + 1.2;
  }

  // Render footer on page 1
  renderFooter(1, 1);

  if (typeof window !== "undefined" && saveToFile) {
    const fileName = "TargetX_CRISPR_Research_Report.pdf";
    if (Capacitor.isNativePlatform()) {
      void exportPdfNative(doc, fileName, options.reportTitle || "TargetX CRISPR Report");
    } else {
      doc.save(fileName);
    }
  }

  return doc;
}

async function exportPdfNative(doc: jsPDF, fileName: string, title: string): Promise<void> {
  try {
    const dataUri = doc.output("datauristring");
    const base64Data = dataUri.includes(",") ? dataUri.split(",")[1] : dataUri;
    const writeResult = await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: Directory.Cache,
    });
    await Share.share({
      title,
      url: writeResult.uri,
      dialogTitle: "Save or Share PDF Report",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.toLowerCase().includes("cancel")) {
      console.error("[TargetX PDF Export] Native share failed:", err);
    }
  }
}
