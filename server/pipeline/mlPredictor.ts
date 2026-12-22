/**
 * TargetX ML Predictor Node.js Adapter
 * Phase 3 Step 3B: Asynchronous Subprocess Bridge for Random Forest Inference
 *
 * Bridges the Node.js/Express pipeline to `server/ml/predict_rf.py` via asynchronous
 * non-blocking child_process.spawn.
 */

import { spawn, spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Dynamically resolve project root across development (server/pipeline) and production (dist)
function resolveProjectRoot(): string {
  if (process.env.PROJECT_ROOT && fs.existsSync(process.env.PROJECT_ROOT)) {
    return process.env.PROJECT_ROOT;
  }
  // When running bundled from dist/index.js, root is one level up (../)
  const candidateOneUp = path.resolve(__dirname, "..");
  if (fs.existsSync(path.resolve(candidateOneUp, "server", "ml", "predict_rf.py"))) {
    return candidateOneUp;
  }
  // When running from source at server/pipeline/mlPredictor.ts, root is two levels up (../../)
  const candidateTwoUp = path.resolve(__dirname, "..", "..");
  if (fs.existsSync(path.resolve(candidateTwoUp, "server", "ml", "predict_rf.py"))) {
    return candidateTwoUp;
  }
  return process.cwd();
}

const PROJECT_ROOT = resolveProjectRoot();
const PYTHON_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "predict_rf.py");
const DEEPSPCAS9_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "predict_deepspcas9.py");
const SHAP_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "predict_shap.py");
const WORKER_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "ml_worker.py");

function buildMlSubprocessEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONUNBUFFERED: "1",
    OMP_NUM_THREADS: process.env.OMP_NUM_THREADS || "1",
    MKL_NUM_THREADS: process.env.MKL_NUM_THREADS || "1",
    OPENBLAS_NUM_THREADS: process.env.OPENBLAS_NUM_THREADS || "1",
    NUMEXPR_NUM_THREADS: process.env.NUMEXPR_NUM_THREADS || "1",
  };
}

let cachedPythonResolution: { cacheKey: string; binary: string } | null = null;

export function clearPythonBinaryCache(): void {
  cachedPythonResolution = null;
}

function isPathLike(candidate: string): boolean {
  return path.isAbsolute(candidate) || candidate.includes("/") || candidate.includes("\\");
}

function probeExecutableRuns(candidate: string): boolean {
  const res = spawnSync(candidate, ["-c", "import sys; sys.exit(0)"], {
    cwd: PROJECT_ROOT,
    stdio: "ignore",
    timeout: 4000,
    windowsHide: true,
  });
  return res.status === 0;
}

function probeExecutableHasMlStack(candidate: string): boolean {
  const res = spawnSync(
    candidate,
    ["-c", "import numpy, scipy, joblib, sklearn, lightgbm; assert sklearn.__version__ == '1.8.0'"],
    {
      cwd: PROJECT_ROOT,
      stdio: "ignore",
      timeout: 8000,
      windowsHide: true,
    }
  );
  return res.status === 0;
}

/**
 * Deterministically resolves the Python executable for ML subprocesses.
 * - Honors explicit `overridePath` verbatim (preserving test/custom failure paths).
 * - Resolves relative or absolute `PYTHON_PATH` against `PROJECT_ROOT`.
 * - Probes `.venv` / `venv` / `/opt/venv` and system `python3` / `python` without
 *   blindly assuming any single binary exists, preferring an interpreter where
 *   the Stage 5 ML stack (`numpy`, `scipy`, `joblib`, `sklearn`, `lightgbm`) is installed.
 */
