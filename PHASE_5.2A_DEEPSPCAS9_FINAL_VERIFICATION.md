# TargetX Phase 5.2A: DeepSpCas9 v2 Final Verification Report

**Verification Date**: November 25, 2026  
**Auditor**: TargetX Computational Biology & Machine Learning Core  
**Current Git Branch**: `feature/phase2.2-generalization-validation`  
**Target Model Checkpoint**: [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt)  
**Status**: Verification Only — Zero Model Changes, Zero Ensemble Changes, Zero Activations  

---

## Executive Summary

Phase 5.2A performs the pre-implementation verification of **DeepSpCas9 v2** before any production code or database changes are introduced. This verification definitively resolves the baseline metric discrepancy identified between Phase 3.1 and Phase 5.1, re-evaluates the frozen checkpoint against the official held-out test partition, verifies the Python runtime and PyTorch dependency chain under Node.js subprocess invocation, and confirms strict separation from the off-target assessment pipeline.

### Verification Outcome:
- **Baseline Discrepancy Resolved**: The true empirical 128-feature Ridge baseline on `Kim2019_Test` ($N = 526$) is **Pearson $r = 0.6001$ ($R^2 = 0.3551$)**. The value $0.7483$ in the Phase 5.1 report was an accidental clerical transcription from an earlier Azimuth Leave-One-Gene-Out (NF2 gene fold) cross-validation table.
- **DeepSpCas9 v2 Metrics Reproduced**: Inference on the frozen checkpoint reproduced reported test metrics to four decimal places (**Pearson $r = 0.7861$, Spearman $\rho = 0.7751$, RMSE = $12.6959\%$ points, MAE = $9.6798\%$ points, $R^2 = 0.6097$**).
- **Subprocess Bridge Verified**: A prototype Node.js-to-Python subprocess bridge successfully executed inference using PyTorch `2.12.0+cpu` in 1,688 ms, correctly returning predicted indel percentages for full 30-mers and explicit `null` (`incomplete_context`) for boundary guides.
- **Pipeline Separation Confirmed**: DeepSpCas9 will operate strictly as an independent auxiliary predictor within Stage 4 (`efficiency`), with zero interference to Stage 5 (`offtarget`), zero modification to `ensembleScore`, and zero effect on candidate rankings.
- **Readiness Classification**: **A. Ready for Phase 5.2B integration**.

---

## 1. Resolution of Baseline Metric Discrepancy

### 1.1 The Discrepancy
- **Phase 5.1 Report**: Stated that the 128-feature Ridge baseline achieved Pearson $r = 0.7483$ and $R^2 = 0.5507$.
- **Phase 3.1 Training Report (`task-4589.log`)**: Recorded that the 128-feature Ridge baseline achieved Pearson $r = 0.6001$ and $R^2 = 0.3551$.

