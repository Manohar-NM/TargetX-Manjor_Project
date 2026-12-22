# TargetX Standalone Off-Target Worker (Idea A + Idea B)

Runs the low-memory (< 20 MB scanning RAM) exact bit-parallel CRISPR off-target scanner on a separate lightweight container holding verified genome FASTA assemblies (`datasets/genomes/irgsp-1.0/`).

## Endpoints
- `GET /health` — reports worker availability and staged genome assemblies.
- `POST /align` — performs genome-wide mismatch search (`<= 3` mismatches on `+ NGG` and `- CCN`).

## Connect Main TargetX App
Set environment variable on your main Render service:
```env
TARGETX_OFFTARGET_WORKER_URL=https://your-worker-url
TARGETX_OFFTARGET_WORKER_TOKEN=your-shared-secret
```
