# Worker image for Railway. Build from the repository root:
#   docker build -f infra/worker.Dockerfile -t growth-os-worker .
# Whole directories are copied (never file lists) so new files are never forgotten.
FROM node:22-slim

# tini reaps child processes and forwards SIGTERM so shutdown is graceful. It also reaps helper processes the
# headless browser orphans (without it they pile up as zombies until the container cannot fork).
# chromium + ffmpeg render carousels (PNG, PDF, MP4); slides embed their own Latin font. fonts-noto-core draws Hindi,
# Tamil, Bengali and the other scripts that font does not have (without it those words come out as empty boxes).
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates chromium ffmpeg fonts-liberation fonts-noto-core     && rm -rf /var/lib/apt/lists/*
RUN corepack enable

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages ./packages
COPY apps/worker ./apps/worker

RUN pnpm install --frozen-lockfile --filter @growth-os/worker...

ENV NODE_ENV=production
ENV PORT=8080
# The system Chromium (puppeteer-core never downloads its own). Its sandbox needs kernel features the container
# does not give a non-root user, so it is switched off here only; slide pages are locked down by the renderer
# (no network, only our own script, all text escaped).
ENV CHROME_BIN=/usr/bin/chromium
ENV CHROME_NO_SANDBOX=1
ENV FFMPEG_BIN=/usr/bin/ffmpeg
EXPOSE 8080

USER node
WORKDIR /app/apps/worker
ENTRYPOINT ["/usr/bin/tini", "--"]
# Start the worker directly (no package manager at runtime: nothing is downloaded when the container starts).
CMD ["node_modules/.bin/tsx", "src/index.ts"]
