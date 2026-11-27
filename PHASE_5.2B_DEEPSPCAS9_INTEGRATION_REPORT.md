# TargetX Phase 5.2B Deliverable Report: DeepSpCas9 v2 Controlled Research Integration

**Phase Status**: COMPLETE  
**Repository Branch**: `feature/phase2.2-generalization-validation`  
**Git Status**: Working tree preserved (zero resets, stashes, discards, or commits)  
**Execution Date**: 2026-11-25  

---

## 1. Executive Summary & Verification Objectives

In Phase 5.2B, TargetX implemented the independently verified **DeepSpCas9 v2** prediction model as an **isolated, unweighted research track**. This implementation builds directly upon the Phase 5.2A reproducibility findings ($r = 0.7861, \rho = 0.7751, R^2 = 0.6097, \text{RMSE} = 12.70\%$ on the frozen Kim et al. 2019 test partition, $N = 526$).

### Strict Safety & Integrity Mandates Verified:
1. **Branch & History Preservation**: Branch remains `feature/phase2.2-generalization-validation`. No commits, merges, resets, or stashes were performed.
2. **Production Ensemble Invariance**: The production ML ensemble weights remain strictly **50% LightGBM + 35% GBR + 15% Optimized Random Forest**. DeepSpCas9 has **0.00%** contribution to `ensembleScore`.
3. **Ranking & Quality Independence**: Primary candidate ranking (`finalRank`) and confidence tiers are determined strictly by physical sequence quality heuristics and empirical tie-breakers. DeepSpCas9 predictions do not alter ranking or sorting order.
4. **Metric Segregation**:
   - Primary Ensemble Score: Continuous Azimuth knockout surrogate in $[0.00, 1.00]$.
   - DeepSpCas9 Score: Predicted physical percentage insertion/deletion (indel) frequency in $[0.0, 100.0]\%$ under HEK293T lentiviral integration conditions.
5. **Stage 5 Off-Target Integrity**: Stage 5 off-target specificity remains strictly `unassessed` for isolated sequences without indexed whole-genome reference databases. Zero synthetic off-target sites or probabilities were fabricated.
6. **Graceful Fallback & Zero Fabrication**: Guides lacking full 30-mer context ($< 4$ bp 5' upstream or $< 3$ bp 3' downstream of PAM) or containing non-canonical bases evaluate strictly to `null` / `"N/A"` without heuristic substitution.

---

## 2. Architecture & File Modifications

### A. Subprocess Runner: [`server/ml/predict_deepspcas9.py`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/ml/predict_deepspcas9.py)
- **Role**: Standalone CLI runner loading `models/deepspcas9_cnn_v2.pt`.
- **Architecture**: Exact PyTorch `DeepSpCas9Sigmoid` convolutional model:
  - Input: $(B, 4, 30)$ one-hot tensor (Channel order: $A=0, C=1, G=2, T=3$).
  - Conv1: `Conv1d(4, 32, kernel_size=3, padding=1) + ReLU`.
  - Conv2: `Conv1d(32, 64, kernel_size=5, padding=2) + ReLU`.
  - Dense: `Linear(64 * 30, 64) + ReLU + Dropout(0.2) + Linear(64, 1) + Sigmoid()`.
- **Scale**: Multiplies raw sigmoid probability by $100.0$ to output continuous indel frequency percentage $[0.0, 100.0]\%$.
- **I/O Protocol**: Accepts JSON array via stdin (`[{ id, sequence30 }]`), emits structured JSON to stdout (`{ status, model, predictions: [{ id, deepSpCas9Score, status }] }`). Stderr is reserved strictly for diagnostic logs.
- **Validation**: Strict validation of 30-nt length and canonical nucleotide alphabet (`ACGT`). Rejects degenerate or incomplete sequences with status `"incomplete_context"` or `"invalid_nucleotide"`.

