# TargetX Production Multi-Stage Dockerfile
# Stage 1: Build Node.js client bundle and backend server
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# Enable pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

# Copy package manifests
COPY package.json pnpm-lock.yaml ./

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY . .

# Build production bundle (client assets -> dist/public, server -> dist/index.js)
RUN pnpm build

# Stage 2: Build Python ML virtual environment matching runner OS/Python ABI
FROM node:20-bookworm-slim AS ml-builder

WORKDIR /opt/venv

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create isolated virtual environment using Debian's python3 so symlinks match runner identically
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY requirements.txt /tmp/requirements.txt

# Install lightweight CPU-only PyTorch + Tree Ensemble + TreeSHAP stack
RUN pip install --no-cache-dir --upgrade pip setuptools wheel && \
    pip install --no-cache-dir -r /tmp/requirements.txt

# Verify installation in ml-builder
RUN /opt/venv/bin/python3 -c "import torch, lightgbm, sklearn, joblib, scipy, numpy, shap; print('ML dependencies compiled and verified successfully!')"

# Stage 3: Final Production Runner Image
FROM node:20-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV PROJECT_ROOT=/app
ENV PYTHON_PATH=/opt/venv/bin/python3
ENV PATH="/opt/venv/bin:$PATH"

# Install minimal system runtime libraries:
# - python3: matching Debian python3 runtime referenced by /opt/venv
# - libgomp1: required for LightGBM OpenMP multithreading
# - ca-certificates: required for secure HTTPS/TLS outbound requests
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    libgomp1 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Copy pre-built Python virtual environment
COPY --from=ml-builder /opt/venv /opt/venv

# Copy Node.js build artifacts and production dependencies
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

# Copy ML model checkpoints, inference runners, requirements, and SSL certificates
COPY --from=builder /app/requirements.txt ./requirements.txt
COPY --from=builder /app/models ./models
COPY --from=builder /app/server/ml ./server/ml
COPY --from=builder /app/certs ./certs

# Verify Python executable, inference scripts, model checkpoints, and package imports inside final runner
RUN /opt/venv/bin/python3 -c "import os, sys, torch, lightgbm, sklearn, joblib, scipy, numpy, shap; \
    assert os.path.exists('/app/models/random_forest_efficiency_v1.joblib'), 'RF model missing'; \
    assert os.path.exists('/app/models/xgboost_efficiency_v1.joblib'), 'XGB model missing'; \
    assert os.path.exists('/app/models/lightgbm_efficiency_v1.joblib'), 'LGB model missing'; \
    assert os.path.exists('/app/models/deepspcas9_cnn_v2.pt'), 'DeepSpCas9 model missing'; \
    assert os.path.exists('/app/server/ml/predict_rf.py'), 'predict_rf.py missing'; \
    assert os.path.exists('/app/server/ml/predict_deepspcas9.py'), 'predict_deepspcas9.py missing'; \
    assert os.path.exists('/app/server/ml/predict_shap.py'), 'predict_shap.py missing'; \
    print('All production ML checkpoints and inference scripts verified in container runner!')"

EXPOSE 3000

CMD ["node", "dist/index.js"]
