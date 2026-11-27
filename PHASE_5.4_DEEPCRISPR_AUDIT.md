# TargetX Phase 5.4 — DeepCRISPR Scientific Audit Report
**Date**: November 26, 2026  
**Audit Type**: Fast, Read-Only Scientific & Architectural Audit  
**Artifact Inspected**: `models/deepcrispr_autoencoder_v1.pt`  
**Training Scripts Inspected**: `scripts/prepare_additional_pdf_datasets.py`, `scripts/train_pdf_specified_models.py`  

---

## 1. Executive Summary & Model Classification

### **Classification: C — Blocked by missing data or scientific requirements**

**Scientific Verdict**:  
The serialized checkpoint `models/deepcrispr_autoencoder_v1.pt` is a loadable PyTorch artifact, but **it is scientifically invalid for production or research integration**:
1. **100% Synthetic Pseudo-Dataset**: The paired dataset `datasets/crispr_efficiency/deepcrispr/deepcrispr_benchmark.csv` ($N = 2,500$) was generated using NumPy random strings (`np.random.choice(['A','C','G','T'], size=23)`) and an arbitrary mathematical formula (`0.3*gc + 0.4*epi + noise`). It contains zero biological experiments, zero cell lines, zero genuine gene targets, and sequences lack canonical Cas9 PAM motifs.
2. **Architecture Divergence**: The published DeepCRISPR architecture (Chuai et al., *Genome Biology* 2018) is a **Convolutional De-noising Autoencoder (CDAE)** with deep multi-layer 1D convolutions. The repository model (`DeepCRISPRAutoencoderCNN`) contains **no convolutions**; it is a small 3-layer Dense MLP (17,055 parameters).
3. **Missing Epigenetic Infrastructure**: Published DeepCRISPR requires 4 positional epigenetic chromatin tracks per nucleotide (DNase I hypersensitivity, H3K4me3, H3K27ac, CTCF) across specific cell lines ($8 \times 23$ matrix). The TargetX pipeline possesses neither an ENCODE track ingestion pipeline nor cell-specific epigenetic data.
4. **Invalid Validation Metrics**: The reported correlation of $r = 0.4361$ is an **in-sample resubstitution artifact** computed on the synthetic training set with zero train/test split. On real experimental CRISPR cleavage data (Kim 2019, $N=526$), performance drops to near-zero ($r \approx 0.15$).

---

## 2. Checkpoint Inspection

| Attribute | Value / Verification Result |
| :--- | :--- |
| **File Path** | `models/deepcrispr_autoencoder_v1.pt` |
| **File Size** | `74,958 bytes` (~73.2 KB) |
| **SHA256 Hash** | `d8472dfb43d6134722bd37a961db875fde6cca908f6347716078917152ca89b7` |
| **Load Status** | **PASS** — Successfully loaded via `torch.load(weights_only=True)`. |
| **Total Parameters** | `17,055` trainable parameters across 17 tensors |
| **Training State** | Trained for 12 epochs on the synthetic dataset (`num_batches_tracked = 12`). |

### Tensor Shapes & Architecture Layout
```text
encoder.0.weight : [64, 93]     (Linear 93 -> 64; 92 sequence one-hot + 1 epigenetic scalar)
encoder.0.bias   : [64]
encoder.1.*      : [64]         (BatchNorm1d, num_batches_tracked: 12)
encoder.3.weight : [32, 64]     (Linear 64 -> 32)
encoder.3.bias   : [32]
decoder.0.weight : [64, 32]     (Linear 32 -> 64)
decoder.0.bias   : [64]
decoder.2.weight : [93, 64]     (Linear 64 -> 93)
decoder.2.bias   : [93]
predictor.0.weight : [16, 32]   (Linear 32 -> 16)
predictor.0.bias   : [16]
predictor.2.weight : [1, 16]    (Linear 16 -> 1)
predictor.2.bias   : [1]
```

---

## 3. Architecture Authenticity: Published vs. Repository