### B. Node.js Predictor: [`server/pipeline/mlPredictor.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/mlPredictor.ts)
- **Exported Function**: `predictDeepSpCas9Scores(inputs, options)`
- **Execution Model**: Asynchronous, non-blocking `child_process.spawn` with stream piping.
- **Resilience**: 30-second default timeout (`timeoutMs: 30000`). If timeout, spawn failure, or runtime crash occurs, child is terminated and returns `null` scores with status `"timeout"` or `"spawn_error"` without crashing the server or parent pipeline.
- **Output Types**: `DeepSpCas9BatchResult` returning `scores: Map<string, number | null>`, `details`, `predictions`, and `summary: { total, scored, failed }`.

### C. Database & Schema Updates:
1. **Schema Definition**: [`drizzle/schema.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/drizzle/schema.ts)
   - Added column: `deepSpCas9Score: double("deepSpCas9Score")` to `grnaCandidates` table.
2. **Migration**: [`drizzle/0001_omniscient_invaders.sql`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/drizzle/0001_omniscient_invaders.sql)
   - Executed `npx drizzle-kit generate` to register SQL schema migration (`ALTER TABLE grnaCandidates ADD deepSpCas9Score double;`).
3. **Database Client**: [`server/db.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/db.ts)
   - Updated `insertGrnaCandidate` scores interface to persist `deepSpCas9Score`.

### D. Pipeline Orchestration:
1. **DNA Processor**: [`server/pipeline/dnaProcessor.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/dnaProcessor.ts)
   - Extended `ProcessedGrnaCandidate` interface with optional `deepSpCas9Score?: number | null`.
   - Initialized `deepSpCas9Score: null` on all candidates during Stage 3 PAM scanning.
2. **Stage Handlers**: [`server/pipeline/stageHandlers.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/stageHandlers.ts)
   - In Stage 4, invokes `predictDeepSpCas9Scores` in an independent `try/catch` block following multi-model ensemble inference.
   - Attaches `deepSpCas9Score` to candidates with complete 30-mer context.
   - Updates Stage 4 metadata with research benchmark summary (`averageDeepSpCas9Score`, `deepSpCas9Research` block).
   - Keeps Stage 5 off-target alignment and Stage 6 feature attribution 100% isolated.
3. **Router Schema**: [`server/routers.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/routers.ts)
   - Added `deepSpCas9Score: z.number().nullable().optional()` to candidate validation schemas.

### E. Frontend UI Integration:
1. **Dashboard**: [`client/src/pages/Dashboard.tsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/pages/Dashboard.tsx)
   - Added **Research Track Disclaimer Banner** above candidate table:
     > `Research Track: DeepSpCas9-inspired CNN v2 — Predicted HEK293T Indel Frequency (%): Validated on Kim et al. (2019) test partition (r = 0.7861). Unweighted research benchmark; does not alter production ensemble weights (50% LGB / 35% GBR / 15% RF) or candidate ranking.`
   - Added table column `DeepSpCas9 v2 (Indel %)` with purple badge styling (`bg-indigo-50 text-indigo-900 border-indigo-200`) displaying percentage scores (e.g. `64.2%`) or `"N/A"`.
   - Updated `handleExportReport` to pass `deepSpCas9Score` to PDF generator.
2. **Pipeline View**: [`client/src/pages/Pipeline.tsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/pages/Pipeline.tsx)
   - Updated Stage 4 Cutting Efficiency card with 3-column metric layout: Tree Ensemble, Quality Heuristic, and DeepSpCas9 v2 research indel %.
   - Updated `downloadReport` to pass `deepSpCas9Score` to PDF generator.

### F. PDF Report Generator: [`client/src/lib/generatePdfReport.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/lib/generatePdfReport.ts)
- Updated `PdfCandidateRow` interface with `deepSpCas9Score?: number | null`.
- Updated table columns within the 182mm available width (page margins 14mm to 196mm):
  - `RANK`: $x = 15.5\text{mm}$
  - `ID`: $x = 25.0\text{mm}$
  - `STRAND / LOCUS`: $x = 36.5\text{mm}$
  - `SPACER (20-nt) + PAM`: $x = 60.0\text{mm}$
  - `GC%`: $x = 108.0\text{mm}$
  - `HEURISTIC`: $x = 119.0\text{mm}$
  - `ENSEMBLE (ML)`: $x = 141.0\text{mm}$
  - `DEEPSPCAS9*`: $x = 168.0\text{mm}$ (Right edge $185.4\text{mm}$, leaving $>10.5\text{mm}$ margin clearance)
