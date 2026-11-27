"""
TargetX — Leave-One-Gene-Out (LOGO) Unseen-Gene Validation Engine
Strict Cross-Gene Generalization Benchmark for CRISPR-Cas9 Efficiency Models.

Methodology:
1. Evaluates all 17 target genes in the Doench et al. (2016) Azimuth Rule Set 2 dataset (N=5,310).
2. In each fold, all guides targeting one specific gene are completely held out as the test partition.
   Models (Random Forest, Gradient Boosting Regressor, LightGBM) are trained exclusively on the
   remaining 16 genes.
3. Zero gene overlap between training and test sets.
4. Identical 128-dimensional biological feature representation across all models.
5. Evaluates both:
   - Task A: Continuous Azimuth surrogate target (Doench 2016 model predictions)
   - Task B: Raw biological experimental knockout rank (score_drug_gene_rank)
6. Compares the unweighted ensemble against individual constituent models on identical out-of-fold predictions.
"""

import os
import sys
import json
import warnings
import numpy as np
import pandas as pd
from scipy.stats import pearsonr, spearmanr
from sklearn.metrics import mean_squared_error, mean_absolute_error, r2_score
from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
import lightgbm as lgb

warnings.filterwarnings("ignore")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from server.ml.predict_rf import extract_features

DATASET_PATH = os.path.join(BASE_DIR, "datasets", "crispr_efficiency", "azimuth", "FC_plus_RES_withPredictions.csv")
MODELS_DIR = os.path.join(BASE_DIR, "models")
OUTPUT_JSON = os.path.join(MODELS_DIR, "logo_validation_results.json")

