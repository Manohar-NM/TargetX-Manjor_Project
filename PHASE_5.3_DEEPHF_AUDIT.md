# TargetX Phase 5.3 — DeepHF Research Model Audit Report
**Date**: November 26, 2026  
**Audit Type**: Fast, Read-Only Scientific and Technical Integrity Audit  
**Artifact Inspected**: `models/deephf_cnn_attention_v1.pt`  
**Training Script Inspected**: `scripts/train_advanced_deep_models.py`  

---

## 1. Executive Summary & Model Classification

### **Classification: C — Blocked by missing data, architecture, and scientific requirements**

**Core Scientific Verdict**:  
The serialized checkpoint `models/deephf_cnn_attention_v1.pt` is a valid, trained PyTorch neural network. However, **it is NOT an authentic DeepHF model**:
1. **Missing DeepHF Dataset**: The authentic Wang et al. (Nature Communications 2019) DeepHF dataset (>50,000 gRNAs across WT-SpCas9, eSpCas9(1.1), and SpCas9-HF1) is **completely absent** from the repository.
2. **Trained on Synthetic Azimuth Model Predictions**: The checkpoint was trained on `datasets/crispr_efficiency/azimuth/FC_plus_RES_withPredictions.csv` ($N = 5,310$). Specifically, it was trained against the `predictions` column—the **synthetic output of the 2016 Azimuth GBDT model**—rather than genuine experimental measurements.
3. **Architecture Divergence**: The model implements a custom 1D CNN + Multi-Head Self-Attention network (`DeepHFConvAttentionNet`), not the recurrent BiLSTM architecture published by Wang et al.
4. **Severe Generalization Deficit**: While reproducing the reported $R^2 = 0.7302$ when predicting Azimuth model outputs on a random split, its correlation collapses to **$r = 0.6192$ ($R^2 = 0.3515$)** against true Doench 2016 experimental rank, and **$r = 0.6045$ ($R^2 = 0.1029$)** on the held-out Kim 2019 test partition ($N = 526$).
5. **No HiFi Cas9 Capability**: The model cannot predict high-fidelity Cas9 variant selectivity, which is the foundational scientific purpose of DeepHF.

---

## 2. Checkpoint Inspection

| Attribute | Value / Verification Result |
| :--- | :--- |
| **File Path** | `models/deephf_cnn_attention_v1.pt` |
| **File Size** | `4,442,747 bytes` (~4.24 MB) |
| **SHA256 Hash** | `6c1778ff2be91f990c2013466c7b42691d6ecd55dcec25ebf84736b20aede63d` |
| **Load Status** | **PASS** — Successfully deserialized via `torch.load(weights_only=True)`. |
| **Total Parameter Count** | `1,099,073` trainable parameters (~1.1M params) |
| **Initialization State** | **Trained Weights** — `num_batches_tracked = 1005` (15 epochs $\times$ 67 batches/epoch); non-zero BatchNorm running means/variances. |

### Tensor Shapes & Architecture Layout
```text
conv1.weight              : [64, 4, 3]
conv1.bias                : [64]
bn1 (weight, bias, stats) : [64], num_batches_tracked: 1005
conv2.weight              : [128, 64, 5]
conv2.bias                : [128]
bn2 (weight, bias, stats) : [128], num_batches_tracked: 1005
attention.in_proj_weight  : [384, 128]  (Query, Key, Value for embed_dim=128)
attention.in_proj_bias    : [384]
attention.out_proj.weight : [128, 128]
attention.out_proj.bias   : [128]
fc.0.weight               : [256, 3840] (128 channels * 30 sequence positions)
fc.0.bias                 : [256]
fc.3.weight               : [64, 256]
fc.3.bias                 : [64]
fc.5.weight               : [1, 64]
fc.5.bias                 : [1]
```

---

## 3. Implementation & Architecture Analysis

### Architectural Specifications
* **Class Definition**: `DeepHFConvAttentionNet(nn.Module)` in `scripts/train_advanced_deep_models.py`.
* **Feature Extraction**:
  1. `Conv1d(4 -> 64, kernel_size=3, padding=1)` + `BatchNorm1d` + `ReLU`
  2. `Conv1d(64 -> 128, kernel_size=5, padding=2)` + `BatchNorm1d` + `ReLU`
  3. `MultiheadAttention(embed_dim=128, num_heads=4, batch_first=True)`
* **MLP Classification / Regression Head**:
  - Flattening: $128 \times 30 = 3,840$ features
  - `Linear(3840 -> 256)` + `ReLU` + `Dropout(0.2)`
  - `Linear(256 -> 64)` + `ReLU`
  - `Linear(64 -> 1)` + `Sigmoid()`
* **Input Representation**: One-hot matrix of shape `[batch, 4, 30]` ($A=0, C=1, G=2, T=3$; non-canonical characters padded with zeros).
* **Biological Context**: 30-mer nucleotide sequence (4 nt 5' flank + 20 nt spacer + 3 nt PAM + 3 nt 3' flank).
* **Prediction Unit**: Scalar in range `[0.0, 1.0]` (constrained by final `Sigmoid`).
* **Inference Script**: **None**. No active script exists in `server/ml/` for this model.

