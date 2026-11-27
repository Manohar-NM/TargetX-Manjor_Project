# TargetX Phase 5.2B — Final Acceptance Audit Report
**Date**: November 26, 2026  
**Audit Mode**: Read-Only / Non-Destructive Live Verification  
**Target**: DeepSpCas9 v2 Controlled Research Track Integration  

---

## 1. Overall Acceptance Classification

### **Classification: A — Fully Operational**

**Justification**:  
Following the restoration of the remote Aiven MySQL cloud service, end-to-end network connectivity and database persistence were conclusively verified. DNS resolution (`168.144.190.222`) and TCP port 18651 handshake succeeded. The database was verified as the genuine TargetX `defaultdb` running MySQL 8.4.11. The `deepSpCas9Score` column is confirmed present as `double NULL`, and transactional persistence testing verified exact floating-point write, numeric read-back, nullable updates, and safe rollback with zero data contamination. 

Together with the previously validated DeepSpCas9 v2 inference pipeline (12/12 integration tests passing, zero impact on production ensemble weights/ranking), clean TypeScript checks (`0 errors`), and single-page PDF generation, all Phase 5.2B acceptance criteria are 100% satisfied.

---

## 2. Requirement Verification Matrix

| Requirement Area | Specific Requirement | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| **1. Connectivity** | Hostname DNS resolution | **PASS** | `mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com` resolved to `168.144.190.222`. |
| | TCP Port 18651 handshake | **PASS** | `Test-NetConnection` succeeded (`TcpTestSucceeded: True`). |
| | TLS connection with CA certificate | **PASS** | Connected via `certs/aiven-ca.pem` over TLS (`ssl-mode=REQUIRED`). |
| **2. Database** | Database identity confirmed | **PASS** | `SELECT DATABASE()` confirmed `defaultdb` (MySQL 8.4.11). |
| | Column `grnaCandidates.deepSpCas9Score` exists | **PASS** | Verified in `INFORMATION_SCHEMA.COLUMNS`. |
| | Column numeric type is `double` and nullable | **PASS** | `DATA_TYPE: double`, `IS_NULLABLE: YES`. |
| | Existing candidate records readability | **PASS** | 1,626 existing candidates read successfully; pre-existing records safely hold `null`. |
| | Transactional persistence (write/read/rollback) | **PASS** | Wrote `40.2897`, read back `40.2897`; updated to `null`, read back `null`; transaction rolled back safely. Candidate count remained exactly 1,626. |
| **3. Model Inference** | Valid canonical 30-mer inference | **PASS** | `AAAACTGTGAGTGTGGGACCTGCTGGGGGC` yields predicted indel score `40.29%` (range 0–100%). |
| | Incomplete context handling (20-nt spacer) | **PASS** | Returns `null` (`status: "incomplete_context"`) without throwing errors. |
| | Invalid nucleotide handling (e.g. contains `'N'`) | **PASS** | Returns `null` (`status: "invalid_nucleotide"`) gracefully. |
| | Small batch inference (3 candidates) | **PASS** | Yields `[40.29%, 14.12%, 59.03%]`, all bounded in $[0, 100]\%$. |
| | Missing / unsupported input resilience | **PASS** | Failures return `null`/`N/A`; never crashes production pipeline. |
| **4. Pipeline Integrity** | Stage 4 runs DeepSpCas9 as independent track | **PASS** | `runStage4` calls `predictDeepSpCas9Scores` in parallel without altering tree ensemble. |
| | Production ensemble weights preserved | **PASS** | Exactly 50% LightGBM + 35% GBR + 15% RF (`ensembleScore = 0.50*lgb + 0.35*gbr + 0.15*rf`). |
| | DeepSpCas9 weight in production ensemble is 0% | **PASS** | DeepSpCas9 score contributes strictly 0.00% to `ensembleScore`. |
| | Candidate ranking and confidence tiers unaffected | **PASS** | Sorting strictly governed by heuristic and production ensemble; tiers unaffected. |
| | Stage 5 off-target assessment untouched | **PASS** | Unassessed for isolated sequences without synthetic locus fabrication. |
| | Auxiliary model failure tolerance | **PASS** | Subprocess exceptions or timeouts fall back to `null` while production scores compute normally. |
| **5. Frontend & PDF** | Dashboard displays `DeepSpCas9 v2 (Indel %)` | **PASS** | Column rendered in `client/src/pages/Dashboard.tsx` with dedicated tooltip and disclaimer. |
| | Missing DeepSpCas9 scores display `"N/A"` | **PASS** | Verified fallback display for null/undefined scores. |
| | Pipeline Stage 4 displays auxiliary result card | **PASS** | 3-card layout in `client/src/pages/Pipeline.tsx` (Tree Ensemble, Heuristic, DeepSpCas9 v2). |
| | UI contains scientific research track disclaimers | **PASS** | Clear disclaimer stating HEK293T indel frequency does not alter composite ranking. |
| | PDF includes `DEEPSPCAS9*` auxiliary column | **PASS** | Implemented in `client/src/lib/generatePdfReport.ts`; column fits within single-page layout (10.57mm clearance). |
| | PDF methodology disclosures cite Kim et al. (2019) | **PASS** | Section 5 cites official test metrics ($r=0.7861$, $\rho=0.7751$, $R^2=0.6097$) without conflating with Azimuth ($r=0.8410$). |

---

## 3. Database Verification Details

### Connectivity & Service Identity
* **Host**: `mysql-258ae6b7-nmmanu219-ed5c.k.aivencloud.com` -> Resolved to `168.144.190.222`
* **Port**: `18651`
* **Current Database**: `defaultdb`
* **Engine Version**: MySQL `8.4.11`
* **TLS Security**: Handshake verified using `certs/aiven-ca.pem`

### Schema Column Verification (`INFORMATION_SCHEMA.COLUMNS`)
```json
{
  "COLUMN_NAME": "deepSpCas9Score",
  "DATA_TYPE": "double",
  "COLUMN_TYPE": "double",
  "IS_NULLABLE": "YES"
}
```

### Persistence and Rollback Test
* **Pre-test Record Count**: `1,626` candidates
* **Transaction Write**: Inserted test candidate with `deepSpCas9Score = 40.2897`
* **Read-back Verification**: Returned exact score `40.2897`
* **Nullable Verification**: Updated to `NULL`; read back `null`
* **Rollback Execution**: `connection.rollback()` succeeded
* **Post-test Record Count**: `1,626` candidates (zero fabricated data persisted)

---

## 4. Software Quality & Validation Summary

* **Automated Integration Tests (`server/pipeline.deepspcas9.test.ts`)**: `12/12 passed` (42.9s)
* **TypeScript Compilation (`npm run check`)**: `0 errors`, `0 warnings`
* **Production Build (`npm run build`)**: Vite bundle succeeded
* **PDF Layout & Kerning Audit (`scripts/audit_jspdf_metrics.ts`)**: Single-page constraint satisfied (`Total Pages: 1`), right margin clearance `10.57mm`

---

## 5. Remaining Blockers

**None**. All acceptance criteria across network, database schema, transactional persistence, inference execution, pipeline isolation, and UI/PDF rendering are verified and operational.