export function resolvePythonBinary(overridePath?: string): string {
  if (overridePath && overridePath.trim().length > 0) {
    return overridePath.trim();
  }

  const envRaw = (process.env.PYTHON_PATH || "").trim();
  const cacheKey = `${PROJECT_ROOT}::${envRaw}`;
  if (cachedPythonResolution && cachedPythonResolution.cacheKey === cacheKey) {
    return cachedPythonResolution.binary;
  }

  const candidates: string[] = [];
  if (envRaw) {
    candidates.push(isPathLike(envRaw) && !path.isAbsolute(envRaw) ? path.resolve(PROJECT_ROOT, envRaw) : envRaw);
  }

  if (process.platform === "win32") {
    candidates.push(
      path.resolve(PROJECT_ROOT, ".venv", "Scripts", "python.exe"),
      path.resolve(PROJECT_ROOT, "venv", "Scripts", "python.exe"),
      "python",
      "python3"
    );
  } else {
    candidates.push(
      path.resolve(PROJECT_ROOT, ".venv", "bin", "python3"),
      path.resolve(PROJECT_ROOT, ".venv", "bin", "python"),
      path.resolve(PROJECT_ROOT, "venv", "bin", "python3"),
      path.resolve(PROJECT_ROOT, "venv", "bin", "python"),
      "/opt/venv/bin/python3",
      "/opt/venv/bin/python",
      "/opt/render/project/src/.venv/bin/python3",
      "/opt/render/project/src/.venv/bin/python",
      "python3",
      "python",
      "/usr/bin/python3",
      "/usr/local/bin/python3"
    );
  }

  const seen = new Set<string>();
  const workingInterpreters: string[] = [];
  let chosen: string | null = null;

  for (const cand of candidates) {
    if (!cand || seen.has(cand)) continue;
    seen.add(cand);
    if (isPathLike(cand) && !fs.existsSync(cand)) continue;
    if (!probeExecutableRuns(cand)) continue;
    workingInterpreters.push(cand);
    if (probeExecutableHasMlStack(cand)) {
      chosen = cand;
      break;
    }
  }

  if (!chosen) {
    chosen = workingInterpreters[0] || (process.platform === "win32" ? "python" : "python3");
  }

  cachedPythonResolution = { cacheKey, binary: chosen };
  return chosen;
}

export function getPythonBinary(overridePath?: string): string {
  return resolvePythonBinary(overridePath);
}

/* ──────────────────────────────────────────────────────────────────────────────
   Warm Persistent Python ML Worker (Eliminates Repeated Cold-Starts)
   ────────────────────────────────────────────────────────────────────────────── */
type WorkerTaskType = "warmup" | "tree" | "deepspcas9" | "shap";