---

## 4. Dataset Provenance & Biological Ground Truth

### Genuine DeepHF vs. TargetX Repository Reality

| Dimension | Published DeepHF (Wang et al. 2019) | Existing TargetX Implementation |
| :--- | :--- | :--- |
| **Publication** | *Nature Communications* 10:4284 (2019) | Custom script `train_advanced_deep_models.py` |
| **Primary Dataset** | $>50,000$ synthetic gRNAs in HEK293T | Doench et al. 2016 Azimuth ($N = 5,310$) |
| **Repository Presence** | **Missing** | Present at `datasets/crispr_efficiency/azimuth/` |
| **Target Variable** | Experimental indel frequency via NGS | **`predictions` column** (Azimuth GBDT model output) |
| **Data Nature** | Genuine experimental measurements | **Synthetic surrogate predictions** |
| **Target Enpoints** | WT-SpCas9, eSpCas9(1.1), SpCas9-HF1 | Normalized Azimuth knockout efficacy |
| **Train/Test Splitting** | Independent held-out sets & libraries | Random 80/20 split (`random_state=42`, no gene grouping) |
| **Data Leakage** | Minimized across distinct target sites | **High**: Guides targeting the same genes present in both train & test |

---

## 5. Empirical Performance & Validation Reproduction

### Reproduction of Reported Metrics
Using the saved checkpoint `models/deephf_cnn_attention_v1.pt`:

#### 1. Evaluation Against Target Variable (`predictions` column, Random 20% Split, N=1,062)
* **$R^2$ Score**: **`0.7302`** (Exact match to `models/model_manifest.json` line 121 and `PRD.md`)
* **RMSE**: **`0.0760`** (Exact match to manifest)
* **Pearson $r$**: **`0.8677`**
* **Spearman $\rho$**: **`0.8541`**
* *Conclusion*: The model successfully learned to approximate the Azimuth 2.0 model's synthetic predictions.

#### 2. Evaluation Against Genuine Biological Ground Truth (`score_drug_gene_rank`, N=1,062)
* **$R^2$ Score**: **`0.3515`** (Collapses by 52%)
* **RMSE**: **`0.2357`** (Worsens by $3.1\times$)
* **Pearson $r$**: **`0.6192`**
* **Spearman $\rho$**: **`0.6090`**
* *Conclusion*: Approximating another model's predictions degrades true empirical accuracy compared to direct biological modeling.

#### 3. Independent Cross-Platform Test on Frozen Kim 2019 Test Partition (N=526)
* **Pearson $r$**: **`0.6045`** (vs. DeepSpCas9 v2: **`0.7861`**)
* **Spearman $\rho$**: **`0.5903`** (vs. DeepSpCas9 v2: **`0.7751`**)
* **Scaled RMSE (0–100%)**: **`19.2474%`** (vs. DeepSpCas9 v2: **`12.6959%`**)
* **Scaled $R^2$**: **`0.1029`** (vs. DeepSpCas9 v2: **`0.6097`**)
* *Conclusion*: DeepHF v1 does not generalize well to independent empirical SpCas9 cleavage data.

---

## 6. TargetX Pipeline Compatibility & Scientific Integrity

1. **Input Feasibility**: The TargetX pipeline extracts 30-mers at Stage 3, satisfying the model's tensor shape `[batch, 4, 30]`.
2. **Redundancy with Production Ensemble**: Because this model was trained to predict Azimuth 2.0 scores, it is redundant with our existing production ensemble (LightGBM 50%, GBR 35%, RF 15%), which already achieves held-out $r = 0.8410$ and LOGO $r = 0.7570$ directly on Azimuth features.
3. **Scientific Misrepresentation Risk**: Presenting this checkpoint as "DeepHF" in user-facing reports or UI would be scientifically inaccurate because:
   - It was neither trained on the DeepHF dataset nor does it use the DeepHF architecture.
   - It cannot provide predictions for high-fidelity variants (eSpCas9 or SpCas9-HF1).
   - Marketing claims of an ensemble correlation of $r = 0.9782$ involving this model are unsupported by empirical data.

---

## 7. Recommended Next Actions

1. **Do NOT Integrate `models/deephf_cnn_attention_v1.pt`**: Keep it dormant and excluded from the production pipeline and user-facing research tracks.
2. **Procure Genuine DeepHF Benchmark Dataset**:
   - Acquire the genuine Wang et al. (2019) Supplementary Data containing experimental indel rates for WT-SpCas9, eSpCas9(1.1), and SpCas9-HF1 (>50,000 gRNAs).
3. **Train an Authentic High-Fidelity Architecture**:
   - If high-fidelity Cas9 scoring is desired in TargetX Phase 6, train a dedicated multi-output model on genuine Wang et al. data with distinct heads for WT vs. eSpCas9 vs. SpCas9-HF1.
4. **Preserve Current Production Baseline**: Maintain the audited Phase 5.2B architecture (Production Ensemble + DeepSpCas9 v2 Research Track).