def run_leave_one_gene_out():
    print("=" * 84)
    print("      TARGETX LEAVE-ONE-GENE-OUT (LOGO) UNSEEN-GENE GENERALIZATION AUDIT")
    print("=" * 84)
    
    if not os.path.exists(DATASET_PATH):
        raise FileNotFoundError(f"Dataset not found at: {DATASET_PATH}")
        
    df = pd.read_csv(DATASET_PATH).dropna(subset=['30mer', 'predictions', 'score_drug_gene_rank'])
    total_samples = len(df)
    unique_genes = df['Target gene'].value_counts().index.tolist()
    
    print(f"Dataset: Doench et al. (2016) Azimuth Rule Set 2 ({total_samples} guides)")
    print(f"Target Gene Partitions: {len(unique_genes)} unique genes (Leave-One-Gene-Out Folds)\n")
    
    # 1. Feature Extraction (128-dim biological vector)
    print("[1/3] Extracting 128-dim feature representations for 5,310 guides...")
    sequences = df['30mer'].values
    X = np.vstack([extract_features(s) for s in sequences])
    y_surrogate = df['predictions'].values.astype(np.float32)
    y_experimental = df['score_drug_gene_rank'].values.astype(np.float32)
    gene_labels = df['Target gene'].values
    
    tasks = [
        ("Task A: Azimuth Surrogate Target (predictions)", y_surrogate, "surrogate"),
        ("Task B: Biological Experimental Target (score_drug_gene_rank)", y_experimental, "experimental")
    ]
    
    full_audit_results = {
        "dataset_source": "Doench et al. (2016) Azimuth Rule Set 2",
        "total_guides": total_samples,
        "unique_genes_count": len(unique_genes),
        "feature_dimension": 128,
        "validation_method": "LeaveOneGroupOut cross-validation grouped by Target gene",
        "tasks": {}
    }
    
    for task_title, y_target, task_key in tasks:
        print("\n" + "-" * 84)
        print(f"  {task_title}")
        print("-" * 84)
        
        oof_rf = np.zeros(total_samples, dtype=np.float32)
        oof_gbr = np.zeros(total_samples, dtype=np.float32)
        oof_lgb = np.zeros(total_samples, dtype=np.float32)
        oof_ens = np.zeros(total_samples, dtype=np.float32)
        
        fold_details = []
        
        for fold_idx, gene in enumerate(unique_genes):
            test_mask = (gene_labels == gene)
            train_mask = ~test_mask
            
            # Mathematical assertion: 0% gene overlap
            assert not any(gene_labels[train_mask] == gene), f"Data leakage detected in fold {gene}"
            
            X_train, y_train = X[train_mask], y_target[train_mask]
            X_test, y_test = X[test_mask], y_target[test_mask]
            
            rf = RandomForestRegressor(n_estimators=100, max_depth=12, random_state=42, n_jobs=-1)
            rf.fit(X_train, y_train)
            p_rf = rf.predict(X_test)
            
            gbr = GradientBoostingRegressor(n_estimators=100, max_depth=6, learning_rate=0.08, random_state=42)
            gbr.fit(X_train, y_train)
            p_gbr = gbr.predict(X_test)
            
            lgbm = lgb.LGBMRegressor(n_estimators=100, learning_rate=0.08, random_state=42, verbose=-1)
            lgbm.fit(X_train, y_train)
            p_lgb = lgbm.predict(X_test)
            
            p_ens = (p_rf + p_gbr + p_lgb) / 3.0
            
            oof_rf[test_mask] = p_rf
            oof_gbr[test_mask] = p_gbr
            oof_lgb[test_mask] = p_lgb
            oof_ens[test_mask] = p_ens
            
            # Compute fold metrics
            if np.std(y_test) > 1e-6 and np.std(p_ens) > 1e-6:
                r_val, _ = pearsonr(y_test, p_ens)
                rho_val, _ = spearmanr(y_test, p_ens)
                r_str = f"{r_val:.4f}"
                rho_str = f"{rho_val:.4f}"
            else:
                r_val, rho_val = np.nan, np.nan
                r_str, rho_str = "N/A", "N/A"
                
            rmse_val = float(np.sqrt(mean_squared_error(y_test, p_ens)))
            mae_val = float(mean_absolute_error(y_test, p_ens))
            r2_val = float(r2_score(y_test, p_ens))
            
            fold_details.append({
                "fold": fold_idx + 1,
                "held_out_gene": gene,
                "sample_count": int(test_mask.sum()),
                "ensemble_pearson_r": r_str,
                "ensemble_spearman_rho": rho_str,
                "ensemble_rmse": round(rmse_val, 4),
                "ensemble_mae": round(mae_val, 4),
                "ensemble_r2": round(r2_val, 4)
            })
            
            print(f"Fold {fold_idx+1:2d}/17 | Gene: {gene:8s} | N={test_mask.sum():4d} | Ens Pearson r={r_str:>7s} | Spearman rho={rho_str:>7s} | RMSE={rmse_val:.4f}")
            
        # Out-of-fold aggregate evaluation across all 5,310 guides
        models_data = [
            ("Random Forest", oof_rf),
            ("Gradient Boosting (GBR)", oof_gbr),
            ("LightGBM", oof_lgb),
            ("Multi-Model Ensemble", oof_ens)
        ]
        
        agg_metrics = []
        for name, preds in models_data:
            r, _ = pearsonr(y_target, preds)
            rho, _ = spearmanr(y_target, preds)
            mse = mean_squared_error(y_target, preds)
            rmse = np.sqrt(mse)
            mae = mean_absolute_error(y_target, preds)
            r2 = r2_score(y_target, preds)
            
            agg_metrics.append({
                "model": name,
                "pearson_r": round(float(r), 4),
                "spearman_rho": round(float(rho), 4),
                "mse": round(float(mse), 5),
                "rmse": round(float(rmse), 4),
                "mae": round(float(mae), 4),
                "r2": round(float(r2), 4)
            })
            
        print("\nAggregate Out-of-Fold (OOF) Metrics Across All 5,310 Guides:")
        print(pd.DataFrame(agg_metrics).to_string(index=False))
        
        full_audit_results["tasks"][task_key] = {
            "title": task_title,
            "folds": fold_details,
            "aggregate_oof_metrics": agg_metrics
        }
        
    os.makedirs(MODELS_DIR, exist_ok=True)
    with open(OUTPUT_JSON, "w") as f:
        json.dump(full_audit_results, f, indent=2)
    print(f"\n[TargetX LOGO] Complete audit saved to: {OUTPUT_JSON}")
    print("=" * 84)

if __name__ == "__main__":
    run_leave_one_gene_out()