### 1.2 Forensic Investigation of Scripts and Execution Logs
1. **Source of $0.6001$**:
   - In [`scratch/train_and_evaluate_deepspcas9.py`](file:///C:/Users/Manohar%20NM/.gemini/antigravity/brain/c8d9b5c7-c7e5-44b9-98ee-d03a04f0680e/scratch/train_and_evaluate_deepspcas9.py#L233-L255), Section 7 defines the benchmark baseline:
     ```python
     X_128_tr = np.vstack([extract_128_features(s) for s in train_seqs])
     X_128_te = np.vstack([extract_128_features(s) for s in test_seqs])
     ridge = Ridge(alpha=10.0, random_state=42)
     ridge.fit(X_128_tr, y_train_raw)
     ridge_test_pred = ridge.predict(X_128_te)
     ```
   - Execution log [`task-4589.log`](file:///C:/Users/Manohar%20NM/.gemini/antigravity/brain/c8d9b5c7-c7e5-44b9-98ee-d03a04f0680e/.system_generated/tasks/task-4589.log) and conversation transcript step 4593 record the exact output:
     ```
     [7] TargetX 128-Feature Ridge Baseline on Kim2019_Test:
       Ridge Pearson r         : 0.6001
       Ridge Spearman rho      : 0.5913
       Ridge RMSE (% points)   : 16.3187% points
       Ridge MAE (% points)    : 12.7928% points
       Ridge R²                : 0.3551
     ```
   - Re-running this exact script on `Kim2019_Train` ($N=12,784$) and `Kim2019_Test` ($N=526$) reproduces:
     - `alpha = 10.0`: $r = 0.6001$, $\rho = 0.5913$, $\text{RMSE} = 16.3187\%$, $\text{MAE} = 12.7928\%$, $R^2 = 0.3551$.
2. **Source of $0.7483$**:
   - Examination of the full transcript history (step 1404) reveals an earlier validation table evaluating Leave-One-Gene-Out (LOGO) cross-validation across Azimuth Rule Set 2 genes.
   - Fold 7 for gene **NF2** (223 guides) recorded a Spearman rank correlation of $\rho = 0.7483$.
   - During compilation of the Phase 5.1 report, this value was accidentally transcribed into the baseline comparison cell instead of the authentic Kim 2019 test result.

### 1.3 Baseline Discrepancy Conclusion
- **Authentic Baseline**: The true empirical Ridge baseline performance on `Kim2019_Test` is **Pearson $r = 0.6001$, Spearman $\rho = 0.5913$, RMSE = $16.3187\%$, MAE = $12.7928\%$, $R^2 = 0.3551$**.
- **Model Advantage**: DeepSpCas9 v2 demonstrates a **massive, unambiguous advantage** over the linear sequence baseline:
  - Correlation improvement: **$+0.1860$ Pearson $r$** ($0.7861$ vs $0.6001$)
  - Rank correlation improvement: **$+0.1838$ Spearman $\rho$** ($0.7751$ vs $0.5913$)
  - Error reduction: **$-3.6228\%$ points RMSE** ($12.6959\%$ vs $16.3187\%$)
  - Explained variance gain: **$+0.2546$ $R^2$** ($0.6097$ vs $0.3551$)

---

## 2. Reproduction of DeepSpCas9 v2 Test Metrics

### 2.1 Re-evaluation Protocol
Without retraining or modifying model weights, the frozen artifact [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt) was loaded into memory and evaluated across the frozen `Kim2019_Test` partition ($N = 526$ guides) from [`datasets/crispr_efficiency/crispron/Luo2020_Kim2019.xlsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/datasets/crispr_efficiency/crispron/Luo2020_Kim2019.xlsx).

### 2.2 Input Encoding and Scaling Verification
- **Sequence Preprocessing**: Verified that each 30-mer sequence is one-hot encoded into a 2D float32 tensor of shape `(4, 30)` with canonical channel mapping:
  $$\text{Row 0} = \text{'A'}, \quad \text{Row 1} = \text{'C'}, \quad \text{Row 2} = \text{'G'}, \quad \text{Row 3} = \text{'T'}$$
- **Batch Shape**: `(526, 4, 30)` float32 tensor passed to `model.eval()`.
- **Output Scaling**: Raw forward pass probabilities in $[0.0, 1.0]$ are multiplied by $100.0$ to yield predicted percentage indel frequency in $[0.0, 100.0]\%$.
- **Evaluation Target**: Raw, unclipped ground truth indel frequencies `Indel_freq_HEK293T` (range: $-0.0784\%$ to $83.7146\%$).

### 2.3 Metric Reproduction Table

| Metric | Phase 5.1 Reported Value | Phase 5.2A Reproduced Value | Absolute Difference | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Pearson Correlation $r$** | **0.7861** | **0.786077** | $< 0.0001$ | **EXACT MATCH** |
| **Spearman Rank Correlation $\rho$** | **0.7751** | **0.775086** | $< 0.0001$ | **EXACT MATCH** |
| **Root Mean Squared Error (RMSE)** | **12.6959% points** | **12.695909% points** | $< 0.0001$ | **EXACT MATCH** |
| **Mean Absolute Error (MAE)** | **9.6798% points** | **9.679801% points** | $< 0.0001$ | **EXACT MATCH** |
| **Coefficient of Determination $R^2$** | **0.6097** | **0.609683** | $< 0.0001$ | **EXACT MATCH** |

### 2.4 Distribution Diagnostics

```
Ground Truth Target:
  Min:    -0.0784%
  Max:    83.7146%
  Mean:   40.7964%
  Std:    20.3215%

DeepSpCas9 v2 Predictions:
  Min:     1.1080%
  Max:    77.2768%
  Mean:   41.7640%
  Std:    17.5439%

Residual Distribution (e = y_true - y_pred):
  Mean:   -0.9676% points (minimal systematic bias)
  Std:    12.6590% points
  Median: -0.3265% points
```

---

## 3. Runtime Environment and Dependency Verification

### 3.1 Python Executable and Environment
- **Active System Executable**: `C:\Users\Manohar NM\AppData\Local\Microsoft\WindowsApps\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\python.exe`
- **Python Version**: `3.13.14` (64-bit Windows)
- **PyTorch Installation**: Confirmed installed at `C:\Users\Manohar NM\AppData\Local\Packages\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\LocalCache\local-packages\Python313\site-packages\torch`
- **PyTorch Version**: `2.12.0+cpu`
- **NumPy Version**: `2.4.2`
- **SciPy Version**: `1.17.1`

### 3.2 Checkpoint Loading Verification
- Checkpoint file [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt) loaded cleanly with `torch.load(..., weights_only=False)`.
- All 133,729 parameters matched the layer definitions of `DeepSpCas9Sigmoid`.
- SHA-256 verified unchanged: `13c0b8d8122f6b3a4a9ecfd0863b32b2fb7cd73b2e4b2a3e46de7c37dd6016a9`.

### 3.3 Node.js Subprocess Invocation Verification
To verify the exact subprocess mechanism intended for the Node.js backend:
1. Created prototype runner [`scratch/test_deepspcas9_runner.py`](file:///C:/Users/Manohar%20NM/.gemini/antigravity/brain/c8d9b5c7-c7e5-44b9-98ee-d03a04f0680e/scratch/test_deepspcas9_runner.py) accepting standard JSON via `stdin` and emitting JSON via `stdout`.
2. Created Node.js bridge [`scratch/test_node_deepspcas9_bridge.cjs`](file:///C:/Users/Manohar%20NM/.gemini/antigravity/brain/c8d9b5c7-c7e5-44b9-98ee-d03a04f0680e/scratch/test_node_deepspcas9_bridge.cjs) invoking Python via `child_process.spawn`.
3. Tested execution with complete and incomplete 30-mers:
   ```json
   // STDIN Input:
   [
     { "id": "gRNA_01", "sequence30": "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
     { "id": "gRNA_02", "sequence30": "TCTTGTTCCACACGTGGACAGCATAGGTGG" },
     { "id": "gRNA_03_short", "sequence30": "ATCG" }
   ]

   // STDOUT Output (Received in 1,688 ms):
   {
     "status": "success",
     "model": "deepspcas9_cnn_v2.pt",
     "predictions": [
       { "id": "gRNA_01", "deepSpCas9Score": 40.2897, "status": "ok" },
       { "id": "gRNA_02", "deepSpCas9Score": 50.0982, "status": "ok" },
       { "id": "gRNA_03_short", "deepSpCas9Score": null, "status": "incomplete_context" }
     ]
   }
   ```
4. **Platform Compatibility Finding**: On Windows, when spawning `python` via Node.js, `spawn("python.exe", ...)` or specifying `process.env.PYTHON_PATH` guarantees reliable PATH resolution across both sandboxed and host environments.

---

## 4. Pipeline Separation and Off-Target Isolation

### 4.1 Existing Pipeline Stage Architecture
Inspection of [`server/pipeline/stageHandlers.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/stageHandlers.ts#L88-L97) confirms the eight registered pipeline stages:

```
Stage 0 (index 0): ai_understanding   — AI Understanding & Input Sanitization
Stage 1 (index 1): gene_id            — Gene ID & Locus Retrieval
Stage 2 (index 2): pam_detection      — Dual-Strand SpCas9 PAM Detection
Stage 3 (index 3): grna_generation    — gRNA Candidate Generation
Stage 4 (index 4): efficiency         — On-Target Efficiency (Heuristic + Tree Ensemble)
Stage 5 (index 5): offtarget          — Off-Target Specificity & Genome Scanning
Stage 6 (index 6): explainability     — Biological Explainability & Empirical Attribution
Stage 7 (index 7): ranking            — Multi-Objective Ranking & Recommendation
```

### 4.2 Strict Protection of Stage 5 (`offtarget`)
- **Stage 5 Function**: Evaluates genome-wide off-target mismatch risk. In the standard input sequence mode, it reports:
  `"Off-target genome alignment: Not assessed (input sequence lacks indexed whole-genome reference; no synthetic sites fabricated). Specificity status: unassessed."`
- **Isolation Guarantee**: DeepSpCas9 v2 is strictly an **on-target cleavage efficiency predictor**. It possesses no genome index, no mismatch tolerance matrix, and no off-target scanning capabilities.
- **Enforcement Rule**: DeepSpCas9 **must never be introduced into Stage 5**, must not mutate `totalOfftargetSites` (remains 0), and must never alter `offTargetRisk` (remains `"unassessed"`).

### 4.3 Independent Auxiliary Task in Stage 4 (`efficiency`)
DeepSpCas9 v2 will be positioned exclusively inside Stage 4 (`efficiency`) as an independent, non-interfering secondary predictor:

```mermaid
flowchart TD
    subgraph Stage_4 ["Pipeline Stage 4: On-Target Efficiency"]
        direction TB
        Cands["Candidates with 30-mer Context (N)"]
        
        subgraph Primary_Track ["PRIMARY OPERATIONAL TRACK (Production Ensemble)"]
            TreeRunner["predict_rf.py (RF + XGBoost + LightGBM)"]
            TreeScores["ensembleScore = 50% LGB + 35% GBR + 15% RF"]
            RankEngine["Deterministic Ranking (heuristicScore + ensembleScore)"]
            TreeRunner --> TreeScores --> RankEngine
        end
        
        subgraph Auxiliary_Track ["AUXILIARY RESEARCH TRACK (DeepSpCas9 v2)"]
            DeepRunner["predict_deepspcas9.py (DeepSpCas9Sigmoid)"]
            DeepScore["deepSpCas9Score = Physical Indel % [0, 100]%"]
            DeepRunner --> DeepScore
        end
        
        Cands --> Primary_Track
        Cands --> Auxiliary_Track
        
        DeepScore -.->|"NO INFLUENCE"| RankEngine
        DeepScore -.->|"NO INFLUENCE"| TreeScores
    end

    subgraph Stage_5 ["Pipeline Stage 5: Off-Target Assessment"]
        OffTarget["Strictly UNASSESSED (Zero synthetic sites)"]
    end

    Stage_4 --> Stage_5
```

### 4.4 Non-Interference Guarantees
1. **`ensembleScore` Invariance**: The production ensemble weights remain strictly 50% LightGBM + 35% GBR + 15% RF. `deepSpCas9Score` is never averaged, added, or factored into `ensembleScore`.
2. **Ranking Invariance**: Guide ranking (`finalRank`) and confidence tiers (`confidence`) remain 100% determined by `heuristicScore` and `ensembleScore`.
3. **Graceful Null Degradation**:
   - Boundary guides lacking 30-mer context (`hasFullContext = false`): `deepSpCas9Score = null`.
   - Python subprocess timeout or PyTorch failure: `deepSpCas9Score = null`.
   - Missing predictions render as `"N/A"` in the UI without throwing errors or halting the pipeline.

---

## 5. Remaining Blockers and Risk Assessment

| Potential Risk | Severity | Mitigation Strategy |
| :--- | :--- | :--- |
| **PyTorch CPU Inference Latency** | Low | Batch inference for typical target sequences (10–30 candidates) completes in $< 200\text{ ms}$ once Python is initialized. Subprocess timeout will be set to 30,000 ms. |
| **Database Migration Safety** | Low | `deepSpCas9Score` will be added as a nullable `double` column in `drizzle/schema.ts`. Existing candidate rows remain 100% valid with `NULL`. |
| **Windows Process Execution Alias** | Low | Configure `PYTHON_PATH` in `.env` or implement platform check `process.platform === 'win32' ? 'python.exe' : 'python'`. |
| **Ensemble Metric Pollution** | Critical | Architecturally prevented by maintaining `ensembleScore` and `deepSpCas9Score` as distinct, segregated schema columns and pipeline variables. |

---

## 6. Final Readiness Classification

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                   FINAL CLASSIFICATION: CATEGORY A                           ║
║                  "Ready for Phase 5.2B Integration"                          ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

### Summary of Classification Justification:
1. The baseline discrepancy has been fully diagnosed with concrete code and log evidence: true Ridge baseline is $r = 0.6001$, confirming DeepSpCas9 v2's massive performance superiority ($r = 0.7861$).
2. All official test metrics have been reproduced to four decimal places on the frozen Kim 2019 test partition.
3. The checkpoint artifact SHA-256 checksum and layer dimensions are verified and intact.
4. Python 3.13 and PyTorch `2.12.0+cpu` are operational and successfully executed the prototype inference subprocess.
5. Strict pipeline boundaries ensure Stage 5 (`offtarget`) remains completely isolated and `ensembleScore` remains untouched.

**Proceeding to Phase 5.2B (Implementation) is authorized upon user approval.**
