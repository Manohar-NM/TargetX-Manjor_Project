#!/usr/bin/env python3
"""
TargetX — DeepSpCas9 v2 Standalone Research Subprocess Runner
Phase 5.2B: Controlled Research Model Integration

Executes batch inference for gRNA 30-mer sequences using the verified
DeepSpCas9Sigmoid architecture (models/deepspcas9_cnn_v2.pt) trained on
Kim et al. (2019) HEK293T lentiviral integration screens.

Outputs predicted physical percentage insertion/deletion (indel) frequency
in [0.0%, 100.0%].

Input: JSON array via stdin:
[
  { "id": "gRNA_01", "sequence30": "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" }
]

Output: JSON object via stdout:
{
  "status": "success",
  "model": "deepspcas9_cnn_v2.pt",
  "predictions": [
    {
      "id": "gRNA_01",
      "deepSpCas9Score": 40.2897,
      "status": "ok"
    }
  ]
}

Diagnostic and debug messages are directed strictly to stderr.
Stdout is reserved solely for valid JSON output.
"""

import sys
import os
import json
import warnings

# Suppress unnecessary framework warnings
warnings.filterwarnings("ignore")

# Resolve project base directories dynamically
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_ENV_PROJECT_ROOT = os.environ.get("PROJECT_ROOT", "").strip()
PROJECT_ROOT = (
    _ENV_PROJECT_ROOT
    if _ENV_PROJECT_ROOT and os.path.isdir(os.path.join(_ENV_PROJECT_ROOT, "models"))
    else os.path.dirname(os.path.dirname(SCRIPT_DIR))
)
MODEL_PATH = os.path.join(PROJECT_ROOT, "models", "deepspcas9_cnn_v2.pt")

CANONICAL_BASES = set("ACGTacgt")


def emit_error(message, error_type="execution_error", predictions=None, exit_code=0):
    """Emits structured JSON error object to stdout and diagnostic message to stderr."""
    sys.stderr.write(f"[DeepSpCas9 Runner] {error_type}: {message}\n")
    sys.stderr.flush()
    result = {
        "status": "error",
        "model": "deepspcas9_cnn_v2.pt",
        "error": message,
        "predictions": predictions or []
    }
    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()
    sys.exit(exit_code)


def encode_30mer(sequence):
    """
    Exact one-hot encoding parity with training and verification scripts:
    Channel ordering: A=0, C=1, G=2, T=3.
    Returns: numpy.ndarray of shape (4, 30), dtype=float32.
    """
    import numpy as np
    seq_str = str(sequence).upper()[:30].ljust(30, 'N')
    nmap = {'A': 0, 'C': 1, 'G': 2, 'T': 3}
    m = np.zeros((4, 30), dtype=np.float32)
    for i, c in enumerate(seq_str):
        if c in nmap:
            m[nmap[c], i] = 1.0
    return m


def get_architecture_class():
    """Defines the verified DeepSpCas9Sigmoid PyTorch module."""
    import torch
    import torch.nn as nn

    class DeepSpCas9Sigmoid(nn.Module):
        def __init__(self):
            super(DeepSpCas9Sigmoid, self).__init__()
            self.conv1 = nn.Conv1d(4, 32, kernel_size=3, padding=1)
            self.conv2 = nn.Conv1d(32, 64, kernel_size=5, padding=2)
            self.fc = nn.Sequential(
                nn.Linear(64 * 30, 64),
                nn.ReLU(),
                nn.Dropout(0.2),
                nn.Linear(64, 1),
                nn.Sigmoid()
            )

        def forward(self, x):
            c1 = torch.relu(self.conv1(x))
            c2 = torch.relu(self.conv2(c1))
            flat = c2.view(c2.size(0), -1)
            return self.fc(flat).squeeze(-1)

    return DeepSpCas9Sigmoid