interface PendingWorkerRequest {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// Default to isolated per-stage subprocesses so 512 MB cloud instances (Render Free/Starter)
// release RF (~48 MB joblib) and PyTorch memory between stages. Opt-in via TARGETX_ENABLE_ML_WORKER=true.
let workerEnabled = process.env.TARGETX_ENABLE_ML_WORKER === "true";
let workerChild: ReturnType<typeof spawn> | null = null;
let workerReadyPromise: Promise<void> | null = null;
let workerStdoutRemainder = "";
let workerReqSeq = 0;
let workerWarmInfo: Record<string, unknown> | null = null;
const workerPending = new Map<string, PendingWorkerRequest>();

export function enableMlWorker(): void {
  workerEnabled = true;
}

export function disableMlWorker(): void {
  workerEnabled = false;
  shutdownMlWorker();
}

export function getMlWorkerStatus() {
  return {
    enabled: workerEnabled,
    running: Boolean(workerChild && !workerChild.killed),
    pendingCount: workerPending.size,
    warmInfo: workerWarmInfo,
  };
}

export function shutdownMlWorker(): void {
  const child = workerChild;
  workerChild = null;
  workerReadyPromise = null;
  workerStdoutRemainder = "";
  workerWarmInfo = null;
  for (const [, pending] of Array.from(workerPending.entries())) {
    clearTimeout(pending.timer);
    pending.reject(new Error("ML worker shut down"));
  }
  workerPending.clear();
  if (child && !child.killed) {
    try {
      child.stdin?.end();
      child.kill();
    } catch {}
  }
}

function failAllPendingWorkerRequests(reason: string): void {
  for (const [, pending] of Array.from(workerPending.entries())) {
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
  }
  workerPending.clear();
}

function ensurePersistentWorkerReady(): Promise<void> {
  if (!workerEnabled || !fs.existsSync(WORKER_RUNNER_PATH)) {
    return Promise.reject(new Error("Persistent ML worker disabled or missing"));
  }
  if (workerReadyPromise && workerChild && !workerChild.killed) {
    return workerReadyPromise;
  }

  const pythonBin = getPythonBinary();
  const child = spawn(pythonBin, [WORKER_RUNNER_PATH], {
    cwd: PROJECT_ROOT,
    stdio: ["pipe", "pipe", "pipe"],
    env: buildMlSubprocessEnv(),
  });
  workerChild = child;
  workerStdoutRemainder = "";

  workerReadyPromise = new Promise<void>((resolveReady, rejectReady) => {
    let settledReady = false;
    const readyTimer = setTimeout(() => {
      if (!settledReady) {
        settledReady = true;
        shutdownMlWorker();
        rejectReady(new Error("Persistent ML worker startup timed out"));
      }
    }, 30000);

    child.stdin?.on("error", () => {});

    child.stdout?.on("data", (chunk: Buffer) => {
      workerStdoutRemainder += chunk.toString("utf8");
      let nlIdx = workerStdoutRemainder.indexOf("\n");
      while (nlIdx !== -1) {
        const line = workerStdoutRemainder.slice(0, nlIdx).trim();
        workerStdoutRemainder = workerStdoutRemainder.slice(nlIdx + 1);
        if (line === "__WORKER_READY__") {
          if (!settledReady) {
            settledReady = true;
            clearTimeout(readyTimer);
            resolveReady();
          }
        } else if (line.length > 0) {
          try {
            const msg = JSON.parse(line);
            const reqId = typeof msg.reqId === "string" ? msg.reqId : null;
            if (reqId && workerPending.has(reqId)) {
              const entry = workerPending.get(reqId)!;
              workerPending.delete(reqId);
              clearTimeout(entry.timer);
              if (msg.ok) {
                entry.resolve(msg.data);
              } else {
                entry.reject(new Error(msg.error || "ML worker returned error"));
              }
            }
          } catch {
            // Ignore malformed NDJSON line
          }
        }
        nlIdx = workerStdoutRemainder.indexOf("\n");
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const txt = chunk.toString("utf8").trim();
      if (txt) console.warn(`[ML Worker stderr] ${txt}`);
    });

    child.on("error", (err) => {
      if (!settledReady) {
        settledReady = true;
        clearTimeout(readyTimer);
        rejectReady(err);
      }
      workerChild = null;
      workerReadyPromise = null;
      failAllPendingWorkerRequests(`Worker process error: ${err.message}`);
    });

    child.on("close", (code) => {
      if (!settledReady) {
        settledReady = true;
        clearTimeout(readyTimer);
        rejectReady(new Error(`Worker exited early with code ${code}`));
      }
      if (workerChild === child) {
        workerChild = null;
        workerReadyPromise = null;
      }
      failAllPendingWorkerRequests(`Worker exited with code ${code}`);
    });
  });

  return workerReadyPromise;
}

async function runPersistentWorkerTask(
  task: WorkerTaskType,
  payload: unknown,
  extras: { modelsDir?: string; checkpointPath?: string } = {},
  timeoutMs: number = 60000
): Promise<any> {
  await ensurePersistentWorkerReady();
  const child = workerChild;
  if (!child || !child.stdin || child.killed) {
    throw new Error("Persistent ML worker unavailable after ready check");
  }

  const reqId = `wreq_${++workerReqSeq}_${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      workerPending.delete(reqId);
      // Reset stuck worker cleanly so future requests start fresh
      shutdownMlWorker();
      reject(new Error(`ML worker task '${task}' timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    workerPending.set(reqId, { resolve, reject, timer });

    try {
      const wire = JSON.stringify({
        reqId,
        task,
        payload,
        modelsDir: extras.modelsDir,
        checkpointPath: extras.checkpointPath,
      });
      child.stdin!.write(`${wire}\n`);
    } catch (writeErr) {
      workerPending.delete(reqId);
      clearTimeout(timer);
      reject(writeErr as Error);
    }
  });
}

export async function warmUpMlWorker(): Promise<Record<string, unknown> | null> {
  try {
    enableMlWorker();
    const res = await runPersistentWorkerTask("warmup", [], {}, 45000);
    workerWarmInfo = res;
    console.log(
      `[ML Worker] Warmed up in memory: tree=[${(res?.treeModelsLoaded || []).join(",")}], shap=[${(res?.shapExplainersLoaded || []).join(",")}], deepSpCas9=${Boolean(res?.deepSpCas9Loaded)}`
    );
    return res;
  } catch (err) {
    console.warn("[ML Worker] Warm-up skipped (will use subprocess fallback):", (err as Error).message);
    return null;
  }
}

export interface Candidate30merInput {
  id: string;
  sequence30: string;
}

export interface MlPredictionItem {
  id: string;
  randomForestScore: number | null;
  xgboostScore: number | null;
  lightgbmScore: number | null;
  ensembleScore: number | null;
  status: string;
}

export type BatchInferenceStatus = "success" | "partial" | "error";

export interface MlPredictionBatchResult {
  success: boolean;
  status: BatchInferenceStatus;
  model: string;
  models?: {
    randomForest?: string;
    xgboost?: string;
    lightgbm?: string;
  };
  failedModels?: Record<string, string>;
  scores: Map<string, number | null>; // Primary Random Forest score for backward compatibility
  xgboostScores: Map<string, number | null>;
  lightgbmScores: Map<string, number | null>;
  ensembleScores: Map<string, number | null>;
  details: MlPredictionItem[];
  predictions?: MlPredictionItem[];
  error?: string;
  inferenceTimeMs: number;
}