- Added Table Rationale note:
  > `DeepSpCas9* denotes independent research predictions of physical indel percentage (0–100%) in HEK293T context (Kim et al., 2019 test set verified, r=0.7861; unweighted research benchmark).`
- Added Section 5 validation disclosure:
  > `• DeepSpCas9 v2 Research Track (Kim et al. 2019 test set r = 0.7861 | Spearman rho = 0.7751 | R² = 0.6097 | RMSE = 12.70%): Independent CNN architecture predicting physical indel percentage (0–100%) in HEK293T context. Serves as an unweighted research reference and does not alter production ensemble weights (50% LGB / 35% GBR / 15% RF) or candidate ranking.`

---

## 3. Automated Verification & Test Results

### A. DeepSpCas9 Integration Suite: [`server/pipeline.deepspcas9.test.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline.deepspcas9.test.ts)
Executed 12 automated test scenarios covering all edge cases and failure modes:

| # | Scenario | Verification Criteria | Result |
|---|---|---|:---:|
| 1 | Valid 30-mer inference | Returns continuous indel percentage in $[0.0, 100.0]\%$ and status `"ok"` | **PASS** |
| 2 | Invalid nucleotide input | Sequence containing `'N'` or non-canonical bases returns `null` and status `"invalid_nucleotide"` | **PASS** |
| 3 | Incomplete sequence context | Sequences $< 30$ nt or $> 30$ nt return `null` and status `"incomplete_context"` | **PASS** |
| 4 | Missing checkpoint handling | Specifying nonexistent model path fails gracefully with status `"checkpoint_missing"` | **PASS** |
| 5 | Missing Python binary | Invalid executable path returns `null` with status `"spawn_error"` without crashing | **PASS** |
| 6 | Subprocess timeout handling | Subprocess exceeding timeout window terminates cleanly with status `"timeout"` | **PASS** |
| 7 | Empty / Invalid JSON batch | Empty batch returns empty array cleanly without throwing exceptions | **PASS** |
| 8 | Primary tree ensemble resilience | Random Forest & multi-model tree ensemble remains 100% operational when DeepSpCas9 fails | **PASS** |
| 9 | Ensemble weight invariance | Primary ensemble formula remains $50\% \text{LGB} + 35\% \text{GBR} + 15\% \text{RF}$; DeepSpCas9 weight is $0.0\%$ | **PASS** |
| 10 | Ranking invariance | `finalRank` and sorting order remain 100% identical regardless of DeepSpCas9 scores | **PASS** |
| 11 | Stage 5 off-target integrity | Off-target risk remains strictly `unassessed`; zero synthetic off-target sites fabricated | **PASS** |
| 12 | PDF report generation | Renders single-page PDF containing research indel % and disclosures without throwing | **PASS** |

**Summary**: 12/12 passed (15.85s execution duration).

### B. Regression Test Suites
Executed existing test suites to verify zero unintended regressions:
- [`server/report.integrity.test.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/report.integrity.test.ts): 8/8 passed
- [`server/pipeline.boundary.test.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline.boundary.test.ts): 4/4 passed
- [`server/pipeline.logo.test.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline.logo.test.ts): 6/6 passed
- [`server/pipeline.ml.test.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline.ml.test.ts): 17/17 passed
**Total Regression Tests**: 35/35 passed (24.15s execution duration).