def main():
    # 1. Read input from stdin
    try:
        raw_input = sys.stdin.read().strip()
    except Exception as e:
        emit_error(f"Failed to read from stdin: {str(e)}", "stdin_error")
        return

    if not raw_input:
        emit_error("Empty input provided via stdin", "empty_input")
        return

    try:
        items = json.loads(raw_input)
    except json.JSONDecodeError as e:
        emit_error(f"Invalid JSON provided via stdin: {str(e)}", "json_parse_error")
        return

    if not isinstance(items, list):
        emit_error("Input JSON must be an array of objects", "invalid_input_type")
        return

    # Handle empty batch gracefully
    if len(items) == 0:
        result = {
            "status": "success",
            "model": "deepspcas9_cnn_v2.pt",
            "predictions": []
        }
        sys.stdout.write(json.dumps(result))
        sys.stdout.flush()
        return

    # 2. Check PyTorch availability safely
    try:
        import torch
        import numpy as np
    except ImportError as e:
        sys.stderr.write(f"[DeepSpCas9 Runner] Required machine learning library not available: {str(e)}\n")
        sys.stderr.flush()
        fallback_preds = [
            {"id": item.get("id", "unknown"), "deepSpCas9Score": None, "status": "pytorch_unavailable"}
            for item in items
        ]
        emit_error("PyTorch/NumPy runtime not available", "dependency_unavailable", fallback_preds)
        return

    # 3. Check checkpoint existence
    model_path = MODEL_PATH
    if len(sys.argv) > 1:
        if sys.argv[1] == "--checkpoint" and len(sys.argv) > 2:
            model_path = sys.argv[2]
        elif not sys.argv[1].startswith("-"):
            model_path = sys.argv[1]

    if not os.path.exists(model_path):
        sys.stderr.write(f"[DeepSpCas9 Runner] Checkpoint file missing: {model_path}\n")
        sys.stderr.flush()
        fallback_preds = [
            {"id": item.get("id", "unknown"), "deepSpCas9Score": None, "status": "checkpoint_missing"}
            for item in items
        ]
        emit_error(f"Checkpoint not found at {model_path}", "checkpoint_missing", fallback_preds)
        return

    # 4. Load model and checkpoint weights
    try:
        DeepSpCas9Sigmoid = get_architecture_class()
        model = DeepSpCas9Sigmoid()

        try:
            # First attempt weights_only=False (standard for our PyTorch checkpoint dict)
            ckpt = torch.load(model_path, map_location="cpu", weights_only=False)
        except Exception:
            ckpt = torch.load(model_path, map_location="cpu")

        if isinstance(ckpt, dict) and "model_state_dict" in ckpt:
            model.load_state_dict(ckpt["model_state_dict"])
        elif isinstance(ckpt, dict):
            model.load_state_dict(ckpt)
        else:
            emit_error("Unrecognized checkpoint format", "checkpoint_format_error")
            return

        model.eval()
    except Exception as e:
        sys.stderr.write(f"[DeepSpCas9 Runner] Error initializing model checkpoint: {str(e)}\n")
        sys.stderr.flush()
        fallback_preds = [
            {"id": item.get("id", "unknown"), "deepSpCas9Score": None, "status": "checkpoint_load_error"}
            for item in items
        ]
        emit_error(f"Failed to load checkpoint: {str(e)}", "checkpoint_load_error", fallback_preds)
        return

    # 5. Process candidate items
    valid_indices = []
    valid_tensors = []
    predictions = [None] * len(items)

    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            predictions[idx] = {
                "id": f"item_{idx}",
                "deepSpCas9Score": None,
                "status": "invalid_item_format"
            }
            continue

        item_id = str(item.get("id", f"item_{idx}"))
        seq = item.get("sequence30")

        # Validate sequence string presence
        if not seq or not isinstance(seq, str):
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "incomplete_context"
            }
            continue

        seq_clean = seq.strip()

        # Strict length check: must be exactly 30 nucleotides
        if len(seq_clean) != 30:
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "incomplete_context"
            }
            continue

        # Strict nucleotide alphabet check: must be canonical DNA (A, C, G, T)
        if not all(base in CANONICAL_BASES for base in seq_clean):
            predictions[idx] = {
                "id": item_id,
                "deepSpCas9Score": None,
                "status": "invalid_nucleotide"
            }
            continue

        # Valid candidate for tensor inference
        valid_indices.append(idx)
        valid_tensors.append(encode_30mer(seq_clean))

    # 6. Execute forward pass for valid candidates in batch
    forward_pass_error = None
    valid_scored_count = 0
    valid_failed_count = 0

    if valid_tensors:
        try:
            X = torch.tensor(np.stack(valid_tensors), dtype=torch.float32)
            with torch.no_grad():
                raw_probs = model(X).numpy()

            # Scale probability in [0, 1] to percentage indel frequency in [0, 100]
            scores = raw_probs * 100.0

            # If single item batch, numpy array can be 0-d or 1-d
            if scores.ndim == 0:
                scores = np.array([float(scores)])

            for list_idx, pred_val in zip(valid_indices, scores):
                item_id = str(items[list_idx].get("id", f"item_{list_idx}"))
                if not np.isfinite(pred_val):
                    valid_failed_count += 1
                    predictions[list_idx] = {
                        "id": item_id,
                        "deepSpCas9Score": None,
                        "status": "non_finite_prediction"
                    }
                    continue
                bounded_score = max(0.0, min(100.0, float(pred_val)))
                valid_scored_count += 1
                predictions[list_idx] = {
                    "id": item_id,
                    "deepSpCas9Score": round(bounded_score, 4),
                    "status": "ok"
                }
        except Exception as inf_err:
            forward_pass_error = str(inf_err)
            valid_failed_count = len(valid_indices)
            sys.stderr.write(f"[DeepSpCas9 Runner] Inference forward pass error: {forward_pass_error}\n")
            sys.stderr.flush()
            for list_idx in valid_indices:
                item_id = str(items[list_idx].get("id", f"item_{list_idx}"))
                predictions[list_idx] = {
                    "id": item_id,
                    "deepSpCas9Score": None,
                    "status": "inference_error"
                }

    # Fill any remaining unfilled items
    for idx in range(len(items)):
        if predictions[idx] is None:
            predictions[idx] = {
                "id": str(items[idx].get("id", f"item_{idx}")),
                "deepSpCas9Score": None,
                "status": "unprocessed"
            }

    # 7. Determine overall execution status honestly
    if forward_pass_error or (len(valid_indices) > 0 and valid_scored_count == 0):
        overall_status = "error"
        error_msg = forward_pass_error or "All valid 30-mer predictions failed in DeepSpCas9 forward pass."
    elif valid_failed_count > 0 and valid_scored_count > 0:
        overall_status = "partial"
        error_msg = f"{valid_failed_count} valid 30-mer candidate(s) failed DeepSpCas9 scoring."
    else:
        overall_status = "success"
        error_msg = None

    # 8. Output final result JSON to stdout
    result = {
        "status": overall_status,
        "model": "deepspcas9_cnn_v2.pt",
        "predictions": predictions
    }
    if error_msg:
        result["error"] = error_msg

    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