export interface DeepSpCas9PredictionItem {
  id: string;
  sequence30?: string;
  deepSpCas9Score: number | null;
  status: string;
  error?: string;
}

export interface DeepSpCas9BatchResult {
  success: boolean;
  status: BatchInferenceStatus;
  model: string;
  scores: Map<string, number | null>;
  details: DeepSpCas9PredictionItem[];
  predictions?: DeepSpCas9PredictionItem[];
  summary?: {
    total: number;
    scored: number;
    failed: number;
  };
  error?: string;
  inferenceTimeMs: number;
}

export interface ShapFeatureAttribution {
  featureName: string;
  shapValue: number;
  featureValue: number;
  contribution: number;
  direction: "positive" | "negative";
}

export interface CandidateShapExplanation {
  id: string;
  status: string;
  attributionType: "tree_shap" | "heuristic" | "unavailable";
  modelUsed: string | null;
  expectedValue: number | null;
  shapSumPlusExpected: number | null;
  features: ShapFeatureAttribution[];
}

export interface TreeShapBatchResult {
  success: boolean;
  status: BatchInferenceStatus;
  attributionType: "tree_shap" | "unavailable";
  modelUsed: string | null;
  weights?: Record<string, number>;
  failedModels?: Record<string, string>;
  explainedCount: number;
  totalCount: number;
  explanations: CandidateShapExplanation[];
  error?: string;
  inferenceTimeMs: number;
}

/**
 * Creates empty fallback maps and details with null scores for all inputs.
 */
function createFallbackBatch(inputs: Candidate30merInput[], status: string) {
  const rfMap = new Map<string, number | null>();
  const xgbMap = new Map<string, number | null>();
  const lgbMap = new Map<string, number | null>();
  const ensMap = new Map<string, number | null>();
  const details: MlPredictionItem[] = inputs.map((item) => {
    rfMap.set(item.id, null);
    xgbMap.set(item.id, null);
    lgbMap.set(item.id, null);
    ensMap.set(item.id, null);
    return {
      id: item.id,
      randomForestScore: null,
      xgboostScore: null,
      lightgbmScore: null,
      ensembleScore: null,
      status,
    };
  });
  return { rfMap, xgbMap, lgbMap, ensMap, details };
}

function mapTreeParsedResult(
  parsed: any,
  duration: number,
  exitCode: number | null,
  stderrText: string
): MlPredictionBatchResult {
  const scoreMap = new Map<string, number | null>();
  const xgbMap = new Map<string, number | null>();
  const lgbMap = new Map<string, number | null>();
  const ensMap = new Map<string, number | null>();
  const details: MlPredictionItem[] = [];

  for (const item of parsed.predictions) {
    const rf = typeof item.randomForestScore === "number" ? item.randomForestScore : null;
    const xgb = typeof item.xgboostScore === "number" ? item.xgboostScore : null;
    const lgb = typeof item.lightgbmScore === "number" ? item.lightgbmScore : null;
    const ens = typeof item.ensembleScore === "number" ? item.ensembleScore : null;

    scoreMap.set(item.id, rf);
    xgbMap.set(item.id, xgb);
    lgbMap.set(item.id, lgb);
    ensMap.set(item.id, ens);

    details.push({
      id: item.id,
      randomForestScore: rf,
      xgboostScore: xgb,
      lightgbmScore: lgb,
      ensembleScore: ens,
      status: item.status || "ok",
    });
  }

  const batchStatus: BatchInferenceStatus =
    parsed.status === "success"
      ? "success"
      : parsed.status === "partial"
        ? "partial"
        : "error";
  const failedModels: Record<string, string> =
    parsed.failedModels && typeof parsed.failedModels === "object" ? parsed.failedModels : {};
  const errorDetail =
    parsed.message ||
    (Object.keys(failedModels).length > 0
      ? Object.entries(failedModels)
          .map(([k, v]) => `${k}: ${v}`)
          .join("; ")
      : exitCode !== 0 && exitCode !== null
        ? stderrText.trim() || `Process exited with code ${exitCode}`
        : undefined);

  return {
    success: batchStatus === "success",
    status: batchStatus,
    model: parsed.model || "random_forest_efficiency_v1.joblib",
    models: parsed.models,
    failedModels,
    scores: scoreMap,
    xgboostScores: xgbMap,
    lightgbmScores: lgbMap,
    ensembleScores: ensMap,
    details,
    predictions: details,
    error: errorDetail,
    inferenceTimeMs: duration,
  };
}

