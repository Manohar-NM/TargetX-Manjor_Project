#!/usr/bin/env python3
"""
TargetX — Genuine TreeSHAP Model Attribution Runner
Computes exact Shapley values via shap.TreeExplainer for the production
boosted tree models (LightGBM + GradientBoostingRegressor) sharing the
128-feature biological encoder.

Because SHAP values are additive over linear ensembles:
  phi_weighted = (0.50 / 0.85) * phi_lgb + (0.35 / 0.85) * phi_gbr
Disjoint biological feature-group sums equal model_output - expected_value.

Input: JSON array via stdin:
  [{"id": "gRNA_01", "sequence30": "..."}]

Output: JSON via stdout:
  {
    "status": "success" | "partial" | "error",
    "attributionType": "tree_shap",
    "modelUsed": "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)",
    "weights": {"lightgbm": 0.588235, "xgboost_gbr": 0.411765},
    "explanations": [...]
  }
"""

import json
import os
import sys
import warnings

warnings.filterwarnings("ignore")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_ENV_PROJECT_ROOT = os.environ.get("PROJECT_ROOT", "").strip()
PROJECT_ROOT = (
    _ENV_PROJECT_ROOT
    if _ENV_PROJECT_ROOT and os.path.isdir(os.path.join(_ENV_PROJECT_ROOT, "models"))
    else os.path.dirname(os.path.dirname(SCRIPT_DIR))
)
MODELS_DIR = os.path.join(PROJECT_ROOT, "models")

try:
    import numpy as np
except ImportError as np_err:
    np = None
    _NUMPY_IMPORT_ERROR = str(np_err)
else:
    _NUMPY_IMPORT_ERROR = None

# Import exact feature encoder and validator to guarantee 100% encoder parity
sys.path.insert(0, SCRIPT_DIR)
from predict_rf import extract_features, validate_30mer  # noqa: E402


# Disjoint partition of all 128 features into interpretable biological groups
def group_shap_features(shap_vec, feat_vec, seq):
    """
    Aggregates exact 128-dim Shapley values into disjoint biological groups.
    Sum of returned group shapValues preserves full Shapley additivity.
    """
    guide = seq[4:24]
    poly_t_val = 1.0 if "TTTT" in guide else 0.0
    pos20_g_val = 1.0 if len(guide) == 20 and guide[19] == "G" else 0.0

    groups = [
        ("flank_5prime_context", float(np.sum(shap_vec[0:16])), 4.0),
        ("pam_distal_positions_1_12", float(np.sum(shap_vec[16:64])), 12.0),
        ("seed_positions_13_19", float(np.sum(shap_vec[64:92])), 7.0),
        ("position_20_pam_adjacent", float(np.sum(shap_vec[92:96])), pos20_g_val),
        ("pam_motif_ngg", float(np.sum(shap_vec[96:108])), 3.0),
        ("flank_3prime_context", float(np.sum(shap_vec[108:120])), 3.0),
        ("gc_content_30mer", float(shap_vec[120]), round(float(feat_vec[120]), 4)),
        ("dinucleotide_AA", float(shap_vec[121]), round(float(feat_vec[121]), 4)),
        ("dinucleotide_TT_polyT", float(shap_vec[122]), round(float(poly_t_val if poly_t_val else feat_vec[122]), 4)),
        ("dinucleotide_GG", float(shap_vec[123]), round(float(feat_vec[123]), 4)),
        ("dinucleotide_CC", float(shap_vec[124]), round(float(feat_vec[124]), 4)),
        ("dinucleotide_AT", float(shap_vec[125]), round(float(feat_vec[125]), 4)),
        ("dinucleotide_GC", float(shap_vec[126]), round(float(feat_vec[126]), 4)),
        ("max_homopolymer_run", float(shap_vec[127]), float(feat_vec[127])),
    ]

    formatted = []
    for name, val, fval in groups:
        rounded = round(val, 6)
        formatted.append({
            "featureName": name,
            "shapValue": rounded,
            "featureValue": fval,
            "contribution": rounded,
            "direction": "positive" if rounded >= 0 else "negative",
        })

    # Rank by magnitude while returning complete additive feature set
    formatted.sort(key=lambda item: abs(item["shapValue"]), reverse=True)
    return formatted


