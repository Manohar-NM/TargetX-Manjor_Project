#!/usr/bin/env python3
"""
TargetX — Persistent In-Memory Python ML Inference Worker

Loads trained Tree Ensemble (Random Forest, GBR, LightGBM), DeepSpCas9 v2
(PyTorch CNN), and TreeSHAP explainers once into memory and executes live
per-request inference over an NDJSON stdin/stdout pipe without repeated Python
cold-starts or redundant disk unpickling.

Never caches or hardcodes predictions: every request runs full mathematical
inference and TreeSHAP attribution dynamically on the submitted 30-mer inputs.
"""

import os
import sys
import json
import warnings

# Pin BLAS/OpenMP thread pools before scientific library imports so shared/starter
# cloud CPUs stay responsive for Express HTTP & SSE delivery during inference.
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

warnings.filterwarnings("ignore")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import numpy as np  # noqa: E402
import predict_rf  # noqa: E402
import predict_deepspcas9  # noqa: E402
import predict_shap  # noqa: E402

_TREE_CACHE = {}
_SHAP_CACHE = {}
_DEEP_CACHE = {}


def _resolve_models_dir(models_dir_override=None):
    return os.path.abspath(
        models_dir_override
        or os.environ.get("TARGETX_MODELS_DIR")
        or predict_rf.MODELS_DIR
    )


def _resolve_checkpoint_path(ckpt_override=None):
    return os.path.abspath(ckpt_override or predict_deepspcas9.MODEL_PATH)


def _get_tree_models(models_dir_override=None):
    base_dir = _resolve_models_dir(models_dir_override)
    cached = _TREE_CACHE.get(base_dir)
    if cached is not None:
        return cached
    loaded = predict_rf.load_models(base_dir)
    # Cache only when at least one model loaded cleanly (or dir exists as configured)
    if loaded[0]:
        _TREE_CACHE[base_dir] = loaded
    return loaded


def _get_shap_explainers(models_dir_override=None):
    base_dir = _resolve_models_dir(models_dir_override)
    cached = _SHAP_CACHE.get(base_dir)
    if cached is not None:
        return cached

    import joblib
    import shap

    tree_models, _, _ = _get_tree_models(base_dir)
    model_specs = [
        ("lightgbm", "lightgbm_efficiency_v1.joblib", 0.50, "lightgbm"),
        ("xgboost_gbr", "xgboost_efficiency_v1.joblib", 0.35, "xgboost"),
    ]

    explainers = {}
    loaded_files = []
    failed_models = {}

    for key, filename, base_w, tree_key in model_specs:
        path = os.path.join(base_dir, filename)
        if not os.path.exists(path):
            failed_models[key] = f"missing_model_file: {path}"
            continue
        try:
            # Reuse in-memory model object from _TREE_CACHE when already loaded
            m_obj = tree_models.get(tree_key)
            if m_obj is None:
                m_obj = joblib.load(path)
            if getattr(m_obj, "n_features_in_", None) != 128:
                failed_models[key] = (
                    f"incompatible_feature_count: {getattr(m_obj, 'n_features_in_', None)}"
                )
                continue
            explainers[key] = (shap.TreeExplainer(m_obj), base_w, filename)
            loaded_files.append(filename)
        except Exception as exc:
            failed_models[key] = f"explainer_init_error: {str(exc)}"

    bundle = (explainers, loaded_files, failed_models)
    if explainers:
        _SHAP_CACHE[base_dir] = bundle
    return bundle