/**
 * Executes asynchronous batch inference for gRNA 30-mers using multi-model
 * architecture (Random Forest, XGBoost, LightGBM).
 *
 * - Prefers warm persistent Python worker when standard runtime applies
 * - Non-blocking: Uses child_process.spawn / NDJSON pipe and promises
 * - Enforces timeout: Terminates subprocess if execution exceeds timeoutMs
 * - Graceful degradation: Returns null scores with error status if Python is unavailable
 *   or fails, ensuring the primary pipeline and heuristic scores never crash.
 */
export async function predictRandomForestScores(
  inputs: Candidate30merInput[],
  options: { timeoutMs?: number; pythonPath?: string; modelsDir?: string } = {}
): Promise<MlPredictionBatchResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 60000;
  const pythonBin = getPythonBinary(options.pythonPath);

  if (!inputs || inputs.length === 0) {
    return {
      success: true,
      status: "success",
      model: "random_forest_efficiency_v1.joblib",
      failedModels: {},
      scores: new Map(),
      xgboostScores: new Map(),
      lightgbmScores: new Map(),
      ensembleScores: new Map(),
      details: [],
      predictions: [],
      inferenceTimeMs: 0,
    };
  }

  if (workerEnabled && !options.pythonPath) {
    try {
      const parsed = await runPersistentWorkerTask(
        "tree",
        inputs,
        { modelsDir: options.modelsDir },
        timeoutMs
      );
      if (parsed && Array.isArray(parsed.predictions)) {
        return mapTreeParsedResult(parsed, Date.now() - startTime, 0, "");
      }
    } catch (workerErr) {
      console.warn("[ML Predictor] Persistent worker fallback to subprocess:", (workerErr as Error).message);
    }
  }

  return new Promise((resolve) => {
    let stdoutBuffer = "";
    let stderrBuffer = "";
    let isSettled = false;

    const args = [PYTHON_RUNNER_PATH];
    if (options.modelsDir) {
      args.push("--models-dir", options.modelsDir);
    }

    const child = spawn(pythonBin, args, {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildMlSubprocessEnv(),
    });
    child.stdin.on("error", () => {});

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        child.kill();
        const duration = Date.now() - startTime;
        console.warn(`[ML Predictor] Python subprocess timed out after ${timeoutMs}ms`);
        const fallback = createFallbackBatch(inputs, "timeout");

        resolve({
          success: false,
          status: "error",
          model: "random_forest_efficiency_v1.joblib",
          failedModels: {
            randomForest: `timeout_${timeoutMs}ms`,
            xgboost: `timeout_${timeoutMs}ms`,
            lightgbm: `timeout_${timeoutMs}ms`,
          },
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
          predictions: fallback.details,
          error: `Execution timed out after ${timeoutMs}ms`,
          inferenceTimeMs: duration,
        });
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString("utf8");
    });

    child.on("error", (err: Error) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const duration = Date.now() - startTime;
        console.warn(`[ML Predictor] Failed to spawn Python process (${pythonBin}):`, err.message);

        const fallback = createFallbackBatch(inputs, "spawn_error");

        resolve({
          success: false,
          status: "error",
          model: "random_forest_efficiency_v1.joblib",
          failedModels: {
            randomForest: `spawn_error: ${err.message}`,
            xgboost: `spawn_error: ${err.message}`,
            lightgbm: `spawn_error: ${err.message}`,
          },
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
          predictions: fallback.details,
          error: `Spawn error: ${err.message}`,
          inferenceTimeMs: duration,
        });
      }
    });

    child.on("close", (code: number | null) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const duration = Date.now() - startTime;

        let parsed: any = null;
        try {
          if (stdoutBuffer.trim().length > 0) {
            parsed = JSON.parse(stdoutBuffer);
          }
        } catch {
          // Handled below
        }

        if (parsed && Array.isArray(parsed.predictions)) {
          resolve(mapTreeParsedResult(parsed, duration, code, stderrBuffer));
          return;
        }

        if (code !== 0) {
          console.warn(`[ML Predictor] Python process exited with code ${code}. Stderr: ${stderrBuffer.trim()}`);
          const fallback = createFallbackBatch(inputs, `exit_code_${code}`);

          resolve({
            success: false,
            status: "error",
            model: "random_forest_efficiency_v1.joblib",
            failedModels: parsed?.failedModels || {
              randomForest: `exit_code_${code}`,
              xgboost: `exit_code_${code}`,
              lightgbm: `exit_code_${code}`,
            },
            scores: fallback.rfMap,
            xgboostScores: fallback.xgbMap,
            lightgbmScores: fallback.lgbMap,
            ensembleScores: fallback.ensMap,
            details: fallback.details,
            predictions: fallback.details,
            error: parsed?.message || stderrBuffer.trim() || `Process exited with code ${code}`,
            inferenceTimeMs: duration,
          });
          return;
        }

        console.warn("[ML Predictor] Invalid or unparseable Python stdout JSON:", stdoutBuffer);
        const fallback = createFallbackBatch(inputs, "json_parse_error");

        resolve({
          success: false,
          status: "error",
          model: "random_forest_efficiency_v1.joblib",
          failedModels: {
            randomForest: "invalid_json_output",
            xgboost: "invalid_json_output",
            lightgbm: "invalid_json_output",
          },
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
          predictions: fallback.details,
          error: parsed?.message || "Invalid output structure from Python runner",
          inferenceTimeMs: duration,
        });
      }
    });

    // Write input payload to stdin and close stream
    try {
      child.stdin.write(JSON.stringify(inputs));
      child.stdin.end();
    } catch (writeErr) {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const fallback = createFallbackBatch(inputs, "write_error");
        resolve({
          success: false,
          status: "error",
          model: "random_forest_efficiency_v1.joblib",
          failedModels: {
            randomForest: (writeErr as Error).message,
            xgboost: (writeErr as Error).message,
            lightgbm: (writeErr as Error).message,
          },
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
          predictions: fallback.details,
          error: (writeErr as Error).message,
          inferenceTimeMs: Date.now() - startTime,
        });
      }
    }
  });
}

