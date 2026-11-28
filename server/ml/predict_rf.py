#!/usr/bin/env python3
"""
TargetX — Multi-Model On-Target Efficiency Inference Runner
Phase 2.4: Weighted Multi-Model ML Inference Adapter (50% LightGBM, 35% GBR, 15% Opt RF)

Loads and executes batch inference for verified models sharing the 128-dim
biological feature encoder trained on Doench et al. (2016) Azimuth Rule Set 2:
1. Optimized Random Forest (models/random_forest_efficiency_v1.joblib)
2. Gradient Boosting Regressor (models/xgboost_efficiency_v1.joblib)
3. LightGBM (models/lightgbm_efficiency_v1.joblib)

Input: JSON via stdin:
[
  { "id": "gRNA_01", "sequence30": "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" }
]

Output: JSON via stdout:
{
  "status": "success",
  "model": "random_forest_efficiency_v1.joblib",
  "models": {
    "randomForest": "random_forest_efficiency_v1.joblib",
    "xgboost": "xgboost_efficiency_v1.joblib",
    "lightgbm": "lightgbm_efficiency_v1.joblib"
  },
  "predictions": [
    {
      "id": "gRNA_01",
      "randomForestScore": 0.458076,
      "xgboostScore": 0.485124,
      "lightgbmScore": 0.462310,
      "ensembleScore": 0.468503,
      "status": "ok"
    }
  ]
}
"""

import sys
import os
import json
import warnings

try:
    import numpy as np
except ImportError as np_err:
    np = None
    _NUMPY_IMPORT_ERROR = str(np_err)
else:
    _NUMPY_IMPORT_ERROR = None

# Suppress sklearn feature names warnings for models fitted with feature names
warnings.filterwarnings("ignore", category=UserWarning)

# Resolve base directories
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_ENV_PROJECT_ROOT = os.environ.get("PROJECT_ROOT", "").strip()
PROJECT_ROOT = (
    _ENV_PROJECT_ROOT
    if _ENV_PROJECT_ROOT and os.path.isdir(os.path.join(_ENV_PROJECT_ROOT, "models"))
    else os.path.dirname(os.path.dirname(SCRIPT_DIR))
)
MODELS_DIR = os.path.join(PROJECT_ROOT, "models")

RF_MODEL_PATH = os.path.join(MODELS_DIR, "random_forest_efficiency_v1.joblib")
XGB_MODEL_PATH = os.path.join(MODELS_DIR, "xgboost_efficiency_v1.joblib")
LGB_MODEL_PATH = os.path.join(MODELS_DIR, "lightgbm_efficiency_v1.joblib")

CANONICAL_BASES = set("ACGT")

def calculate_gc(seq):
    seq = seq.upper()
    g = seq.count('G')
    c = seq.count('C')
    return (g + c) / len(seq) if seq else 0.0

def extract_features(sequence):
    """
    Exact reference feature encoder from scripts/build_models.py (128 features):
    - 0-119: 30 positions x 4-channel one-hot (A, C, G, T)
    - 120: Overall GC content of the 30-mer (normalized by 30)
    - 121-126: Normalized counts of 6 dinucleotides ('AA', 'TT', 'GG', 'CC', 'AT', 'GC')
               using Python non-overlapping str.count() semantics normalized by 29
    - 127: Maximum consecutive identical nucleotide run length
    """
    seq = sequence.upper()[:30].ljust(30, 'N')
    nuc_map = {'A': [1, 0, 0, 0], 'C': [0, 1, 0, 0], 'G': [0, 0, 1, 0], 'T': [0, 0, 0, 1]}
    one_hot = []
    for char in seq:
        one_hot.extend(nuc_map.get(char, [0, 0, 0, 0]))

    gc_content = calculate_gc(seq)

    dinucs = ['AA', 'TT', 'GG', 'CC', 'AT', 'GC']
    dinuc_counts = [seq.count(d) / max(1, len(seq) - 1) for d in dinucs]

    max_run = 1
    curr = 1
    for i in range(1, len(seq)):
        if seq[i] == seq[i - 1]:
            curr += 1
            max_run = max(max_run, curr)
        else:
            curr = 1

    return np.array(one_hot + [gc_content] + dinuc_counts + [max_run], dtype=np.float32)