def _get_deep_model(checkpoint_override=None):
    ckpt_path = _resolve_checkpoint_path(checkpoint_override)
    if ckpt_path in _DEEP_CACHE:
        return _DEEP_CACHE[ckpt_path]

    if not os.path.exists(ckpt_path):
        return (None, "checkpoint_missing", f"Checkpoint not found at {ckpt_path}")

    try:
        import torch

        try:
            torch.set_num_threads(1)
        except Exception:
            pass

        arch_cls = predict_deepspcas9.get_architecture_class()
        model = arch_cls()
        try:
            ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        except Exception:
            ckpt = torch.load(ckpt_path, map_location="cpu")

        if isinstance(ckpt, dict) and "model_state_dict" in ckpt:
            model.load_state_dict(ckpt["model_state_dict"])
        elif isinstance(ckpt, dict):
            model.load_state_dict(ckpt)
        else:
            return (None, "checkpoint_format_error", "Unrecognized checkpoint format")

        model.eval()
        bundle = (model, "ok", None)
        _DEEP_CACHE[ckpt_path] = bundle
        return bundle
    except ImportError as imp_err:
        return (None, "dependency_unavailable", f"PyTorch/NumPy runtime not available: {str(imp_err)}")
    except Exception as exc:
        return (None, "checkpoint_load_error", f"Failed to load checkpoint: {str(exc)}")


def handle_tree_task(payload, models_dir=None):
    if not isinstance(payload, list):
        return {
            "status": "error",
            "message": "payload_must_be_list",
            "failedModels": {},
            "predictions": [],
        }

    models, model_names, failed_models = _get_tree_models(models_dir)
    base_dir = _resolve_models_dir(models_dir)
    if not models:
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
        return {
            "status": "error",
            "model": "random_forest_efficiency_v1.joblib",
            "models": model_names,
            "failedModels": failed_models,
            "message": f"no_compatible_models_loaded from {base_dir}",
            "predictions": fallback_preds,
        }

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
                "status": "missing_sequence",
            })
            continue

        is_valid, validated_seq = predict_rf.validate_30mer(seq_raw)
        if not is_valid:
            results.append({
                "id": cand_id,
                "randomForestScore": None,
                "xgboostScore": None,
                "lightgbmScore": None,
                "ensembleScore": None,
                "status": validated_seq,
            })
            continue

        feat = predict_rf.extract_features(validated_seq)
        valid_indices.append(len(results))
        feature_list.append(feat)
        results.append({
            "id": cand_id,
            "randomForestScore": None,
            "xgboostScore": None,
            "lightgbmScore": None,
            "ensembleScore": None,
            "status": "pending",
        })

    had_valid_inputs = len(feature_list) > 0
    had_unexpected_null = False
    model_names_copy = dict(model_names)
    failed_copy = dict(failed_models)

    if feature_list:
        X_batch = np.vstack(feature_list)
        preds_by_model = {}
        for m_key, m_obj in models.items():
            try:
                preds_by_model[m_key] = m_obj.predict(X_batch)
            except Exception as pred_err:
                preds_by_model[m_key] = None
                failed_copy[m_key] = f"predict_error: {str(pred_err)}"
                model_names_copy.pop(m_key, None)

        base_weights = {
            "lightgbm": 0.50,
            "xgboost": 0.35,
            "randomForest": 0.15,
        }

        for i, result_idx in enumerate(valid_indices):
            rf_score = None
            if preds_by_model.get("randomForest") is not None:
                val = float(preds_by_model["randomForest"][i])
                if np.isfinite(val):
                    rf_score = round(val, 6)
                else:
                    had_unexpected_null = True
                    failed_copy.setdefault("randomForest", "non_finite_prediction")

            xgb_score = None
            if preds_by_model.get("xgboost") is not None:
                val = float(preds_by_model["xgboost"][i])
                if np.isfinite(val):
                    xgb_score = round(val, 6)
                else:
                    had_unexpected_null = True
                    failed_copy.setdefault("xgboost", "non_finite_prediction")

            lgb_score = None
            if preds_by_model.get("lightgbm") is not None:
                val = float(preds_by_model["lightgbm"][i])
                if np.isfinite(val):
                    lgb_score = round(val, 6)
                else:
                    had_unexpected_null = True
                    failed_copy.setdefault("lightgbm", "non_finite_prediction")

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
            elif failed_copy:
                results[result_idx]["status"] = "partial"
            else:
                results[result_idx]["status"] = "ok"

    any_active_success = (
        any(r["ensembleScore"] is not None for r in results)
        if had_valid_inputs
        else len(model_names_copy) > 0
    )

    if not any_active_success:
        overall_status = "error"
        overall_message = "; ".join(f"{k}: {v}" for k, v in failed_copy.items()) or "All model inferences failed."
    elif failed_copy or had_unexpected_null:
        overall_status = "partial"
        overall_message = "Incomplete ensemble: " + "; ".join(f"{k}: {v}" for k, v in failed_copy.items())
    else:
        overall_status = "success"
        overall_message = None

    return {
        "status": overall_status,
        "model": "random_forest_efficiency_v1.joblib",
        "models": model_names_copy,
        "failedModels": failed_copy,
        "message": overall_message,
        "predictions": results,
    }