export const predictMultiModelScores = predictRandomForestScores;

function makeDeepSpCas9Result(
  success: boolean,
  model: string,
  scores: Map<string, number | null>,
  details: DeepSpCas9PredictionItem[],
  error?: string,
  inferenceTimeMs: number = 0,
  status?: BatchInferenceStatus
): DeepSpCas9BatchResult {
  const scored = details.filter((d) => d.deepSpCas9Score !== null).length;
  const failed = details.length - scored;
  const resolvedStatus: BatchInferenceStatus =
    status ?? (success ? "success" : scored > 0 ? "partial" : "error");
  return {
    success,
    status: resolvedStatus,
    model,
    scores,
    details,
    predictions: details,
    summary: {
      total: details.length,
      scored,
      failed,
    },
    error,
    inferenceTimeMs,
  };
}

/**
 * Creates empty fallback map and details with null scores for DeepSpCas9 research model.
 */
function createDeepSpCas9FallbackBatch(inputs: Candidate30merInput[], status: string) {
  const scoreMap = new Map<string, number | null>();
  const details: DeepSpCas9PredictionItem[] = inputs.map((item) => {
    scoreMap.set(item.id, null);
    return {
      id: item.id,
      sequence30: item.sequence30,
      deepSpCas9Score: null,
      status,
    };
  });
  return { scoreMap, details };
}

function mapDeepSpCas9ParsedResult(
  parsed: any,
  duration: number,
  exitCode: number | null,
  stderrText: string
): DeepSpCas9BatchResult {
  const scoreMap = new Map<string, number | null>();
  const details: DeepSpCas9PredictionItem[] = [];

  for (const item of parsed.predictions) {
    const score = typeof item.deepSpCas9Score === "number" ? item.deepSpCas9Score : null;
    scoreMap.set(item.id, score);
    details.push({
      id: item.id,
      sequence30: item.sequence30,
      deepSpCas9Score: score,
      status: item.status || (score !== null ? "ok" : "unavailable"),
      error: item.error,
    });
  }

  const deepStatus: BatchInferenceStatus =
    parsed.status === "success"
      ? "success"
      : parsed.status === "partial"
        ? "partial"
        : "error";

  return makeDeepSpCas9Result(
    deepStatus === "success",
    parsed.model || "deepspcas9_cnn_v2.pt",
    scoreMap,
    details,
    parsed.error || (exitCode !== 0 && exitCode !== null ? stderrText.trim() : undefined),
    duration,
    deepStatus
  );
}

/**
 * Executes asynchronous batch inference for gRNA 30-mers using the DeepSpCas9 v2
 * research model (Kim et al., 2019, HEK293T physical indel frequency predictor).
 *
 * - Prefers warm persistent Python worker when standard runtime applies
 * - Standalone research track: Completely isolated from primary tree ensemble
 * - Non-blocking: Uses child_process.spawn / NDJSON pipe and promises
 * - Strict timeout: Enforces configured execution window
 * - Zero score fabrication: Returns explicit null for missing/failed predictions
 * - Error resilient: Primary pipeline continues unaffected if research model fails
 */
