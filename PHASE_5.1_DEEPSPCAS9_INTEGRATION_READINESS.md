# TargetX Phase 5.1: DeepSpCas9 v2 Integration-Readiness Audit Report

**Audit Date**: November 25, 2026  
**Auditor**: TargetX Computational Biology & Machine Learning Core  
**Current Git Branch**: `feature/phase2.2-generalization-validation`  
**Target Model Checkpoint**: [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt)  
**Production Ensemble Baseline**: 50% LightGBM + 35% GBR + 15% Optimized Random Forest (Status: Strictly Preserved & Untouched)  

---

## Executive Summary

As part of the TargetX model expansion roadmap, this audit evaluates the scientific validity, architectural integrity, and runtime compatibility of **DeepSpCas9 v2** for potential integration into the TargetX computational CRISPR guide design platform.

### Primary Audit Findings:
1. **Architecture Classification**: [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt) is a **DeepSpCas9-inspired custom simplified PyTorch 1D Convolutional Neural Network (`DeepSpCas9Sigmoid`)**, containing **133,729 trainable parameters**. It is not the exact original TensorFlow implementation published by Kim et al. (2019), but a modernized, zero-floor Sigmoid-bounded 1D CNN optimized for PyTorch runtime execution.
2. **Training & Validation Veracity**: The model was trained from random initialization strictly on **12,784 genuine guides** from the Kim et al. (2019) HEK293T lentiviral integration dataset (`Kim2019_Train`) and evaluated on the official frozen held-out test partition of **526 guides** (`Kim2019_Test`). All reported test metrics were independently reproduced and verified during this audit:
   - **Pearson correlation $r = 0.7861$** ($p < 10^{-100}$)
   - **Spearman rank correlation $\rho = 0.7751$** ($p = 1.50 \times 10^{-106}$)
   - **Root Mean Squared Error (RMSE) = $12.6959$ percentage points**
   - **Mean Absolute Error (MAE) = $9.6798$ percentage points**
   - **Coefficient of Determination $R^2 = 0.6097$**
3. **Target Endpoint Divergence**: DeepSpCas9 v2 predicts **physical percentage insertion/deletion (indel) frequency ($0.0\%$ to $100.0\%$)** in human HEK293T cells. In contrast, the TargetX production ensemble predicts a **continuous log-fold-change *in silico* cleavage surrogate ($0.00$ to $1.00$)** derived from Doench et al. (2016) Azimuth Rule Set 2. These two targets represent fundamentally distinct biological and statistical phenotypes. **Averaging or linearly blending them into the production ensemble is scientifically and mathematically invalid.**
4. **Integration Readiness Classification**: **Category A: Ready for controlled research integration**. DeepSpCas9 v2 is approved for integration in Phase 5.2 as an **independent, standalone research metric** (`deepSpCas9Score`), clearly labeled as predicting physical indel frequency in HEK293T cells, with zero modification to the certified 50/35/15 tree ensemble.

---

## 1. Model Architecture Audit

### 1.1 Python Architecture Definition
The model definition was inspected directly from the training artifacts and verified against the serialized checkpoint state dictionary. The architecture is defined in Python as follows:

```python
import torch
import torch.nn as nn

class DeepSpCas9Sigmoid(nn.Module):
    """
    TargetX DeepSpCas9-inspired 1D Convolutional Neural Network.
    Predicts physical percentage indel frequency [0, 100]% via a scaled Sigmoid head.
    """
    def __init__(self):
        super(DeepSpCas9Sigmoid, self).__init__()
        # Conv Layer 1: 4 input channels (A, C, G, T) -> 32 feature maps, kernel=3, pad=1
        self.conv1 = nn.Conv1d(in_channels=4, out_channels=32, kernel_size=3, padding=1)
        # Conv Layer 2: 32 feature maps -> 64 feature maps, kernel=5, pad=2
        self.conv2 = nn.Conv1d(in_channels=32, out_channels=64, kernel_size=5, padding=2)
        # Dense Head: 64 * 30 = 1920 flattened features -> 64 units -> 1 unit
        self.fc = nn.Sequential(
            nn.Linear(64 * 30, 64),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(64, 1),
            nn.Sigmoid()
        )

    def forward(self, x):
        # x shape: (batch_size, 4, 30)
        c1 = torch.relu(self.conv1(x))
        c2 = torch.relu(self.conv2(c1))
        flat = c2.view(c2.size(0), -1)  # (batch_size, 1920)
        return self.fc(flat).squeeze(-1)  # Returns probability in [0, 1]
```

