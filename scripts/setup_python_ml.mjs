#!/usr/bin/env node
/**
 * TargetX Production Python ML Environment Setup & Verification
 *
 * Installs exact compatible ML dependencies from requirements.txt into a
 * deterministic project virtual environment (.venv) when possible (or falls
 * back safely to the verified Python interpreter), then runs import + model
 * load + inference smoke checks across RF, GBR, LightGBM, TreeSHAP, and DeepSpCas9.
 *
 * Pass `--render-only` to run only when `RENDER=true` (used by `prebuild` so
 * local dev and Docker Stage 1 JS builds stay fast and unaffected).
 */

import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const renderOnly = args.has("--render-only");
const verifyOnly = args.has("--verify-only");

if (renderOnly && process.env.RENDER !== "true" && process.env.TARGETX_SETUP_PYTHON !== "true") {
  process.exit(0);
}

const REQUIREMENTS_PATH = path.resolve(PROJECT_ROOT, "requirements.txt");
const VENV_DIR = path.resolve(PROJECT_ROOT, ".venv");

function run(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    stdio: opts.stdio ?? "pipe",
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
    ...opts,
  });
}

function getVenvPythonCandidates() {
  return process.platform === "win32"
    ? [path.join(VENV_DIR, "Scripts", "python.exe")]
    : [path.join(VENV_DIR, "bin", "python3"), path.join(VENV_DIR, "bin", "python")];
}

function probePythonBinary(bin) {
  const res = run(bin, [
    "-c",
    "import sys; print(sys.executable); print(f'{sys.version_info.major}.{sys.version_info.minor}')",
  ]);
  if (res.status !== 0 || !res.stdout) return null;
  const lines = res.stdout.trim().split(/\r?\n/);
  return {
    bin,
    executable: lines[0]?.trim() || bin,
    version: lines[1]?.trim() || "unknown",
  };
}

function findBasePython() {
  const candidates = [];
  if (process.env.PYTHON_PATH && process.env.PYTHON_PATH.trim()) {
    candidates.push(process.env.PYTHON_PATH.trim());
  }
  if (process.platform === "win32") {
    candidates.push("python", "python3");
  } else {
    candidates.push(
      "/opt/venv/bin/python3",
      "/opt/venv/bin/python",
      "python3",
      "python",
      "/usr/bin/python3",
      "/usr/local/bin/python3"
    );
  }
  for (const c of candidates) {
    const info = probePythonBinary(c);
    if (info) return info;
  }
  return null;
}

function hasCoreMlPackages(pyBin) {
  const res = run(pyBin, [
    "-c",
    "import numpy, scipy, joblib, sklearn, lightgbm, shap; assert sklearn.__version__ == '1.8.0', sklearn.__version__; print('OK')",
  ]);
  return res.status === 0 && res.stdout.includes("OK");
}

function ensureTargetInterpreter(base) {
  for (const existing of getVenvPythonCandidates()) {
    if (fs.existsSync(existing)) {
      const info = probePythonBinary(existing);
      if (info) return info.executable;
    }
  }

  // If system/override Python already has all core packages (e.g. Docker /opt/venv), reuse it
  if (hasCoreMlPackages(base.executable)) {
    console.log(`[TargetX Python Setup] Existing interpreter already has core ML packages: ${base.executable}`);
    return base.executable;
  }

  console.log(`[TargetX Python Setup] Creating isolated virtualenv at ${VENV_DIR} using ${base.executable}...`);
  const mkVenv = run(base.executable, ["-m", "venv", VENV_DIR], { stdio: "inherit" });
  if (mkVenv.status === 0) {
    for (const candidate of getVenvPythonCandidates()) {
      if (fs.existsSync(candidate)) {
        const info = probePythonBinary(candidate);
        if (info) return info.executable;
      }
    }
  }

  console.warn(
    `[TargetX Python Setup] Virtualenv unavailable (exit ${mkVenv.status}); installing into ${base.executable}`
  );
  return base.executable;
}