def handle_deepspcas9_task(payload, checkpoint_path=None):
    if not isinstance(payload, list):
        return {
            "status": "error",
            "model": "deepspcas9_cnn_v2.pt",
            "error": "Input JSON must be an array of objects",
            "predictions": [],
        }

    if len(payload) == 0:
        return {
            "status": "success",
            "model": "deepspcas9_cnn_v2.pt",
            "predictions": [],
        }

    model, load_status, load_err = _get_deep_model(checkpoint_path)
    if model is None:
        return {
            "status": "error",
            "model": "deepspcas9_cnn_v2.pt",
            "error": load_err or "DeepSpCas9 unavailable",
            "predictions": [
                {
                    "id": item.get("id", "unknown") if isinstance(item, dict) else "unknown",
                    "deepSpCas9Score": None,
                    "status": load_status,
                }
                for item in payload
            ],
        }

    import torch

    valid_indices = []
    valid_tensors = []
    predictions = [None] * len(payload)

    for idx, item in enumerate(payload):
        if not isinstance(item, dict):
            predictions[idx] = {
                "id": f"item_{idx}",
                "deepSpCas9Score": None,
                "status": "invalid_item_format",
            }
            continue

        item_id = str(item.get("id", f"item_{idx}"))
        seq = item.get("sequence30")

        if not seq or not isinstance(seq, str):
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "incomplete_context",
            }
            continue

        seq_clean = seq.strip()
        if len(seq_clean) != 30:
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "incomplete_context",
            }
            continue

        if not all(base in predict_deepspcas9.CANONICAL_BASES for base in seq_clean):
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "invalid_nucleotide",
            }
            continue

        valid_indices.append(idx)
        valid_tensors.append(predict_deepspcas9.encode_30mer(seq_clean))

    forward_pass_error = None
    valid_scored_count = 0
    valid_failed_count = 0

    if valid_tensors:
        try:
            X = torch.tensor(np.stack(valid_tensors), dtype=torch.float32)
            with torch.no_grad():
                raw_probs = model(X).numpy()
            scores = raw_probs * 100.0
            if scores.ndim == 0:
                scores = np.array([float(scores)])

            for list_idx, pred_val in zip(valid_indices, scores):
                item_id = str(payload[list_idx].get("id", f"item_{list_idx}"))
                if not np.isfinite(pred_val):
                    valid_failed_count += 1
                    predictions[list_idx] = {
                        "id": item_id,
                        "deepSpCas9Score": None,
                        "status": "non_finite_prediction",
                    }
                    continue
                bounded_score = max(0.0, min(100.0, float(pred_val)))
                valid_scored_count += 1
                predictions[list_idx] = {
                    "id": item_id,
                    "deepSpCas9Score": round(bounded_score, 4),
                    "status": "ok",
                }
        except Exception as inf_err:
            forward_pass_error = str(inf_err)
            valid_failed_count = len(valid_indices)
            for list_idx in valid_indices:
                item_id = str(payload[list_idx].get("id", f"item_{list_idx}"))
                predictions[list_idx] = {
                    "id": item_id,
                    "deepSpCas9Score": None,
                    "status": "inference_error",
                }

    for idx in range(len(payload)):
        if predictions[idx] is None:
            predictions[idx] = {
                "id": str(payload[idx].get("id", f"item_{idx}")),
                "deepSpCas9Score": None,
                "status": "unprocessed",
            }

    if forward_pass_error or (len(valid_indices) > 0 and valid_scored_count == 0):
        overall_status = "error"
        error_msg = forward_pass_error or "All valid 30-mer predictions failed in DeepSpCas9 forward pass."
    elif valid_failed_count > 0 and valid_scored_count > 0:
        overall_status = "partial"
        error_msg = f"{valid_failed_count} valid 30-mer candidate(s) failed DeepSpCas9 scoring."
    else:
        overall_status = "success"
        error_msg = None

    result = {
        "status": overall_status,
        "model": "deepspcas9_cnn_v2.pt",
        "predictions": predictions,
    }
    if error_msg:
        result["error"] = error_msg
    return result