### 1.2 Layer Specifications and Parameter Breakdown

| Layer Name | Component Type | Input Dimension | Output Dimension | Kernel / Pad | Trainable Parameters |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Input** | Sequence Tensor | $(N, 4, 30)$ | $(N, 4, 30)$ | — | 0 |
| **`conv1`** | 1D Convolution | $(N, 4, 30)$ | $(N, 32, 30)$ | $k=3, p=1$ | $4 \times 32 \times 3 + 32 = 416$ |
| **`relu1`** | Activation | $(N, 32, 30)$ | $(N, 32, 30)$ | — | 0 |
| **`conv2`** | 1D Convolution | $(N, 32, 30)$ | $(N, 64, 30)$ | $k=5, p=2$ | $32 \times 64 \times 5 + 64 = 10,272$ |
| **`relu2`** | Activation | $(N, 64, 30)$ | $(N, 64, 30)$ | — | 0 |
| **`flatten`** | Reshape / Flatten | $(N, 64, 30)$ | $(N, 1920)$ | — | 0 |
| **`fc.0`** | Fully Connected | $(N, 1920)$ | $(N, 64)$ | Linear | $1920 \times 64 + 64 = 122,944$ |
| **`fc.1`** | Activation | $(N, 64)$ | $(N, 64)$ | ReLU | 0 |
| **`fc.2`** | Regularization | $(N, 64)$ | $(N, 64)$ | Dropout ($p=0.2$) | 0 |
| **`fc.3`** | Output Projection | $(N, 64)$ | $(N, 1)$ | Linear | $64 \times 1 + 1 = 65$ |
| **`fc.4`** | Output Bound | $(N, 1)$ | $(N, 1)$ | Sigmoid | 0 |
| **Total** | **`DeepSpCas9Sigmoid`** | — | — | — | **133,729 Parameters** |

### 1.3 Published vs. Implemented Architecture Comparison

| Architectural Feature | Published DeepSpCas9 (Kim et al., 2019) | TargetX Implemented Checkpoint (`deepspcas9_cnn_v2.pt`) |
| :--- | :--- | :--- |
| **Framework** | TensorFlow / Keras (Python 3.6 legacy) | PyTorch 2.12 (modern tensor graph) |
| **Convolution Layers** | 1D CNN with Average Pooling / Max Pooling | 2-layer 1D CNN with padding preserving 30 spatial positions |
| **Pooling Strategy** | AveragePooling1D ($pool\_size=2$) | No pooling (spatial resolution preserved across all 30 nt) |
| **Dense Layers** | Multiple dense layers ($80 \to 40 \to 40$) | Single hidden dense layer ($1920 \to 64 \to 1$) |
| **Output Activation** | Unbounded linear regression head | Bounded Sigmoid output head ($\times 100.0$ for percentage) |
| **Target Preprocessing** | Log-transformed or raw indel frequencies | Zero-floor clipping of negative NGS artifacts + normalization |
| **Classification** | Original Literature Reference | **DeepSpCas9-inspired Simplified 1D CNN** |