function installDependencies(pyBin) {
  if (!fs.existsSync(REQUIREMENTS_PATH)) {
    throw new Error(`Missing requirements.txt at ${REQUIREMENTS_PATH}`);
  }

  // Upgrade pip tooling quietly inside target interpreter
  run(pyBin, ["-m", "pip", "install", "--no-cache-dir", "--upgrade", "pip", "setuptools", "wheel"], {
    stdio: "inherit",
  });

  console.log(`[TargetX Python Setup] Installing ML dependencies from requirements.txt into ${pyBin}...`);
  let res = run(pyBin, ["-m", "pip", "install", "--no-cache-dir", "-r", REQUIREMENTS_PATH], {
    stdio: "inherit",
  });

  // Fallback for minimal OS Python without PEP 668 virtualenv wrapper
  if (res.status !== 0 && !pyBin.includes(".venv")) {
    console.warn("[TargetX Python Setup] Retrying pip install with --break-system-packages...");
    res = run(
      pyBin,
      ["-m", "pip", "install", "--no-cache-dir", "--break-system-packages", "-r", REQUIREMENTS_PATH],
      { stdio: "inherit" }
    );
  }

  if (res.status !== 0) {
    // Graceful resilience: ensure core Azimuth Tree + TreeSHAP stack succeeds even if torch CPU wheel fails
    console.warn(
      "[TargetX Python Setup] Full requirements.txt install failed; attempting core Tree Ensemble + TreeSHAP stack without torch..."
    );
    const coreArgs = [
      "-m",
      "pip",
      "install",
      "--no-cache-dir",
      ...(pyBin.includes(".venv") ? [] : ["--break-system-packages"]),
      "numpy>=2.0.0,<2.5.0",
      "scipy>=1.14.0,<1.18.0",
      "joblib>=1.5.0,<1.6.0",
      "scikit-learn==1.8.0",
      "lightgbm>=4.6.0,<4.7.0",
      "shap>=0.47.0,<1.0.0",
    ];
    const coreRes = run(pyBin, coreArgs, { stdio: "inherit" });
    if (coreRes.status !== 0) {
      throw new Error(`Core ML pip installation failed with exit code ${coreRes.status}`);
    }

    // Best-effort CPU torch install
    run(
      pyBin,
      [
        "-m",
        "pip",
        "install",
        "--no-cache-dir",
        ...(pyBin.includes(".venv") ? [] : ["--break-system-packages"]),
        "torch>=2.5.0,<3.0.0",
        "--index-url",
        "https://download.pytorch.org/whl/cpu",
      ],
      { stdio: "inherit" }
    );
  }
}

