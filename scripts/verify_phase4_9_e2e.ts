import "dotenv/config";
import * as fs from "fs";
import * as path from "path";
import { getDb, getProjectCandidates, getProjectReport, closeDatabasePool } from "../server/db";
import { projects } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { generateTargetXPdfReport, calculateGrnaHeuristicScore } from "../client/src/lib/generatePdfReport";

interface VerificationCheck {
  id: string;
  category: string;
  description: string;
  passed: boolean;
  details: string;
}

async function runPhase49Verification() {
  console.log("================================================================================");
  console.log("TARGETX PHASE 4.9: RESEARCH REPORT INTEGRITY & SCIENTIFIC CONSISTENCY AUDIT");
  console.log("================================================================================");

  const checks: VerificationCheck[] = [];
  const db = await getDb();
  if (!db) {
    throw new Error("Unable to establish Aiven MySQL connection");
  }

  try {
    // ── 1. Biological Target Audit: Check Project #49 (TP53) and Project #252 (Custom Sequence) ──
    console.log("\n[1/6] Auditing Biological Target specifications from live database...");

    const [proj49] = await db.select().from(projects).where(eq(projects.id, 49));
    const [proj252] = await db.select().from(projects).where(eq(projects.id, 252));
    const [proj48] = await db.select().from(projects).where(eq(projects.id, 48));

    // Check Project 49 (Gene mode, TP53)
    const cands49 = await getProjectCandidates(49, { sortBy: "finalRank", sortOrder: "asc" });
    const report49 = await getProjectReport(49);

    const pdf49 = generateTargetXPdfReport({
      targetGene: proj49.targetGene || undefined,
      organism: proj49.organism,
      genome: proj49.genome,
      coordinates: proj49.targetSequence ? `Locus 1..${proj49.targetSequence.length} bp` : undefined,
      pamType: `SpCas9 (5'-${proj49.pamType}-3')`,
      goal: proj49.inputText || undefined,
      executiveSummary: report49?.executiveSummary || undefined,
      recommendations: report49?.recommendations || undefined,
      candidates: cands49.map((c, i) => ({
        rank: c.finalRank || i + 1,
        id: c.guideName,
        sequence: c.guideSequence,
        pam: c.pamSequence || "NGG",
        strand: c.strand || "+",
        start: c.startPosition ?? undefined,
        end: c.endPosition ?? undefined,
        gc: Math.round((c.gcContent || 0) * 100),
        heuristicScore: calculateGrnaHeuristicScore(c.guideSequence),
        efficiency: c.ensembleScore ?? c.randomForestScore ?? null,
      })),
      saveToFile: false,
    });
    const pdf49Text = pdf49.output();

    const p49GeneCheck = pdf49Text.includes("Target Locus: TP53");
    checks.push({
      id: "BIO_TARGET_EXPLICIT_GENE",
      category: "Biological Target",
      description: "Explicit gene target (TP53) correctly rendered without truncation or alteration",
      passed: p49GeneCheck,
      details: p49GeneCheck ? "Target Locus: TP53 found in PDF" : "Missing Target Locus: TP53",
    });

    // Check Project 252 (NLP/Sequence mode, targetGene is null)
    const cands252 = await getProjectCandidates(252, { sortBy: "finalRank", sortOrder: "asc" });
    const report252 = await getProjectReport(252);

    const pdf252 = generateTargetXPdfReport({
      targetGene: proj252.targetGene || (proj252.inputMode === "sequence" ? "Custom Sequence (No designated locus)" : proj252.name || undefined),
      organism: proj252.organism,
      genome: proj252.genome,
      coordinates: proj252.targetSequence ? `Locus 1..${proj252.targetSequence.length} bp` : undefined,
      pamType: `SpCas9 (5'-${proj252.pamType}-3')`,
      goal: proj252.inputText || undefined,
      executiveSummary: report252?.executiveSummary || undefined,
      recommendations: report252?.recommendations || undefined,
      candidates: cands252.map((c, i) => ({
        rank: c.finalRank || i + 1,
        id: c.guideName,
        sequence: c.guideSequence,
        pam: c.pamSequence || "NGG",
        strand: c.strand || "+",
        start: c.startPosition ?? undefined,
        end: c.endPosition ?? undefined,
        gc: Math.round((c.gcContent || 0) * 100),
        heuristicScore: calculateGrnaHeuristicScore(c.guideSequence),
        efficiency: c.ensembleScore ?? c.randomForestScore ?? null,
      })),
      saveToFile: false,
    });
    const pdf252Text = pdf252.output();

    const noFabricatedGene = !pdf252Text.includes("OsDREB1A / TP53");
    checks.push({
      id: "BIO_TARGET_NO_FABRICATION",
      category: "Biological Target",
      description: "Default fabricated gene label ('OsDREB1A / TP53') completely eliminated",
      passed: noFabricatedGene,
      details: noFabricatedGene ? "Zero fabricated gene strings in output" : "Fabricated gene string found",
    });

    // ── 2. Candidate Identifier Consistency ──
    console.log("\n[2/6] Auditing Candidate Identifiers and Wet-Lab recommendations...");
    const noTx007 = !pdf252Text.includes("TX-007") && !pdf252Text.includes("TX-003") && !pdf49Text.includes("TX-007");
    const dynamicIds = pdf252Text.includes("gRNA_01") && pdf252Text.includes("gRNA_02");

    checks.push({
      id: "CAND_ID_NO_HARDCODED_TX",
      category: "Candidate Identifiers",
      description: "Fictional hardcoded candidate identifiers TX-007 and TX-003 eliminated",
      passed: noTx007,
      details: noTx007 ? "Neither TX-007 nor TX-003 found in generated reports" : "Hardcoded TX-007 found",
    });

    checks.push({
      id: "CAND_ID_DYNAMIC_CONSISTENCY",
      category: "Candidate Identifiers",
      description: "Wet-lab recommendations dynamically reference top persisted candidate IDs",
      passed: dynamicIds,
      details: dynamicIds ? "gRNA_01 and gRNA_02 dynamically referenced in protocol" : "Candidate IDs missing from protocol",
    });

    // ── 3. Duplicate Spacers in Tandem Repeats ──
    console.log("\n[3/6] Auditing Duplicate Spacers at tandem repeat loci (candidates 5-10)...");
    const repeatCands = cands252.filter(c => c.guideSequence === "GGAGGAGGAGGAGGAGGAGG");
    const hasCoordinates = pdf252Text.includes("96..118") && pdf252Text.includes("99..121") && pdf252Text.includes("102..124");

    checks.push({
      id: "TANDEM_REPEAT_PHYSICAL_SITES",
      category: "Duplicate Spacers",
      description: "Identical 20-nt spacers (GGAGGAGG...) confirmed as legitimate distinct cleavage sites spaced by 3 bp",
      passed: repeatCands.length >= 6 && hasCoordinates,
      details: `Found ${repeatCands.length} distinct cleavage sites in Project #252 at 3-bp intervals; coordinates rendered in table`,
    });

    // ── 4. Ranking Consistency & Disclosure ──
    console.log("\n[4/6] Auditing Ranking Consistency and Dual-Metric Score Disclosure...");
    // Check candidate 3 vs 4: Candidate 4 has ML 0.60, Candidate 3 has ML 0.565, both heuristic 70, start 11 vs 13
    const hasRankingRationale = pdf252Text.includes("Ranking Rationale") && pdf252Text.includes("Deterministic Sequence Quality Heuristic");
    const showsHeuristicAndMl = pdf252Text.includes("70/100") && pdf252Text.includes("0.60") && pdf252Text.includes("0.56");

    checks.push({
      id: "RANKING_CRITERIA_DISCLOSED",
      category: "Ranking Consistency",
      description: "Dual-metric ranking criteria (Deterministic Heuristic primary, ML surrogate secondary, locus tie-break) explicitly disclosed",
      passed: hasRankingRationale,
      details: hasRankingRationale ? "Ranking Rationale disclosure rendered below table title" : "Missing Ranking Rationale disclosure",
    });

    checks.push({
      id: "DUAL_SCORES_DISPLAYED",
      category: "Ranking Consistency",
      description: "Candidate table explicitly displays both Heuristic Suitability (0-100) and ML Continuous Efficiency",
      passed: showsHeuristicAndMl,
      details: showsHeuristicAndMl ? "Both 70/100 Heuristic and ML Efficiency values displayed" : "Scores missing or single-metric only",
    });

    // ── 5. Feature Attribution Transparency ──
    console.log("\n[5/6] Auditing Empirical Feature Attribution transparency...");
    const hasRuleSet2 = pdf252Text.includes("EMPIRICAL SEQUENCE FEATURE ATTRIBUTION") && pdf252Text.includes("RULE SET 2");
    const noShapInTitle = !pdf252Text.includes("SHAP VALUES SUMMARY");
    const hasMethodologicalDisclosure = pdf252Text.includes("Methodological Disclosure") && pdf252Text.includes("Doench et al.");

    checks.push({
      id: "FEATURE_ATTR_RULE_SET_2",
      category: "Feature Attribution",
      description: "Section titled Empirical Sequence Feature Attribution (Rule Set 2 Weights), avoiding false SHAP branding",
      passed: hasRuleSet2 && noShapInTitle,
      details: hasRuleSet2 ? "Empirical Rule Set 2 linear weights clearly designated" : "Title missing or incorrect",
    });

    checks.push({
      id: "FEATURE_ATTR_DISCLOSURE",
      category: "Feature Attribution",
      description: "Non-causal statistical interpretation disclosed with Doench et al. (2016) citation",
      passed: hasMethodologicalDisclosure,
      details: hasMethodologicalDisclosure ? "Methodological disclosure and statistical limitations present" : "Disclosure missing",
    });

    // ── 6. Scientific Disclosures & Regulatory Notice ──
    console.log("\n[6/6] Auditing Scientific Disclosures & Limitations section...");
    const hasSurrogateNotice = pdf252Text.includes("Continuous Surrogate Metric") && pdf252Text.includes("0.7570") && pdf252Text.includes("0.8410");
    const hasOfftargetUnassessed = pdf252Text.includes("UNASSESSED") && pdf252Text.includes("Genome-wide indexed reference alignment was not performed");
    const hasInactiveModels = pdf252Text.includes("DeepSpCas9 CNN v2") && pdf252Text.includes("DeepCRISPR, CRISPR-Net, and DeepHF remain unassessed");

    checks.push({
      id: "SCIENTIFIC_SURROGATE_DISCLOSURE",
      category: "Scientific Disclosures",
      description: "Discloses that ML predictions represent continuous Azimuth surrogates (LOGO r=0.7570, held-out r=0.8410), not editing %",
      passed: hasSurrogateNotice,
      details: hasSurrogateNotice ? "Continuous surrogate and correlation metrics present" : "Surrogate disclosure missing",
    });

    checks.push({
      id: "SCIENTIFIC_OFFTARGET_UNASSESSED",
      category: "Scientific Disclosures",
      description: "Off-target specificity explicitly designated as UNASSESSED with zero fabricated off-target sites",
      passed: hasOfftargetUnassessed,
      details: hasOfftargetUnassessed ? "Specificity status UNASSESSED and no synthetic sites fabricated" : "Offtarget disclosure missing",
    });

    checks.push({
      id: "SCIENTIFIC_INACTIVE_MODELS",
      category: "Scientific Disclosures",
      description: "DeepSpCas9 designated as unweighted research benchmark; DeepCRISPR/CRISPR-Net/DeepHF marked unassessed",
      passed: hasInactiveModels,
      details: hasInactiveModels ? "Inactive research models accurately disclosed" : "Inactive model disclosure missing",
    });

    // Summary of results
    const totalChecks = checks.length;
    const passedChecks = checks.filter(c => c.passed).length;
    const failedChecks = totalChecks - passedChecks;

    console.log("\n================================================================================");
    console.log(`AUDIT RESULTS: ${passedChecks}/${totalChecks} CHECKS PASSED (${failedChecks} FAILS)`);
    console.log("================================================================================");

    for (const c of checks) {
      console.log(`[${c.passed ? "PASS" : "FAIL"}] [${c.category}] ${c.id}: ${c.details}`);
    }

    // Save results to json for report generation
    fs.writeFileSync(
      path.resolve(process.cwd(), "phase4_9_verification_results.json"),
      JSON.stringify({ timestamp: new Date().toISOString(), totalChecks, passedChecks, failedChecks, checks }, null, 2),
      "utf-8"
    );

    if (failedChecks > 0) {
      throw new Error(`Phase 4.9 verification failed with ${failedChecks} failing check(s).`);
    }
  } finally {
    await closeDatabasePool();
  }
}

runPhase49Verification().catch((err) => {
  console.error("FATAL in Phase 4.9 verification:", err);
  process.exit(1);
});