def handle_shap_task(payload, models_dir=None):
    if not isinstance(payload, list):
        return {"status": "error", "message": "payload_must_be_list", "explanations": []}

    if len(payload) == 0:
        return {
            "status": "success",
            "attributionType": "tree_shap",
            "modelUsed": "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)",
            "explanations": [],
        }

    explainers, loaded_files, failed_models = _get_shap_explainers(models_dir)
    if not explainers:
        return {
            "status": "error",
            "attributionType": "tree_shap",
            "modelUsed": None,
            "failedModels": failed_models,
            "message": "No compatible tree explainers available",
            "explanations": [],
        }

    valid_items = []
    feature_rows = []
    seq_rows = []

    for idx, item in enumerate(payload):
        cid = item.get("id", f"candidate_{idx}")
        seq_raw = item.get("sequence30")
        ok, validated = predict_rf.validate_30mer(seq_raw) if seq_raw else (False, "missing_sequence")
        if not ok:
            continue
        valid_items.append((idx, cid))
        feature_rows.append(predict_rf.extract_features(validated))
        seq_rows.append(validated)

    explanations_by_idx = {}
    if feature_rows:
        X_batch = np.vstack(feature_rows)
        total_w = sum(w for (_, w, _) in explainers.values())
        norm_weights = {k: round(w / total_w, 6) for k, (_, w, _) in explainers.items()}

        weighted_shap = np.zeros_like(X_batch, dtype=np.float64)
        weighted_base = 0.0

        for _, (exp, w, _) in explainers.items():
            weight_norm = w / total_w
            sv = np.asarray(exp.shap_values(X_batch), dtype=np.float64)
            ev = float(np.asarray(exp.expected_value).reshape(-1)[0])
            weighted_shap += weight_norm * sv
            weighted_base += weight_norm * ev

        for row_i, (orig_idx, cid) in enumerate(valid_items):
            grouped = predict_shap.group_shap_features(
                weighted_shap[row_i], feature_rows[row_i], seq_rows[row_i]
            )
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
    return {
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
    }


def handle_warmup():
    models, _, failed_tree = _get_tree_models()
    explainers, _, failed_shap = _get_shap_explainers()
    deep_model, deep_status, deep_err = _get_deep_model()
    return {
        "status": "ready",
        "treeModelsLoaded": sorted(list(models.keys())),
        "treeFailed": failed_tree,
        "shapExplainersLoaded": sorted(list(explainers.keys())),
        "shapFailed": failed_shap,
        "deepSpCas9Loaded": deep_model is not None,
        "deepSpCas9Status": deep_status,
        "deepSpCas9Error": deep_err,
    }


def main():
    real_stdout = sys.stdout
    # Guard NDJSON stdout protocol by routing stray library output to stderr
    sys.stdout = sys.stderr

    real_stdout.write("__WORKER_READY__\n")
    real_stdout.flush()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("reqId")
            task = req.get("task")
            payload = req.get("payload")
            if task == "warmup":
                res = handle_warmup()
            elif task == "tree":
                res = handle_tree_task(payload, req.get("modelsDir"))
            elif task == "deepspcas9":
                res = handle_deepspcas9_task(payload, req.get("checkpointPath"))
            elif task == "shap":
                res = handle_shap_task(payload, req.get("modelsDir"))
            else:
                res = {"status": "error", "message": f"unknown_task: {task}"}
            real_stdout.write(json.dumps({"reqId": req_id, "ok": True, "data": res}) + "\n")
            real_stdout.flush()
        except Exception as exc:
            real_stdout.write(
                json.dumps({"reqId": req_id, "ok": False, "error": str(exc)}) + "\n"
            )
            real_stdout.flush()


if __name__ == "__main__":
    main()