def main():
    try:
        if _NUMPY_IMPORT_ERROR is not None:
            raise ImportError(f"NumPy runtime unavailable: {_NUMPY_IMPORT_ERROR}")

        models_dir = os.environ.get("TARGETX_MODELS_DIR") or MODELS_DIR
        for i in range(1, len(sys.argv)):
            if sys.argv[i] == "--models-dir" and i + 1 < len(sys.argv):
                models_dir = sys.argv[i + 1]

        raw_input = sys.stdin.read()
        if not raw_input or not raw_input.strip():
            print(json.dumps({"status": "error", "message": "empty_input_payload", "explanations": []}))
            sys.exit(1)

        payload = json.loads(raw_input)
        if not isinstance(payload, list):
            print(json.dumps({"status": "error", "message": "payload_must_be_list", "explanations": []}))
            sys.exit(1)

        if len(payload) == 0:
            print(json.dumps({
                "status": "success",
                "attributionType": "tree_shap",
                "modelUsed": "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)",
                "explanations": [],
            }))
            return

        import joblib
        import shap

        model_specs = [
            ("lightgbm", "lightgbm_efficiency_v1.joblib", 0.50),
            ("xgboost_gbr", "xgboost_efficiency_v1.joblib", 0.35),
        ]

        explainers = {}
        loaded_files = []
        failed_models = {}

        for key, filename, base_w in model_specs:
            path = os.path.join(models_dir, filename)
            if not os.path.exists(path):
                failed_models[key] = f"missing_model_file: {path}"
                continue
            try:
                m_obj = joblib.load(path)
                if getattr(m_obj, "n_features_in_", None) != 128:
                    failed_models[key] = f"incompatible_feature_count: {getattr(m_obj, 'n_features_in_', None)}"
                    continue
                explainers[key] = (shap.TreeExplainer(m_obj), base_w, filename)
                loaded_files.append(filename)
            except Exception as exc:
                failed_models[key] = f"explainer_init_error: {str(exc)}"

        if not explainers:
            print(json.dumps({
                "status": "error",
                "attributionType": "tree_shap",
                "modelUsed": None,
                "failedModels": failed_models,
                "message": "No compatible tree explainers available",
                "explanations": [],
            }))
            sys.exit(1)

        valid_items = []
        skipped_items = []
        feature_rows = []
        seq_rows = []

        for idx, item in enumerate(payload):
            cid = item.get("id", f"candidate_{idx}")
            seq_raw = item.get("sequence30")
            ok, validated = validate_30mer(seq_raw) if seq_raw else (False, "missing_sequence")
            if not ok:
                skipped_items.append({"id": cid, "status": validated, "features": []})
                continue
            valid_items.append((idx, cid))
            feature_rows.append(extract_features(validated))
            seq_rows.append(validated)

        explanations_by_idx = {}
        for item_info in skipped_items:
            # Keep order by ID lookup later if needed
            pass

        if feature_rows:
            X_batch = np.vstack(feature_rows)
            total_w = sum(w for (_, w, _) in explainers.values())
            norm_weights = {k: round(w / total_w, 6) for k, (_, w, _) in explainers.items()}

            weighted_shap = np.zeros_like(X_batch, dtype=np.float64)
            weighted_base = 0.0

            for k, (exp, w, _) in explainers.items():
                weight_norm = w / total_w
                sv = np.asarray(exp.shap_values(X_batch), dtype=np.float64)
                ev = float(np.asarray(exp.expected_value).reshape(-1)[0])
                weighted_shap += weight_norm * sv
                weighted_base += weight_norm * ev

            for row_i, (orig_idx, cid) in enumerate(valid_items):
                grouped = group_shap_features(weighted_shap[row_i], feature_rows[row_i], seq_rows[row_i])
                explanations_by_idx[orig_idx] = {
                    "id": cid,
                    "status": "partial" if failed_models else "ok",
                    "attributionType": "tree_shap",
                    "modelUsed": " + ".join(loaded_files),
                    "expectedValue": round(weighted_base, 6),
                    "shapSumPlusExpected": round(float(weighted_base + np.sum(weighted_shap[row_i])), 6),
                    "features": grouped,
                }
        else:
            norm_weights = {}

        # Preserve input order in output array
        ordered_explanations = []
        for idx, item in enumerate(payload):
            cid = item.get("id", f"candidate_{idx}")
            if idx in explanations_by_idx:
                ordered_explanations.append(explanations_by_idx[idx])
            else:
                ordered_explanations.append({
                    "id": cid,
                    "status": "incomplete_context",
                    "attributionType": "unavailable",
                    "modelUsed": None,
                    "expectedValue": None,
                    "shapSumPlusExpected": None,
                    "features": [],
                })

        status = "partial" if failed_models else "success"
        print(json.dumps({
            "status": status,
            "attributionType": "tree_shap",
            "isCompleteEnsembleExplanation": False,
            "modelUsed": "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR) [RF 15% excluded]",
            "modelScopeSummary": (
                "TreeSHAP covers ONLY the normalized LightGBM (50) + GradientBoostingRegressor (35) "
                "component (normalized weights 0.588235 / 0.411765, 85% of production ensemble). "
                "Random Forest (15% production ensemble weight) is EXCLUDED."
            ),
            "excludedModels": ["random_forest_efficiency_v1.joblib (15% production ensemble weight)"],
            "weights": norm_weights,
            "failedModels": failed_models,
            "explainedCount": len(valid_items),
            "totalCount": len(payload),
            "explanations": ordered_explanations,
        }))

    except Exception as exc:
        print(json.dumps({
            "status": "error",
            "attributionType": "tree_shap",
            "message": f"shap_exception: {str(exc)}",
            "explanations": [],
        }))
        sys.exit(1)


if __name__ == "__main__":
    main()