def validate_30mer(seq):
    """Validates that sequence is strictly a 30-nt canonical DNA sequence."""
    if not isinstance(seq, str):
        return False, "sequence_not_string"
    s = seq.strip().upper()
    if len(s) != 30:
        return False, f"invalid_length_{len(s)}_expected_30"
    invalid_chars = set(s) - CANONICAL_BASES
    if invalid_chars:
        return False, f"invalid_bases_{''.join(sorted(invalid_chars))}"
    return True, s

def load_models(models_dir=None):
    """Loads all compatible 128-feature models with explicit failure reporting."""
    import joblib

    base_dir = models_dir or os.environ.get("TARGETX_MODELS_DIR") or MODELS_DIR
    specs = [
        ("randomForest", "random_forest_efficiency_v1.joblib"),
        ("xgboost", "xgboost_efficiency_v1.joblib"),
        ("lightgbm", "lightgbm_efficiency_v1.joblib"),
    ]

    models = {}
    model_names = {}
    failed_models = {}

    for key, filename in specs:
        model_path = os.path.join(base_dir, filename)
        if not os.path.exists(model_path):
            failed_models[key] = f"missing_model_file: {model_path}"
            continue
        try:
            model_obj = joblib.load(model_path)
            n_features = getattr(model_obj, "n_features_in_", None)
            if n_features != 128:
                failed_models[key] = f"incompatible_feature_count: expected 128, got {n_features}"
                continue
            models[key] = model_obj
            model_names[key] = filename
        except Exception as load_err:
            failed_models[key] = f"load_error: {str(load_err)}"

    return models, model_names, failed_models