function verifyRuntime(pyBin) {
  console.log(`[TargetX Python Setup] Verifying ML models and inference runners using ${pyBin}...`);
  const verifyScript = `
import json, os, sys
import numpy as np
import scipy
import joblib
import sklearn
import lightgbm
import shap

results = {
    "python": sys.executable,
    "pythonVersion": sys.version.split()[0],
    "versions": {
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "sklearn": sklearn.__version__,
        "joblib": joblib.__version__,
        "lightgbm": lightgbm.__version__,
        "shap": shap.__version__,
    },
    "artifacts": {},
    "failures": [],
}

if sklearn.__version__ != "1.8.0":
    results["failures"].append({
        "artifact": "scikit-learn",
        "reason": f"Expected scikit-learn==1.8.0, found {sklearn.__version__}",
    })

tree_specs = [
    ("randomForest", "models/random_forest_efficiency_v1.joblib", 128),
    ("gradientBoosting", "models/xgboost_efficiency_v1.joblib", 128),
    ("lightgbm", "models/lightgbm_efficiency_v1.joblib", 128),
]

for key, rel_path, expected_features in tree_specs:
    if not os.path.exists(rel_path):
        reason = f"Missing model artifact file: {rel_path}"
        results["artifacts"][key] = {"path": rel_path, "status": "failed", "reason": reason}
        results["failures"].append({"artifact": rel_path, "reason": reason})
        continue
    try:
        obj = joblib.load(rel_path)
        n_feat = getattr(obj, "n_features_in_", None)
        sk_ver = getattr(obj, "__getstate__", lambda: {})().get("_sklearn_version")
        if expected_features is not None and n_feat != expected_features:
            reason = f"Incompatible n_features_in_: expected {expected_features}, got {n_feat}"
            results["artifacts"][key] = {"path": rel_path, "status": "failed", "reason": reason}
            results["failures"].append({"artifact": rel_path, "reason": reason})
            continue
        results["artifacts"][key] = {
            "path": rel_path,
            "status": "ok",
            "estimator": type(obj).__name__,
            "nFeaturesIn": n_feat,
            "serializedSklearnVersion": sk_ver,
        }
    except Exception as exc:
        reason = f"{type(exc).__name__}: {exc}"
        results["artifacts"][key] = {"path": rel_path, "status": "failed", "reason": reason}
        results["failures"].append({"artifact": rel_path, "reason": reason})

deep_path = "models/deepspcas9_cnn_v2.pt"
try:
    import torch
    results["versions"]["torch"] = torch.__version__
    if not os.path.exists(deep_path):
        reason = f"Missing checkpoint file: {deep_path}"
        results["artifacts"]["deepSpCas9"] = {"path": deep_path, "status": "failed", "reason": reason}
        results["failures"].append({"artifact": deep_path, "reason": reason})
    else:
        ckpt = torch.load(deep_path, map_location="cpu", weights_only=False)
        results["artifacts"]["deepSpCas9"] = {
            "path": deep_path,
            "status": "ok",
            "format": "state_dict_wrapper" if isinstance(ckpt, dict) else type(ckpt).__name__,
        }
except Exception as exc:
    results["versions"]["torch"] = f"unavailable ({exc})"
    results["artifacts"]["deepSpCas9"] = {
        "path": deep_path,
        "status": "unavailable",
        "reason": f"{type(exc).__name__}: {exc}",
    }

print(json.dumps(results))
if results["failures"]:
    sys.exit(1)
`;
  const check = run(pyBin, ["-c", verifyScript]);
  if (check.stdout && check.stdout.trim()) {
    console.log(`[TargetX Python Setup] Artifact & dependency report: ${check.stdout.trim()}`);
  }
  if (check.status !== 0) {
    throw new Error(`Python ML artifact verification failed:\n${check.stderr || check.stdout}`);
  }

  const smokePayload = JSON.stringify([
    { id: "smoke_1", sequence30: "AAAACTGTGAGTGTGGGACCTGCTGGGGGC" },
  ]);
  const rfRes = run(pyBin, [path.join("server", "ml", "predict_rf.py")], { input: smokePayload });
  if (rfRes.status !== 0) {
    throw new Error(`predict_rf.py smoke test failed:\n${rfRes.stderr || rfRes.stdout}`);
  }
  const rfJson = JSON.parse(rfRes.stdout);
  if (rfJson.status !== "success") {
    throw new Error(`predict_rf.py returned non-success status: ${rfRes.stdout}`);
  }
  const p0 = rfJson.predictions[0];
  for (const field of ["randomForestScore", "xgboostScore", "lightgbmScore", "ensembleScore"]) {
    if (typeof p0?.[field] !== "number" || !Number.isFinite(p0[field])) {
      throw new Error(`predict_rf.py invalid ${field}: ${JSON.stringify(p0)}`);
    }
  }
  const expectedEns = 0.5 * p0.lightgbmScore + 0.35 * p0.xgboostScore + 0.15 * p0.randomForestScore;
  if (Math.abs(p0.ensembleScore - expectedEns) > 1e-4) {
    throw new Error(`Ensemble formula mismatch: got ${p0.ensembleScore}, expected ${expectedEns}`);
  }
  console.log("[TargetX Python Setup] predict_rf.py smoke test PASSED:", JSON.stringify(p0));

  const deepRes = run(pyBin, [path.join("server", "ml", "predict_deepspcas9.py")], {
    input: smokePayload,
  });
  if (deepRes.status === 0 && deepRes.stdout) {
    const deepJson = JSON.parse(deepRes.stdout);
    console.log(
      `[TargetX Python Setup] predict_deepspcas9.py status=${deepJson.status}:`,
      JSON.stringify(deepJson.predictions?.[0] ?? deepJson.error)
    );
  }

  const shapRes = run(pyBin, [path.join("server", "ml", "predict_shap.py")], {
    input: smokePayload,
  });
  if (shapRes.status !== 0) {
    throw new Error(`predict_shap.py smoke test failed:\n${shapRes.stderr || shapRes.stdout}`);
  }
  const shapJson = JSON.parse(shapRes.stdout);
  if (shapJson.status !== "success" || !Array.isArray(shapJson.explanations) || !shapJson.explanations[0]?.features?.length) {
    throw new Error(`predict_shap.py returned unexpected output: ${shapRes.stdout}`);
  }
  console.log(
    "[TargetX Python Setup] predict_shap.py smoke test PASSED:",
    JSON.stringify({
      status: shapJson.status,
      explainedCount: shapJson.explainedCount,
      shapSumPlusExpected: shapJson.explanations[0].shapSumPlusExpected,
    })
  );
}

function main() {
  const base = findBasePython();
  if (!base) {
    throw new Error(
      "No Python interpreter found on PATH (checked PYTHON_PATH, python3, python). Cannot configure Stage 5 ML runtime."
    );
  }
  console.log(`[TargetX Python Setup] Found Python ${base.version} at ${base.executable}`);

  let targetPy = base.executable;
  if (verifyOnly) {
    for (const existing of getVenvPythonCandidates()) {
      if (fs.existsSync(existing)) {
        const info = probePythonBinary(existing);
        if (info) {
          targetPy = info.executable;
          break;
        }
      }
    }
  } else {
    targetPy = ensureTargetInterpreter(base);
    if (renderOnly && hasCoreMlPackages(targetPy)) {
      console.log(`[TargetX Python Setup] ${targetPy} already has scikit-learn==1.8.0 and core ML stack; skipping redundant pip install.`);
    } else {
      installDependencies(targetPy);
    }
  }
  verifyRuntime(targetPy);
}

try {
  main();
} catch (err) {
  console.error("[TargetX Python Setup] ERROR:", err instanceof Error ? err.message : err);
  process.exit(1);
}
