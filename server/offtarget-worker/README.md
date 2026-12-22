# TargetX Multi-Species Off-Target Worker (Idea A + Idea B)

Runs the low-memory (< 25 MB scanning RAM) exact bit-parallel CRISPR off-target scanner on a separate lightweight Docker service supporting all cellular TargetX organisms (`GRCh38`, `mm39`, `IRGSP-1.0`, `Zm-B73`, `IWGSC`, `Wm82`, `SL4.0`, `GRCz11`, `dm6`, `ce11`, `CriGri`, `K12`, `S288C`, `TAIR10`, `v5.5`).

## Endpoints
- `GET /health` — reports worker availability, supported assemblies, and locally cached genomes.
- `POST /jobs` & `GET /jobs/:jobId` — non-blocking async alignment with progress updates (avoids HTTP proxy timeouts for multi-GB genomes).
- `POST /align` — synchronous mismatch search endpoint (`<= 3` mismatches on `+ NGG` and `- CCN`).

## Deploy on Render (Second Service)
1. In Render Dashboard, click **New + -> Web Service** and connect the same GitHub repository.
2. Select **Language / Runtime: Docker**, **Root Directory:** `.`, **Dockerfile Path:** `server/offtarget-worker/Dockerfile`.
3. Set Environment Variables on the worker:
   - `TARGETX_GENOME_AUTO_FETCH=true`
   - `TARGETX_MAX_CACHE_MB=3500`
   - `TARGETX_OFFTARGET_WORKER_TOKEN=<generate a strong random secret>`
4. On your main **Target-X** Render Web Service, set:
   - `TARGETX_OFFTARGET_WORKER_URL=https://<your-worker-service>.onrender.com`
   - `TARGETX_OFFTARGET_WORKER_TOKEN=<the exact same secret>`
