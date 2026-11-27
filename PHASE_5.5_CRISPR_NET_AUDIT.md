# TargetX Phase 5.5 — CRISPR-Net Research Model Audit Report
**Date**: November 26, 2026  
**Audit Type**: Fast, Read-Only Scientific & Architectural Audit  
**Artifact Inspected**: `models/crispr_net_dnn_v1.pt`  
**Training Scripts Inspected**: `scripts/prepare_additional_pdf_datasets.py`, `scripts/train_pdf_specified_models.py`  

---

## 1. Executive Summary & Model Classification

### **Classification: C — Blocked by missing data or scientific requirements**

**Scientific Verdict**:  
The serialized checkpoint `models/crispr_net_dnn_v1.pt` is a loadable PyTorch artifact, but **it is scientifically invalid and unsuitable for off-target prediction**:
1. **100% Synthetic Training Dataset**: The paired dataset `datasets/offtarget/change_seq/change_seq_offtarget.csv` ($N = 1,200$) was generated programmatically in `scripts/prepare_additional_pdf_datasets.py` using NumPy random sequences (`np.random.choice(['A','C','G','T'], size=20)`) and an arbitrary formula ($y = \frac{1}{1 + 1.8 m} + \text{noise}$). It contains zero genuine experimental cleavage reads and zero paired on-target sgRNAs.
2. **Architecture Divergence**: The published CRISPR-Net architecture (Lin & Wong, *Bioinformatics* 2020) is a **Recurrent Convolutional Neural Network (RCNN)** combining multi-scale Inception convolutions, Bidirectional LSTM layers, and specialized pairwise sequence alignment tensors ($[N, 24, 23]$) to model mismatches and indels/bulges. The repository checkpoint (`CRISPRNetDNN`) contains **no convolutions, no Inception blocks, no LSTM, and no alignment representation**; it is a small 3-layer Dense MLP (7,361 parameters).
3. **Absence of On-Target sgRNA Pairing**: Off-target cleavage specificity is fundamentally a relative interaction between an on-target sgRNA and an off-target genomic site. The existing model only takes an isolated 20-nt sequence (80 values) and a scalar integer `mismatch_count`, making it biologically incapable of evaluating sequence homology, seed position sensitivity, or nucleotide mismatch types.
4. **Invalid Performance Metrics**: Claims in project documentation of $\text{ROC-AUC} \ge 0.9400$ or $\text{AUC} = 0.8285$ are **in-sample resubstitution artifacts** on synthetic random numbers with zero train/test split.

---

## 2. Checkpoint & Architecture Audit

| Attribute | Value / Verification Result |
| :--- | :--- |
| **File Path** | `models/crispr_net_dnn_v1.pt` |
| **File Size** | `32,653 bytes` (~31.9 KB) |
| **SHA256 Hash** | `7fe7d62a719293a8df8aae89b387958b0240a1e1a8049427e48e011bbd5a2f62` |
| **Load Status** | **PASS** — Successfully loaded via `torch.load(weights_only=True)`. |
| **Total Parameters** | `7,361` trainable parameters across 6 tensors (3 weights, 3 biases) |
| **Training State** | Gradient-updated for 12 epochs exclusively on synthetic data. |

### Tensor Shapes & Architecture Layout
```text
net.0.weight : [64, 81]    (Linear 81 -> 64; 80 one-hot features + 1 mismatch_count scalar)
net.0.bias   : [64]
net.2.weight : [32, 64]    (Linear 64 -> 32)
net.2.bias   : [32]
net.4.weight : [1, 32]     (Linear 32 -> 1)
net.4.bias   : [1]
```

### Published vs. Repository Architecture Comparison

| Architectural Dimension | Published CRISPR-Net (Lin & Wong 2020) | Existing TargetX Checkpoint |
| :--- | :--- | :--- |
| **Model Family** | Recurrent Convolutional Neural Network (RCNN) | Dense Feedforward Neural Network (MLP) |
| **Feature Extraction** | Multi-Scale Inception Convolutions | None (Fully connected Linear layers only) |
| **Sequential Modeling** | Bidirectional LSTM (BiLSTM) | None |
| **Input Tensor Shape** | Matrix of $[N, 24, 23]$ (Alignment + mismatch/bulge channels) | Vector of $[81]$ |
| **Pairwise Alignment** | Explicit sgRNA:DNA pairwise alignment | None (Only offtarget sequence in isolation) |
| **Bulge/Indel Handling** | Supports RNA bulges and DNA bulges with gaps (`-`) | Cannot represent insertions or deletions |
| **PAM Modeling** | 23-bp protospacer + PAM (`NGG`) | 20-bp protospacer only (No PAM channel) |