export async function predictDeepSpCas9Scores(
  inputs: Candidate30merInput[],
  options: { timeoutMs?: number; pythonPath?: string; checkpointPath?: string } = {}
): Promise<DeepSpCas9BatchResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 60000;
  const pythonBin = getPythonBinary(options.pythonPath);

  if (!inputs || inputs.length === 0) {
    return makeDeepSpCas9Result(true, "deepspcas9_cnn_v2.pt", new Map(), [], undefined, 0);
  }

  if (workerEnabled && !options.pythonPath) {
    try {
      const parsed = await runPersistentWorkerTask(
        "deepspcas9",
        inputs,
        { checkpointPath: options.checkpointPath },
        timeoutMs
      );
      if (parsed && Array.isArray(parsed.predictions)) {
        return mapDeepSpCas9ParsedResult(parsed, Date.now() - startTime, 0, "");
      }
    } catch (workerErr) {
      console.warn(
        "[DeepSpCas9 Predictor] Persistent worker fallback to subprocess:",
        (workerErr as Error).message
      );
    }
  }

  return new Promise((resolve) => {
    let stdoutBuffer = "";
    let stderrBuffer = "";
    let isSettled = false;

    const args = [DEEPSPCAS9_RUNNER_PATH];
    if (options.checkpointPath) {
      args.push("--checkpoint", options.checkpointPath);
    }

    const child = spawn(pythonBin, args, {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildMlSubprocessEnv(),
    });
    child.stdin.on("error", () => {});

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        child.kill();
        const duration = Date.now() - startTime;
        console.warn(`[DeepSpCas9 Predictor] Python subprocess timed out after ${timeoutMs}ms`);
        const fallback = createDeepSpCas9FallbackBatch(inputs, "timeout");

        resolve(
          makeDeepSpCas9Result(
            false,
            "deepspcas9_cnn_v2.pt",
            fallback.scoreMap,
            fallback.details,
            `Execution timed out after ${timeoutMs}ms`,
            duration
          )
        );
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString("utf8");
    });

    child.on("error", (err: Error) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const duration = Date.now() - startTime;
        console.warn(`[DeepSpCas9 Predictor] Failed to spawn Python process (${pythonBin}):`, err.message);

        const fallback = createDeepSpCas9FallbackBatch(inputs, "spawn_error");

        resolve(
          makeDeepSpCas9Result(
            false,
            "deepspcas9_cnn_v2.pt",
            fallback.scoreMap,
            fallback.details,
            `Spawn error: ${err.message}`,
            duration
          )
        );
      }
    });

    child.on("close", (code: number | null) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const duration = Date.now() - startTime;

        // Try parsing runner JSON output first
        let parsed: any = null;
        try {
          if (stdoutBuffer.trim().length > 0) {
            parsed = JSON.parse(stdoutBuffer);
          }
        } catch {
          // stdout not valid JSON
        }

        if (parsed && Array.isArray(parsed.predictions)) {
          resolve(mapDeepSpCas9ParsedResult(parsed, duration, code, stderrBuffer));
          return;
        }

        if (code !== 0) {
          console.warn(`[DeepSpCas9 Predictor] Python process exited with code ${code}. Stderr: ${stderrBuffer.trim()}`);
          const fallback = createDeepSpCas9FallbackBatch(inputs, `exit_code_${code}`);

          resolve(
            makeDeepSpCas9Result(
              false,
              "deepspcas9_cnn_v2.pt",
              fallback.scoreMap,
              fallback.details,
              stderrBuffer.trim() || `Process exited with code ${code}`,
              duration
            )
          );
          return;
        }

        console.warn("[DeepSpCas9 Predictor] Failed to parse Python stdout JSON:", stdoutBuffer);
        const fallback = createDeepSpCas9FallbackBatch(inputs, "json_parse_error");

        resolve(
          makeDeepSpCas9Result(
            false,
            "deepspcas9_cnn_v2.pt",
            fallback.scoreMap,
            fallback.details,
            "Failed to parse runner JSON output",
            duration
          )
        );
      }
    });

    // Write input payload to stdin and close stream
    try {
      child.stdin.write(JSON.stringify(inputs));
      child.stdin.end();
    } catch (writeErr) {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const fallback = createDeepSpCas9FallbackBatch(inputs, "write_error");
        resolve(
          makeDeepSpCas9Result(
            false,
            "deepspcas9_cnn_v2.pt",
            fallback.scoreMap,
            fallback.details,
            (writeErr as Error).message,
            Date.now() - startTime
          )
        );
      }
    }
  });
}

