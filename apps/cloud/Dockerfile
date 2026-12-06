# Build from the repository root: docker build -f apps/cloud/Dockerfile -t scuttle-cloud .
FROM oven/bun:1.4 AS builder
WORKDIR /src
COPY . .
RUN bun install --frozen-lockfile --ignore-scripts
RUN bun build apps/cloud/src/main.ts --target=bun --outfile /out/cloud.js

FROM oven/bun:1.4-slim
WORKDIR /app
COPY --from=builder /out/cloud.js /app/cloud.js
RUN mkdir -p /data && chown bun:bun /data
USER bun
ENV NODE_ENV=production \
    SCUTTLE_CLOUD_DB_PATH=/data/cloud.sqlite \
    SCUTTLE_CLOUD_HOST=0.0.0.0 \
    SCUTTLE_CLOUD_PORT=8787
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://127.0.0.1:${process.env.SCUTTLE_CLOUD_PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "/app/cloud.js"]
