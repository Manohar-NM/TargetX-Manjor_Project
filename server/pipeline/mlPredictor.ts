/**
 * TargetX ML Predictor Node.js Adapter
 * Phase 3 Step 3B: Asynchronous Subprocess Bridge for Random Forest Inference
 *
 * Bridges the Node.js/Express pipeline to `server/ml/predict_rf.py` via asynchronous
 * non-blocking child_process.spawn.
 */

import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Project root is 2 levels up from server/pipeline
const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const PYTHON_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "predict_rf.py");
const DEEPSPCAS9_RUNNER_PATH = path.resolve(PROJECT_ROOT, "server", "ml", "predict_deepspcas9.py");

function getPythonBinary(overridePath?: string): string {
  return overridePath || process.env.PYTHON_PATH || "python";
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

export interface MlPredictionBatchResult {
  success: boolean;
  model: string;
  models?: {
    randomForest?: string;
    xgboost?: string;
    lightgbm?: string;
  };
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

/**
 * Executes asynchronous batch inference for gRNA 30-mers using multi-model
 * architecture (Random Forest, XGBoost, LightGBM).
 *
 * - Non-blocking: Uses child_process.spawn and promises
 * - Enforces timeout: Terminates subprocess if execution exceeds timeoutMs
 * - Graceful degradation: Returns null scores with error status if Python is unavailable
 *   or fails, ensuring the primary pipeline and heuristic scores never crash.
 */
export async function predictRandomForestScores(
  inputs: Candidate30merInput[],
  options: { timeoutMs?: number; pythonPath?: string } = {}
): Promise<MlPredictionBatchResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 30000;
  const pythonBin = options.pythonPath || process.env.PYTHON_PATH || "python";

  if (!inputs || inputs.length === 0) {
    return {
      success: true,
      model: "random_forest_efficiency_v1.joblib",
      scores: new Map(),
      xgboostScores: new Map(),
      lightgbmScores: new Map(),
      ensembleScores: new Map(),
      details: [],
      predictions: [],
      inferenceTimeMs: 0,
    };
  }

  return new Promise((resolve) => {
    let stdoutBuffer = "";
    let stderrBuffer = "";
    let isSettled = false;

    const child = spawn(pythonBin, [PYTHON_RUNNER_PATH], {
      cwd: PROJECT_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });

    const timer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        child.kill();
        const duration = Date.now() - startTime;
        console.warn(`[ML Predictor] Python subprocess timed out after ${timeoutMs}ms`);
        const fallback = createFallbackBatch(inputs, "timeout");

        resolve({
          success: false,
          model: "random_forest_efficiency_v1.joblib",
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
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
          model: "random_forest_efficiency_v1.joblib",
          scores: fallback.rfMap,
          xgboostScores: fallback.xgbMap,
          lightgbmScores: fallback.lgbMap,
          ensembleScores: fallback.ensMap,
          details: fallback.details,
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

        if (code !== 0) {
          console.warn(`[ML Predictor] Python process exited with code ${code}. Stderr: ${stderrBuffer.trim()}`);
          const fallback = createFallbackBatch(inputs, `exit_code_${code}`);

          resolve({
            success: false,
            model: "random_forest_efficiency_v1.joblib",
            scores: fallback.rfMap,
            xgboostScores: fallback.xgbMap,
            lightgbmScores: fallback.lgbMap,
            ensembleScores: fallback.ensMap,
            details: fallback.details,
            error: stderrBuffer.trim() || `Process exited with code ${code}`,
            inferenceTimeMs: duration,
          });
          return;
        }

        try {
          const parsed = JSON.parse(stdoutBuffer);
          if (parsed.status !== "success" || !Array.isArray(parsed.predictions)) {
            throw new Error(parsed.message || "Invalid output structure from Python runner");
          }

          const scoreMap = new Map<string, number | null>();
          const xgbMap = new Map<string, number | null>();
          const lgbMap = new Map<string, number | null>();
          const ensMap = new Map<string, number | null>();
          const details: MlPredictionItem[] = [];

          for (const item of parsed.predictions) {
            const rf = item.randomForestScore ?? null;
            const xgb = item.xgboostScore ?? null;
            const lgb = item.lightgbmScore ?? null;
            const ens = item.ensembleScore ?? null;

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

          resolve({
            success: true,
            model: parsed.model || "random_forest_efficiency_v1.joblib",
            models: parsed.models,
            scores: scoreMap,
            xgboostScores: xgbMap,
            lightgbmScores: lgbMap,
            ensembleScores: ensMap,
            details,
            predictions: details,
            inferenceTimeMs: duration,
          });
        } catch (parseErr) {
          console.warn("[ML Predictor] Failed to parse Python stdout JSON:", parseErr, stdoutBuffer);
          const fallback = createFallbackBatch(inputs, "json_parse_error");

          resolve({
            success: false,
            model: "random_forest_efficiency_v1.joblib",
            scores: fallback.rfMap,
            xgboostScores: fallback.xgbMap,
            lightgbmScores: fallback.lgbMap,
            ensembleScores: fallback.ensMap,
            details: fallback.details,
            predictions: fallback.details,
            error: (parseErr as Error).message,
            inferenceTimeMs: duration,
          });
        }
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
        resolve({
          success: false,
          model: "random_forest_efficiency_v1.joblib",
          scores: new Map(),
          xgboostScores: new Map(),
          lightgbmScores: new Map(),
          ensembleScores: new Map(),
          details: [],
          predictions: [],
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
  inferenceTimeMs: number = 0
): DeepSpCas9BatchResult {
  const scored = details.filter((d) => d.deepSpCas9Score !== null).length;
  const failed = details.length - scored;
  return {
    success,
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

/**
 * Executes asynchronous batch inference for gRNA 30-mers using the DeepSpCas9 v2
 * research model (Kim et al., 2019, HEK293T physical indel frequency predictor).
 *
 * - Standalone research track: Completely isolated from primary tree ensemble
 * - Non-blocking: Uses child_process.spawn and promises
 * - Strict timeout: Enforces 30-second execution window
 * - Zero score fabrication: Returns explicit null for missing/failed predictions
 * - Error resilient: Primary pipeline continues unaffected if research model fails
 */
export async function predictDeepSpCas9Scores(
  inputs: Candidate30merInput[],
  options: { timeoutMs?: number; pythonPath?: string; checkpointPath?: string } = {}
): Promise<DeepSpCas9BatchResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 30000;
  const pythonBin = getPythonBinary(options.pythonPath);

  if (!inputs || inputs.length === 0) {
    return makeDeepSpCas9Result(true, "deepspcas9_cnn_v2.pt", new Map(), [], undefined, 0);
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
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });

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

          resolve(
            makeDeepSpCas9Result(
              parsed.status === "success",
              parsed.model || "deepspcas9_cnn_v2.pt",
              scoreMap,
              details,
              parsed.error || (code !== 0 ? stderrBuffer.trim() : undefined),
              duration
            )
          );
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