function mapShapParsedResult(
  parsed: any,
  inputCount: number,
  duration: number,
  exitCode: number | null,
  stderrText: string
): TreeShapBatchResult {
  if (parsed && Array.isArray(parsed.explanations) && parsed.status !== "error") {
    const st: BatchInferenceStatus = parsed.status === "partial" ? "partial" : "success";
    return {
      success: st === "success",
      status: st,
      attributionType: "tree_shap",
      modelUsed: parsed.modelUsed || null,
      weights: parsed.weights,
      failedModels: parsed.failedModels,
      explainedCount: parsed.explainedCount ?? 0,
      totalCount: parsed.totalCount ?? inputCount,
      explanations: parsed.explanations,
      error: parsed.message,
      inferenceTimeMs: duration,
    };
  }
  return {
    success: false,
    status: "error",
    attributionType: "unavailable",
    modelUsed: null,
    failedModels: parsed?.failedModels,
    explainedCount: 0,
    totalCount: inputCount,
    explanations: parsed?.explanations || [],
    error: parsed?.message || stderrText.trim() || `TreeSHAP failed with exit code ${exitCode}`,
    inferenceTimeMs: duration,
  };
}

/**
 * Executes genuine TreeSHAP attribution via `ml_worker.py` (when active)
 * or `server/ml/predict_shap.py` using `shap.TreeExplainer` over the boosted tree models.
 */
export async function predictTreeShapAttributions(
  inputs: Candidate30merInput[],
  options: { timeoutMs?: number; pythonPath?: string; modelsDir?: string } = {}
): Promise<TreeShapBatchResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 60000;
  const pythonBin = getPythonBinary(options.pythonPath);

  if (!inputs || inputs.length === 0) {
    return {
      success: true,
      status: "success",
      attributionType: "tree_shap",
      modelUsed: "lightgbm_efficiency_v1.joblib + xgboost_efficiency_v1.joblib (GBR)",
      explainedCount: 0,
      totalCount: 0,
      explanations: [],
      inferenceTimeMs: 0,
    };
  }

  if (workerEnabled && !options.pythonPath) {
    try {
      const parsed = await runPersistentWorkerTask(
        "shap",
        inputs,
        { modelsDir: options.modelsDir },
        timeoutMs
      );
      if (parsed && Array.isArray(parsed.explanations)) {
        return mapShapParsedResult(parsed, inputs.length, Date.now() - startTime, 0, "");
      }
    } catch (workerErr) {
      console.warn(
        "[TreeSHAP Predictor] Persistent worker fallback to subprocess:",
        (workerErr as Error).message
      );
    }
  }

  return new Promise((resolve) => {
    let stdoutBuffer = "";
    let stderrBuffer = "";
    let isSettled = false;

    const args = [SHAP_RUNNER_PATH];
    if (options.modelsDir) {
      args.push("--models-dir", options.modelsDir);
    }

    const child = spawn(pythonBin, args, {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildMlSubprocessEnv(),
    });
    child.stdin.on("error", () => {});

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        child.kill();
        resolve({
          success: false,
          status: "error",
          attributionType: "unavailable",
          modelUsed: null,
          explainedCount: 0,
          totalCount: inputs.length,
          explanations: [],
          error: `TreeSHAP timed out after ${timeoutMs}ms`,
          inferenceTimeMs: Date.now() - startTime,
        });
      }
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString("utf8");
    });

    child.on("error", (err: Error) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        resolve({
          success: false,
          status: "error",
          attributionType: "unavailable",
          modelUsed: null,
          explainedCount: 0,
          totalCount: inputs.length,
          explanations: [],
          error: `Spawn error: ${err.message}`,
          inferenceTimeMs: Date.now() - startTime,
        });
      }
    });

    child.on("close", (code: number | null) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        const duration = Date.now() - startTime;
        try {
          const parsed = JSON.parse(stdoutBuffer);
          resolve(mapShapParsedResult(parsed, inputs.length, duration, code, stderrBuffer));
        } catch {
          resolve({
            success: false,
            status: "error",
            attributionType: "unavailable",
            modelUsed: null,
            explainedCount: 0,
            totalCount: inputs.length,
            explanations: [],
            error: stderrBuffer.trim() || `TreeSHAP invalid JSON output (exit ${code})`,
            inferenceTimeMs: duration,
          });
        }
      }
    });

    try {
      child.stdin.write(JSON.stringify(inputs));
      child.stdin.end();
    } catch (writeErr) {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timer);
        resolve({
          success: false,
          status: "error",
          attributionType: "unavailable",
          modelUsed: null,
          explainedCount: 0,
          totalCount: inputs.length,
          explanations: [],
          error: (writeErr as Error).message,
          inferenceTimeMs: Date.now() - startTime,
        });
      }
    }
  });
}