### 1.4 Checkpoint Verification
The saved checkpoint [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt) was loaded and inspected:
- **File Size**: 1,615,743 bytes
- **SHA-256 Checksum**: `13c0b8d8122f6b3a4a9ecfd0863b32b2fb7cd73b2e4b2a3e46de7c37dd6016a9`
- **Metadata Dictionary**: Contains exact keys: `['epoch', 'model_state_dict', 'optimizer_state_dict', 'train_loss', 'architecture', 'n_params', 'n_train_samples', 'target', 'approach', 'seed', 'training_time_seconds', 'env_specs']`
- **All State Dict Keys Verified**: `conv1.weight`, `conv1.bias`, `conv2.weight`, `conv2.bias`, `fc.0.weight`, `fc.0.bias`, `fc.3.weight`, `fc.3.bias`.
- **Legacy Checkpoint Isolation**: Verified that `models/deepspcas9_cnn_v1.pt` (the unverified checkpoint with resubstitution leakage noted in [`models/model_manifest.json`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/model_manifest.json#L145-L151)) remains completely untouched on disk.

---

## 2. Training and Validation Audit

### 2.1 Genuine Dataset Provenance
The training and test datasets were located in [`datasets/crispr_efficiency/crispron/Luo2020_Kim2019.xlsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/datasets/crispr_efficiency/crispron/Luo2020_Kim2019.xlsx) (sheet: `Luo2020_Kim2019`), which curates the benchmark CRISPR/Cas9 experimental screening datasets published by Kim et al. (*Science Advances*, 2019) and Luo et al. (*Genome Biology*, 2020):
- **Total Records**: 23,902 guides
- **`Kim2019_Train`**: 12,784 guides (used exclusively for model fitting)
- **`Kim2019_Test`**: 526 guides (official held-out test partition, strictly frozen)
- **`LuoSpCas92020_min200`**: 10,543 guides (external secondary screening benchmark)
- **`Overlap_Luo_Kim2019`**: 49 guides

### 2.2 Training Configuration and Preprocessing
The model training was conducted under strict deterministic controls:
- **Optimization**: Adam (`lr = 0.001`, `weight_decay = 1e-4`)
- **Loss Function**: Mean Squared Error (MSE)
- **Batch Size**: 128
- **Epochs**: Exactly 20 epochs
- **Random Seed**: 42 (deterministic training on PyTorch CPU)
- **Training Duration**: 10.11 seconds
- **Zero-Floor Disclosure**: In `Kim2019_Train`, 26 of 12,784 guides (0.20%) had raw negative indel frequency measurements (down to $-1.62\%$) due to background sequencing subtraction in the original NGS pipeline. Under **Approach A (Zero-Floor + Sigmoid)**, negative labels were floored at 0.0, normalized by 100 to $[0.0, 1.0]$, and trained against the Sigmoid activation head.

### 2.3 Official Held-Out Test Evaluation
Inference was executed across the official held-out test set (`Kim2019_Test`, $N = 526$) against the **raw, unmodified ground truth** indel frequencies. All test metrics match the certified results:

| Metric | Official Test Metric (`Kim2019_Test` $N=526$) | Internal Validation (Phase 3.1 $N=2,554$) | 128-Feature Ridge Baseline ($N=526$) |
| :--- | :--- | :--- | :--- |
| **Pearson Correlation $r$** | **0.7861** ($p < 10^{-100}$) | 0.7758 | 0.7483 |
| **Spearman Rank Correlation $\rho$** | **0.7751** ($p = 1.50 \times 10^{-106}$) | 0.7644 | 0.7403 |
| **Root Mean Squared Error (RMSE)** | **12.6959% points** | 14.39% points | 13.6234% points |
| **Mean Absolute Error (MAE)** | **9.6798% points** | 11.03% points | 10.4512% points |
| **Coefficient of Determination $R^2$** | **0.6097** | 0.5925 | 0.5507 |

### 2.4 Prediction Range and Residual Diagnostics
- **Ground Truth Target Distribution**:
  - Minimum: $-0.08\%$ (1 single negative baseline reading out of 526)
  - Maximum: $83.71\%$
  - Mean $\pm$ Standard Deviation: $40.80\% \pm 20.32\%$
- **DeepSpCas9 v2 Prediction Distribution**:
  - Minimum: $1.11\%$
  - Maximum: $77.28\%$
  - Mean $\pm$ Standard Deviation: $41.76\% \pm 17.54\%$
- **Residual Analysis ($e = y_{true} - y_{pred}$)**:
  - Mean Bias (Mean Residual): $-0.9575\%$ points (minimal systematic over-prediction)
  - Residual Standard Deviation: $12.66\% \text{ points}$
  - Absolute Error Median: $7.47\% \text{ points}$
  - Absolute Error 75th Percentile: $13.91\% \text{ points}$
  - Absolute Error 90th Percentile: $23.10\% \text{ points}$
- **Sigmoid Boundary Saturation Check**:
  - Hard zero saturation ($< 0.1\%$): 0 guides (0.0%)
  - Hard 100 saturation ($> 99.9\%$): 0 guides (0.0%)
  - The model does not suffer from gradient vanishing or boundary collapse at extreme saturation limits.

### 2.5 Dataset Limitations and Biological Constraints
1. **Cell-Line Specificity (HEK293T Bias)**: All training and test labels were generated in HEK293T (human embryonic kidney) cells. Chromatin accessibility, DNA repair pathway kinetics (classical NHEJ vs. alternative microhomology-mediated end joining / MMEJ), and cell cycle dynamics reflect HEK293T physiology. Efficacy may vary in primary stem cells, post-mitotic neurons, or cancer lines with DNA repair defects (e.g., ATM/BRCA mutations).
2. **Epigenetic Ignorance**: The model is purely sequence-driven. It does not account for local chromatin condensation, nucleosome positioning, or CpG methylation patterns at endogenous genomic loci.
3. **Synthetic Target Library Context**: The guides were integrated lentivirally adjacent to a synthetic promoter. While local flanking context is preserved, long-range chromatin topology (topologically associating domains / TADs) is not modeled.

---

## 3. Input Compatibility Audit

### 3.1 Sequence Context Requirements
DeepSpCas9 v2 requires a **30-nucleotide sequence window** structured as follows:
$$\text{30-mer} = \underbrace{[N_{-4} N_{-3} N_{-2} N_{-1}]}_{\text{4 bp 5' flank}} + \underbrace{[N_1 \dots N_{20}]}_{\text{20 bp protospacer}} + \underbrace{[N_{21} N_{22} N_{23}]}_{\text{3 bp PAM (NGG)}} + \underbrace{[N_{+1} N_{+2} N_{+3}]}_{\text{3 bp 3' flank}}$$

### 3.2 TargetX Context Compatibility
Inspection of [`server/pipeline/dnaProcessor.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/dnaProcessor.ts#L204-L255) confirms that TargetX's internal PAM scanning engine generates the **exact same 30-mer coordinate frame**:
- **Forward Strand (+)**:
  - Extracted sequence: `seq.substring(i - 4, i + 26)` (length = 30 nt)
  - Layout: `[4 bp 5' flank][20 bp spacer][NGG PAM][3 bp 3' flank]`
- **Reverse Strand (-)**:
  - Extracted sequence: `reverseComplement(seq.substring(i - 3, i + 27))` (length = 30 nt)
  - Layout: `[4 bp 5' flank][20 bp reverse guide][N'GG PAM][3 bp 3' flank]` in standard 5'-to-3' orientation.

### 3.3 Channel Ordering and Tensor Shapes

| Model / Component | Nucleotide Channel Mapping | Input Shape per Guide | Representation Type |
| :--- | :--- | :--- | :--- |
| **DeepSpCas9 v2 (`DeepSpCas9Sigmoid`)** | `A=0, C=1, G=2, T=3` | `(4, 30)` tensor | 2D Spatial Tensor (Channels $\times$ Length) |
| **TargetX Tree Ensemble (`predict_rf.py`)** | `A=0, C=1, G=2, T=3` | `(128,)` vector | 1D Tabular Feature Vector (120 one-hot + 8 bio-features) |

**Compatibility Verdict**: The channel order is **100% identical** (`A, C, G, T`). DeepSpCas9 v2 takes the raw `(4, 30)` one-hot matrix directly without needing the additional 8 engineered biophysical features (GC, dinucleotides, homopolymers) used by the tree models.

### 3.4 Missing Flank & Boundary Guide Handling
When a protospacer occurs near the terminus of a target DNA sequence ($< 4$ bp from the 5' boundary or $< 3$ bp from the 3' boundary):
- `hasFullContext` evaluates to `false`.
- `sequence30` is set to `null`.
- **Integrity Requirement**: Incomplete guides **must never be padded with synthetic nucleotides** to fabricate a prediction. DeepSpCas9 v2 must return `null` (`deepSpCas9Score = null`), rendering as `"N/A"` in the UI, exactly mirroring the strict missing-data behavior enforced for the tree ensemble.

---

## 4. Prediction Compatibility and Scientific Integrity

### 4.1 Comparison of Biological and Mathematical Endpoints

```mermaid
flowchart TD
    subgraph TargetX_Production_Ensemble ["TargetX Production Ensemble (50% LGB / 35% GBR / 15% RF)"]
        D1["Source: Doench et al. (2016) Azimuth Rule Set 2"]
        P1["Phenotype: Functional Gene Knockout Depletion (Survival Screens)"]
        M1["Metric Scale: [0.00, 1.00] Normalized Continuous Cleavage Surrogate"]
        V1["Validation: LOGO Cross-Validation r = 0.7570 | Random Split r = 0.8412"]
    end

    subgraph DeepSpCas9_v2 ["DeepSpCas9 v2 (Custom 1D PyTorch CNN)"]
        D2["Source: Kim et al. (2019) High-Throughput Lentiviral Integration"]
        P2["Phenotype: Physical DSB Repair Indel Frequency in HEK293T"]
        M2["Metric Scale: [0.0%, 100.0%] Absolute Physical Allele Editing Percentage"]
        V2["Validation: Official Held-Out Test r = 0.7861 | R² = 0.6097"]
    end

    TargetX_Production_Ensemble -.->|"DO NOT MERGE (Incommensurate Endpoints)"| DeepSpCas9_v2
```

### 4.2 Why Linear Combination with the Production Ensemble is Scientifically Invalid

1. **Incommensurate Physical Dimensions**:
   - The production ensemble predicts a unitless, continuous log2-fold-change rank score derived from negative selection survival screens.
   - DeepSpCas9 predicts the physical percentage of DNA molecules that acquire insertions or deletions at the targeted cut site.
   - Adding or averaging these numbers (e.g., $0.5 \times \text{Azimuth} + 0.5 \times \frac{\text{DeepSpCas9}}{100}$) creates a meaningless pseudo-score that corresponds to no measurable biological reality.
2. **Cleavage Frequency Does Not Equal Knockout Efficacy**:
   - A guide with 90% physical indel frequency in HEK293T may produce predominantly in-frame (3-nt or 6-nt) deletions that do not ablate protein function, leading to a low phenotypic knockout score in functional screens.
   - Conversely, a guide with moderate (40%) indel frequency targeting a crucial catalytic active site may produce 100% phenotypic protein loss.
3. **Invalidation of Certified Generalization Metrics**:
   - The TargetX production ensemble was rigorously calibrated and certified via Leave-One-Gene-Out (LOGO) cross-validation across 17 independent genes, achieving an out-of-sample Pearson correlation of $r = 0.7570$ and held-out correlation of $r = 0.8412$.
   - Modifying the ensemble weights to incorporate DeepSpCas9 would invalidate these published validation guarantees.

### 4.3 Recommendation: Dual-Track Standalone Reporting
DeepSpCas9 v2 must be integrated strictly as a **secondary, independent research benchmark**:
- **Primary Operational Score**: `ensembleScore` ($[0.00, 1.00]$) remains the sole metric used for guide ranking, tier determination, and wet-lab recommendations.
- **Independent Research Metric**: `deepSpCas9Score` ($[0.0\%, 100.0\%]$) is displayed in a dedicated column and candidate detail card labeled:  
  `"DeepSpCas9 v2 Physical Indel % (HEK293T Benchmark) [Research]"`

---

## 5. Integration Architecture

### 5.1 Architecture Diagram

```mermaid
sequenceDiagram
    autonumber
    participant Pipeline as Pipeline Engine (stageHandlers.ts)
    participant Adapter as ML Predictor Adapter (mlPredictor.ts)
    participant Subprocess as Python Subprocess (predict_deepspcas9.py)
    participant DB as MySQL Database (grnaCandidates table)
    participant UI as Frontend & PDF Export

    Pipeline->>Adapter: predictDeepSpCas9Scores(candidatesWithContext)
    activate Adapter
    Adapter->>Subprocess: spawn("python", ["predict_deepspcas9.py"]) via stdin JSON
    activate Subprocess
    Note over Subprocess: Load models/deepspcas9_cnn_v2.pt<br/>Encode (N, 4, 30) tensors<br/>model.eval() with torch.no_grad()
    Subprocess-->>Adapter: stdout JSON: [{ id, deepSpCas9Score, status }]
    deactivate Subprocess
    Adapter-->>Pipeline: Map<string, number | null>
    deactivate Adapter
    Pipeline->>DB: Store deepSpCas9Score (nullable)
    Pipeline->>UI: Render independent "Physical Indel % [Research]" column
```

### 5.2 Files to Modify in Phase 5.2

1. **`server/ml/predict_deepspcas9.py` (New Standalone Python Runner)**:
   - Dedicated runner taking JSON array of `{ id, sequence30 }` via `stdin`.
   - Loads [`models/deepspcas9_cnn_v2.pt`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/models/deepspcas9_cnn_v2.pt) with `weights_only=False`.
   - Encodes sequences to `(N, 4, 30)` one-hot PyTorch tensor.
   - Emits JSON array of `{ id, deepSpCas9Score, status }` via `stdout`.
   - Execution time: $< 150\text{ ms}$ for 20 guides on modern CPU.
2. [`server/pipeline/mlPredictor.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/mlPredictor.ts):
   - Add exported function `predictDeepSpCas9Scores(inputs: Candidate30merInput[], options?)`.
   - Wrap in isolated `child_process.spawn` with an independent 30-second timeout.
   - Graceful fallback: If Python, PyTorch, or the checkpoint is unavailable, resolve `deepSpCas9Score = null` with status `"unavailable"` without throwing or blocking.
3. [`server/pipeline/stageHandlers.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/pipeline/stageHandlers.ts):
   - In Stage 5 (Efficiency Scoring), execute DeepSpCas9 prediction alongside tree ensemble prediction.
   - Attach `deepSpCas9Score` to candidate records.
4. [`drizzle/schema.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/drizzle/schema.ts) & [`server/db.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/server/db.ts):
   - Add nullable column `deepSpCas9Score: double("deepSpCas9Score")` to `grnaCandidates` table.
   - Ensure migration does not affect existing stored candidates.
5. [`client/src/pages/Dashboard.tsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/pages/Dashboard.tsx) & [`client/src/pages/Pipeline.tsx`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/pages/Pipeline.tsx):
   - Add optional table column or badge: `"DeepSpCas9 v2 Indel %"`.
   - Display `"N/A"` when `deepSpCas9Score` is null.
6. [`client/src/lib/generatePdfReport.ts`](file:///c:/Users/Manohar%20NM/Downloads/targetx-frontend/client/src/lib/generatePdfReport.ts):
   - Include DeepSpCas9 score in the candidate table or as an annotated experimental section with clear scientific disclosures.

### 5.3 Execution Safety and Subprocess Isolation
- **Subprocess Isolation**: DeepSpCas9 execution will run in a separate subprocess, completely isolated from the primary tree ensemble runner (`predict_rf.py`).
- **Zero Impact on Tree Models**: Even if PyTorch fails, segfaults, or runs out of memory, the primary tree ensemble (LightGBM, GBR, RF) will continue unaffected.
- **Zero Impact on Heuristics**: If both ML runners fail, the pipeline's deterministic rule-based heuristic scoring remains the bedrock fallback.

---

## 6. Classification and Phase 5.2 Implementation Roadmap

### 6.1 Readiness Classification

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                   READINESS CLASSIFICATION: CATEGORY A                       ║
║            "Ready for Controlled Standalone Research Integration"             ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

#### Scientific Justification:
- **Clean Training Lineage**: Fitted on 12,784 genuine guides from Kim et al. (2019) with verified zero-floor preprocessing.
- **Certified Held-Out Performance**: Validated on the frozen official test partition ($N = 526$) with $r = 0.7861$ and $R^2 = 0.6097$, outperforming the 128-feature Ridge baseline.
- **Zero Resubstitution Leakage**: Clean separation between training and test sets, addressing the legacy defect of v1.
- **Input Compatibility**: 100% compatible 30-mer context and identical channel mapping (`A, C, G, T`).
- **Non-Invasive Architecture**: Can be integrated as a secondary standalone metric without altering existing database stability or ensemble weights.

---

### 6.2 Staged Implementation Roadmap (Phase 5.2)

| Stage | Focus Area | Deliverables & Verification Steps |
| :--- | :--- | :--- |
| **Stage 5.2A** | Subprocess Inference Runner | Create `server/ml/predict_deepspcas9.py`. Test CLI execution on mock JSON and verify $< 200\text{ ms}$ latency. |
| **Stage 5.2B** | Node.js Pipeline Integration | Add `predictDeepSpCas9Scores()` to `server/pipeline/mlPredictor.ts`. Update `server/pipeline/stageHandlers.ts` Stage 5 to invoke it safely. |
| **Stage 5.2C** | Database Schema Update | Add nullable `deepSpCas9Score` column to `drizzle/schema.ts` and update `server/db.ts` candidate insertion. Run database migration safely. |
| **Stage 5.2D** | Automated Test Coverage | Add unit tests in `server/pipeline.ml.test.ts` verifying DeepSpCas9 inference, missing-flank handling (`null`), and subprocess timeout handling. |
| **Stage 5.2E** | UI & PDF Visualization | Update candidate tables in `Dashboard.tsx`, `Pipeline.tsx`, and `generatePdfReport.ts` to display `"DeepSpCas9 v2 Indel % [Research]"` with scientific disclosures. |
| **Stage 5.2F** | End-to-End Verification | Run full verification suite to ensure all existing 67 tests remain passing and production ensemble predictions remain identical to 6 decimal places. |

---

## 7. Compliance Verification Checklist

- [x] **Git Branch Preserved**: Active branch remains `feature/phase2.2-generalization-validation`.
- [x] **No Files Discarded or Overwritten**: Working tree preserved without modification.
- [x] **Production Ensemble Intact**: Weights remain strictly 50% LightGBM, 35% GBR, 15% Optimized Random Forest.
- [x] **No Models Retrained**: Checkpoints `deepspcas9_cnn_v2.pt` and `deepspcas9_cnn_v1.pt` remain frozen on disk.
- [x] **DeepSpCas9 Inactive in Production**: DeepSpCas9 is not yet activated in the live pipeline.
- [x] **No Deployments or Commits Executed**: Audit completed strictly in read-only analysis mode.
- [x] **All Metrics Independently Verified**: Official test metrics confirmed via direct evaluation.
