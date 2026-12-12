# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY --from=jumbo-source /package.json /package-lock.json /tsconfig.json ./
RUN npm ci --ignore-scripts
COPY --from=jumbo-source /src/ ./src/
RUN npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 JUMBO_TOKENS_FILE=/data/tokens.json
COPY --from=builder /app/package.json /app/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir /data && chown node:node /data
COPY --from=builder /app/dist ./dist
COPY deploy/jumbo-server.mjs deploy/jumbo-saved-lists.mjs deploy/jumbo-list-sync.mjs deploy/jumbo-products.mjs ./
USER node
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "jumbo-server.mjs"]
