FROM node:20-bookworm-slim

WORKDIR /app

COPY package.json ./
COPY server/pipeline/streamingOfftargetScanner.ts ./server/pipeline/streamingOfftargetScanner.ts
COPY server/pipeline/offtargetScorer.ts ./server/pipeline/offtargetScorer.ts
COPY server/pipeline/genomeRegistry.ts ./server/pipeline/genomeRegistry.ts
COPY server/pipeline/genomeCatalog.ts ./server/pipeline/genomeCatalog.ts
COPY server/offtarget-worker/server.mjs ./server/offtarget-worker/server.mjs

# Bundle streaming scanner & multi-species catalog with zero external runtime dependencies
RUN npx --yes esbuild server/pipeline/streamingOfftargetScanner.ts \
    --bundle --platform=node --format=esm \
    --outfile=server/offtarget-worker/dist/scanner.mjs && \
    npx --yes esbuild server/pipeline/genomeCatalog.ts \
    --bundle --platform=node --format=esm \
    --outfile=server/offtarget-worker/dist/catalog.mjs

ENV PORT=8085
ENV HOST=0.0.0.0
ENV TARGETX_GENOME_AUTO_FETCH=true
EXPOSE 8085

CMD ["node", "server/offtarget-worker/server.mjs"]