### C. TypeScript Typecheck
Executed `npm run check` (`tsc --noEmit`):
- **Result**: `Exit code 0`. Zero type errors across frontend and backend codebases.

### D. Production Bundle Build
Executed `npm run build` (`vite build && esbuild server/_core/index.ts`):
- Vite frontend build: Transformed 7,571 modules into production assets in `dist/public/` (14.17s).
- esbuild backend build: Bundled `server/_core/index.ts` into `dist/index.js` (96.6 KB, 16ms).
- **Result**: `Exit code 0`. Production bundle compiled successfully.

### E. Exact PDF Kerning & Layout Audit
Executed [`scripts/audit_jspdf_metrics.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/scripts/audit_jspdf_metrics.ts):
- `Col 'RANK'`: $x = 15.5\text{mm}$, width $= 7.11\text{mm}$, right end $= 22.61\text{mm}$ (clear of ID at 25.0mm)
- `Col 'ID'`: $x = 25.0\text{mm}$, width $= 2.47\text{mm}$, right end $= 27.47\text{mm}$ (clear of Strand/Locus at 36.5mm)
- `Col 'STRAND / LOCUS'`: $x = 36.5\text{mm}$, width $= 20.94\text{mm}$, right end $= 57.44\text{mm}$ (clear of Spacer at 60.0mm)
- `Col 'SPACER (20-nt) + PAM'`: $x = 60.0\text{mm}$, width $= 26.18\text{mm}$, sequence end $= 95.5\text{mm}$ (clear of GC% at 108.0mm)
- `Col 'GC%'`: $x = 108.0\text{mm}$, width $= 5.90\text{mm}$, right end $= 113.90\text{mm}$ (clear of Heuristic at 119.0mm)
- `Col 'HEURISTIC'`: $x = 119.0\text{mm}$, width $= 13.26\text{mm}$, right end $= 132.26\text{mm}$ (clear of Ensemble at 141.0mm)
- `Col 'ENSEMBLE (ML)'`: $x = 141.0\text{mm}$, width $= 19.51\text{mm}$, right end $= 160.51\text{mm}$ (clear of DeepSpCas9 at 168.0mm)
- `Col 'DEEPSPCAS9*'`: $x = 168.0\text{mm}$, width $= 17.43\text{mm}$, right end $= 185.43\text{mm}$ (clear of page margin 196.0mm by $10.57\text{mm}$)
- Total Pages: Exactly 1 page. Zero visual clipping or text overlap.

---

## 4. Verification Checkpoint Sign-Off

- [x] Subprocess Python inference runner implemented and validated (`server/ml/predict_deepspcas9.py`).
- [x] Node.js child process wrapper with non-blocking execution and 30s timeout (`server/pipeline/mlPredictor.ts`).
- [x] Database schema extended with nullable `deepSpCas9Score` (`drizzle/schema.ts`, migration `0001_omniscient_invaders.sql`).
- [x] Pipeline Stage 4 executes DeepSpCas9 in independent auxiliary track (`server/pipeline/stageHandlers.ts`).
- [x] Frontend Command Dashboard displays research track banner and percentage column (`Dashboard.tsx`).
- [x] Pipeline view displays 3-column cutting efficiency metrics (`Pipeline.tsx`).
- [x] PDF report displays `DEEPSPCAS9*` column, ranking rationale, and Section 5 methodology disclosures (`generatePdfReport.ts`).
- [x] 12/12 automated integration tests passed (`server/pipeline.deepspcas9.test.ts`).
- [x] 35/35 regression tests passed (`pipeline.ml`, `pipeline.logo`, `pipeline.boundary`, `report.integrity`).
- [x] TypeScript check passed with zero errors (`npm run check`).
- [x] Production build passed cleanly (`npm run build`).
- [x] Production ensemble weights strictly preserved at 50% LightGBM + 35% GBR + 15% RF.
- [x] Zero Git commits, pushes, merges, or resets performed.