---

## 3. Dataset Provenance Audit

* **Training Dataset File**: `datasets/offtarget/change_seq/change_seq_offtarget.csv` ($N = 1,200$)
* **Data Origin**: Line 65 of `scripts/prepare_additional_pdf_datasets.py`:
  ```python
  np.random.seed(202)
  n_samples = 1200
  bases = ['A', 'C', 'G', 'T']
  seqs = [''.join(np.random.choice(bases, size=20)) for _ in range(n_samples)]
  mismatches = np.random.choice([0, 1, 2, 3, 4], size=n_samples, p=[0.05, 0.15, 0.35, 0.30, 0.15])
  cleavage_freq = [float(np.clip(1.0 / (1.0 + m*1.8) + np.random.normal(0, 0.05), 0, 1)) for m in mismatches]
  ```
* **Findings on Data Provenance**:
  - **Zero Experimental Cleavage Reads**: Generated purely with NumPy pseudo-random generators.
  - **No Paired On-Target sgRNA**: Contains only an isolated 20-mer sequence, meaning the network has no reference guide to compare against.
  - **Omission of Repository Assays**: Authentic GUIDE-seq (`EMX1_identifiedOfftargets.txt`) and CIRCLE-seq files exist in raw dataset subdirectories, but were completely ignored during model training.
  - **Train/Test Separation**: **0%**. Trained on 100% of the 1,200 synthetic rows with complete in-sample resubstitution.

---

## 4. Model Performance Reproduction

1. **In-Sample Evaluation on Synthetic Dataset ($N=1,200$)**:
   - **Pearson $r$**: **`0.4959`**
   - **Spearman $\rho$**: **`0.5343`**
   - **$R^2$ Score**: **`0.0089`**
   - **RMSE**: **`0.1914`**
2. **ROC-AUC Binarization Analysis**:
   - Threshold = 0.10: $\text{ROC-AUC} = 0.7436$
   - Threshold = 0.20: $\text{ROC-AUC} = 0.7594$
   - Threshold = 0.25: $\text{ROC-AUC} = 0.7829$
   - Threshold = 0.30: $\text{ROC-AUC} = 0.8154$
   - Threshold = 0.35: $\text{ROC-AUC} \approx 0.8285$ (Reproduces the claimed metric in `scripts/evaluate_models.py`)
   - Threshold = 0.50: $\text{ROC-AUC} = 0.8812$
   - *Conclusion*: The recorded metric of $\text{AUC} = 0.8285$ is purely an artifact of fitting the synthetic inverse formula on random numbers.
3. **Performance on Authentic Empirical Cleavage Data**:
   - The model cannot be evaluated on authentic off-target callsets (e.g. CIRCLE-seq or GUIDE-seq) because genuine data requires paired sgRNA alignment tensors and bulge representations, which the model's 81-feature input signature cannot accept.

---

## 5. TargetX Pipeline Compatibility & Off-Target Integrity

* **Stage 5 Off-Target Architecture**: TargetX's Stage 5 pipeline strictly enforces scientific safety: for isolated sequences without a whole-genome index, specificity is reported as `unassessed` to avoid fabricating false off-target safety assurances.
* **Compatibility Barrier**: Integrating `crispr_net_dnn_v1.pt` would violate this safety protocol by outputting arbitrary numbers derived from a model trained on random strings.
* **Genomic Integration Requirements**: True off-target prediction requires:
  1. Whole-genome alignment indexing (e.g., Cas-OFFinder / Bowtie / BWA) to identify candidate loci across chromosomes with up to 4–6 mismatches and DNA/RNA bulges.
  2. Pairwise sequence encoding tensor construction ($[N, 24, 23]$).
  3. Validated biophysical or deep learning scoring models (e.g. authentic CRISPR-Net RCNN, CFD matrix, or MIT specificity scores).

---

## 6. Recommended Next Action

**Do NOT integrate `models/crispr_net_dnn_v1.pt`.** Mark the checkpoint as a retired synthetic artifact in internal documentation. Maintain the validated Stage 5 integrity rules (`unassessed` for isolated sequences without whole-genome reference indexing) and preserve the verified Phase 5.2B production baseline.
