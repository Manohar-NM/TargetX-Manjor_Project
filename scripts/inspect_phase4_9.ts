import "dotenv/config";
import * as db from "../server/db";
import { extractAndRankGrnaCandidates } from "../server/pipeline/dnaProcessor";

async function main() {
  console.log("=== CHECKING DATABASE CANDIDATES ===");
  // Check User 9991 and User 1 projects
  for (const userId of [9991, 1, 9981]) {
    const userProjects = await db.getUserProjects(userId);
    console.log(`User ${userId} projects:`, userProjects.projects.length);
    for (const p of userProjects.projects.slice(0, 3)) {
      console.log(`\nProject #${p.id} (${p.name}): Mode=${p.inputMode}, Gene=${p.targetGene}, Status=${p.status}`);
      const cands = await db.getProjectCandidates(p.id, { limit: 15 });
      console.log(`Found ${cands.length} candidates for Project #${p.id}:`);
      for (const c of cands) {
        console.log(`  Rank #${c.finalRank} | ID: ${c.guideName} | Seq: ${c.guideSequence} | PAM: ${c.pamSequence} | Strand: ${c.strand} | Pos: ${c.startPosition}..${c.endPosition} | RF: ${c.randomForestScore} | Ens: ${c.ensembleScore} | Heur: ${c.heuristicScore}`);
      }
    }
  }

  // Also test candidate ranking formula directly on the test sequence
  const testSeq = "ATGGAACGTTCTAGCCGTCAGGGTAAGCGGCGGGGCCGGCCCCCCAAAAGGGGGCCAGCCGCAGCTGCCGCAGCAGCCACCACCACCGCCGCGGCGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAGGAG";
  console.log("\n=== DIRECT EXTRACTION ON TEST SEQUENCE ===");
  const extracted = extractAndRankGrnaCandidates(testSeq);
  console.log(`Extracted ${extracted.length} candidates from test sequence:`);
  for (let i = 0; i < Math.min(15, extracted.length); i++) {
    const c = extracted[i];
    console.log(`  Rank #${c.finalRank} | ID: ${c.guideName} | Seq: ${c.guideSequence} | PAM: ${c.pamSequence} | Strand: ${c.strand} | Pos: ${c.startPosition}..${c.endPosition} | HeuristicScore: ${c.heuristicScore} | GC: ${c.gcContent}`);
  }

  await db.closeDatabasePool();
}

main().catch(console.error);