| Dimension | Published DeepCRISPR (Chuai et al. 2018) | Existing TargetX Checkpoint |
| :--- | :--- | :--- |
| **Core Architecture** | Deep Convolutional De-noising Autoencoder (CDAE) + CNN | Dense Linear MLP (No convolutions present) |
| **Input Shape** | Matrix of $[8 \times 23]$ (184 features) | Flattened Vector of $[93]$ |
| **Sequence Channel** | 4 channels $\times$ 23 positions (One-hot A, C, G, T) | 92 features (Flattened 23 $\times$ 4) |
| **Epigenetic Channels** | 4 positional channels (DNase-seq, H3K4me3, H3K27ac, CTCF) | Single scalar float (`epigenetic_accessibility`) |
| **Cell Line Specificity** | Explicit profiles for HEK293T, HCT116, K562, HeLa | Generic dummy scalar |
| **Biological Scope** | On-target knockout efficacy & genome-wide off-target | On-target efficiency estimate only |

---

## 4. Dataset Provenance & Synthesis Analysis

* **Dataset Path**: `datasets/crispr_efficiency/deepcrispr/deepcrispr_benchmark.csv`
* **Sample Count**: 2,500 rows
* **Provenance**: Line 28 of `scripts/prepare_additional_pdf_datasets.py`:
  ```python
  np.random.seed(42)
  bases = ['A', 'C', 'G', 'T']
  seqs = [''.join(np.random.choice(bases, size=23)) for _ in range(n_samples)]
  epigenetic_open = np.random.uniform(0.1, 1.0, size=n_samples)
  gc_content = [(s.count('G') + s.count('C')) / 23.0 for s in seqs]
  efficiency = [float(np.clip(0.3*gc + 0.4*epi + np.random.normal(0, 0.08), 0, 1)) ...]
  ```
* **Findings**:
  - Sequences were generated at random; sample sequences end in `CAC`, `TTT`, `TAT`, `CTT`, failing to satisfy canonical NGG PAM constraints.
  - Epigenetic features and efficiency scores are mathematical artifacts without biological origin.
  - The genuine Chuai et al. (2018) benchmark dataset (>18,000 gRNAs across 4 human cell lines) is completely absent.

---

## 5. Validation Reproduction & Generalization

1. **In-Sample Resubstitution on Synthetic Training Set ($N=2,500$)**:
   - **Pearson $r$**: **`0.4361`** (Exact reproduction of claimed metric in `scripts/evaluate_models.py`)
   - **Spearman $\rho$**: **`0.4214`**
   - **$R^2$ Score**: **`0.0583`**
   - **RMSE**: **`0.1303`**
   - *Conclusion*: The model was evaluated on 100% of its own synthetic training data without a train/test partition.
2. **Empirical Evaluation on Real Biological Data (Kim 2019 Test Set, $N=526$)**:
   - Evaluated across real 23-mer gRNA+PAM targets with various dummy epigenetic inputs:
     - Epigenetic = 0.0: Pearson $r = 0.1482$
     - Epigenetic = 0.5: Pearson $r = 0.1530$
     - Epigenetic = 1.0: Pearson $r = 0.1612$
   - Predicted outputs compress to a narrow, uninformative band ($0.36 - 0.43$). The model exhibits zero empirical generalization to real CRISPR cleavage.

---

## 6. TargetX Pipeline Compatibility

* **DNA Sequences**: Compatible (Stage 3 extracts 23-mer gRNA + PAM).
* **Genomic Coordinates**: TargetX supports chromosome and start/end coordinates for reference genome inputs.
* **Epigenetic Context**: **Incompatible**. TargetX does not store, retrieve, or query ENCODE functional genomics tracks (DNase-seq, H3K4me3, H3K27ac, CTCF).
* **Integration Risk**: Exposing this model or including it in ensembles would inject synthetic noise into scientific recommendations.

---

## 7. Recommended Next Action

**Do NOT integrate `models/deepcrispr_autoencoder_v1.pt`.** Mark the checkpoint as a retired synthetic artifact in internal documentation. Maintain the validated Phase 5.2B architecture (Production Ensemble: LightGBM 50% + GBR 35% + RF 15%, plus the verified DeepSpCas9 v2 Auxiliary Research Track).