def main():
    try:
        if _NUMPY_IMPORT_ERROR is not None:
            raise ImportError(f"NumPy runtime unavailable: {_NUMPY_IMPORT_ERROR}")

        models_dir_override = None
        if len(sys.argv) > 1:
            for idx_arg in range(1, len(sys.argv)):
                if sys.argv[idx_arg] == "--models-dir" and idx_arg + 1 < len(sys.argv):
                    models_dir_override = sys.argv[idx_arg + 1]

        raw_input = sys.stdin.read()
        if not raw_input or not raw_input.strip():
            print(json.dumps({
                "status": "error",
                "message": "empty_input_payload",
                "failedModels": {},
                "predictions": []
            }))
            sys.exit(1)

        payload = json.loads(raw_input)
        if not isinstance(payload, list):
            print(json.dumps({
                "status": "error",
                "message": "payload_must_be_list",
                "failedModels": {},
                "predictions": []
            }))
            sys.exit(1)

        models, model_names, failed_models = load_models(models_dir_override)
        if not models:
            base_dir = models_dir_override or os.environ.get("TARGETX_MODELS_DIR") or MODELS_DIR
            fallback_preds = [
                {
                    "id": item.get("id", f"candidate_{idx}") if isinstance(item, dict) else f"candidate_{idx}",
                    "randomForestScore": None,
                    "xgboostScore": None,
                    "lightgbmScore": None,
                    "ensembleScore": None,
                    "status": "no_models_loaded",
                }
                for idx, item in enumerate(payload)
            ]
            print(json.dumps({
                "status": "error",
                "model": "random_forest_efficiency_v1.joblib",
                "models": model_names,
                "failedModels": failed_models,
                "message": f"no_compatible_models_loaded from {base_dir}",
                "predictions": fallback_preds,
            }))
            sys.exit(1)

        results = []
        valid_indices = []
        feature_list = []

        for idx, item in enumerate(payload):
            cand_id = item.get("id", f"candidate_{idx}")
            seq_raw = item.get("sequence30")

            if not seq_raw:
                results.append({
                    "id": cand_id,
                    "randomForestScore": None,
                    "xgboostScore": None,
                    "lightgbmScore": None,
                    "ensembleScore": None,
                    "status": "missing_sequence"
                })
                continue

            is_valid, validated_seq = validate_30mer(seq_raw)
            if not is_valid:
                results.append({
                    "id": cand_id,
                    "randomForestScore": None,
                    "xgboostScore": None,
                    "lightgbmScore": None,
                    "ensembleScore": None,
                    "status": validated_seq
                })
                continue

            feat = extract_features(validated_seq)
            valid_indices.append(len(results))
            feature_list.append(feat)
            results.append({
                "id": cand_id,
                "randomForestScore": None,
                "xgboostScore": None,
                "lightgbmScore": None,
                "ensembleScore": None,
                "status": "pending"
            })

        # Run batch predictions across all loaded models
        had_valid_inputs = len(feature_list) > 0
        had_unexpected_null = False
        if feature_list:
            X_batch = np.vstack(feature_list)

            preds_by_model = {}
            for m_key, m_obj in models.items():
                try:
                    preds_by_model[m_key] = m_obj.predict(X_batch)
                except Exception as pred_err:
                    preds_by_model[m_key] = None
                    failed_models[m_key] = f"predict_error: {str(pred_err)}"
                    model_names.pop(m_key, None)

            for i, result_idx in enumerate(valid_indices):
                # Random Forest
                rf_score = None
                if "randomForest" in preds_by_model and preds_by_model["randomForest"] is not None:
                    val = float(preds_by_model["randomForest"][i])
                    if np.isfinite(val):
                        rf_score = round(val, 6)
                    else:
                        had_unexpected_null = True
                        failed_models.setdefault("randomForest", "non_finite_prediction")

                # XGBoost (GBR artifact)
                xgb_score = None
                if "xgboost" in preds_by_model and preds_by_model["xgboost"] is not None:
                    val = float(preds_by_model["xgboost"][i])
                    if np.isfinite(val):
                        xgb_score = round(val, 6)
                    else:
                        had_unexpected_null = True
                        failed_models.setdefault("xgboost", "non_finite_prediction")

                # LightGBM
                lgb_score = None
                if "lightgbm" in preds_by_model and preds_by_model["lightgbm"] is not None:
                    val = float(preds_by_model["lightgbm"][i])
                    if np.isfinite(val):
                        lgb_score = round(val, 6)
                    else:
                        had_unexpected_null = True
                        failed_models.setdefault("lightgbm", "non_finite_prediction")

                # Scientific Weighted Ensemble (50% LightGBM, 35% GBR, 15% Opt RF)
                # Fault-tolerant normalization: if any model fails or is offline, dynamically renormalize weights
                base_weights = {
                    "lightgbm": 0.50,
                    "xgboost": 0.35,
                    "randomForest": 0.15
                }

                active_scores = {}
                if lgb_score is not None:
                    active_scores["lightgbm"] = lgb_score
                if xgb_score is not None:
                    active_scores["xgboost"] = xgb_score
                if rf_score is not None:
                    active_scores["randomForest"] = rf_score

                if active_scores:
                    total_weight = sum(base_weights[k] for k in active_scores)
                    ens_val = sum(active_scores[k] * (base_weights[k] / total_weight) for k in active_scores)
                    ens_score = round(float(ens_val), 6)
                else:
                    ens_score = None

                results[result_idx]["randomForestScore"] = rf_score
                results[result_idx]["xgboostScore"] = xgb_score
                results[result_idx]["lightgbmScore"] = lgb_score
                results[result_idx]["ensembleScore"] = ens_score
                if not active_scores:
                    results[result_idx]["status"] = "inference_failed"
                elif failed_models:
                    results[result_idx]["status"] = "partial"
                else:
                    results[result_idx]["status"] = "ok"

        any_active_success = (
            any(r["ensembleScore"] is not None for r in results)
            if had_valid_inputs
            else len(model_names) > 0
        )

        if not any_active_success:
            overall_status = "error"
            overall_message = "; ".join(f"{k}: {v}" for k, v in failed_models.items()) or "All model inferences failed."
        elif failed_models or had_unexpected_null:
            overall_status = "partial"
            overall_message = "Incomplete ensemble: " + "; ".join(f"{k}: {v}" for k, v in failed_models.items())
        else:
            overall_status = "success"
            overall_message = None

        output = {
            "status": overall_status,
            "model": "random_forest_efficiency_v1.joblib",
            "models": model_names,
            "failedModels": failed_models,
            "message": overall_message,
            "predictions": results
        }
        print(json.dumps(output))
        if overall_status == "error":
            sys.exit(1)

    except Exception as e:
        print(json.dumps({
            "status": "error",
            "message": f"inference_exception: {str(e)}"
        }))
        sys.exit(1)

if __name__ == "__main__":
    main()
