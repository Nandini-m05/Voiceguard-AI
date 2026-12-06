FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY src/backend/package.json src/backend/package.json
COPY src/frontend/package.json src/frontend/package.json
RUN npm ci --no-audit --no-fund
COPY src/ src/
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/src/ src/
COPY --from=build /app/package.json package.json
COPY db/ db/
COPY fixtures/ fixtures/
COPY docs/benchmarks/reference/ docs/benchmarks/reference/
RUN mkdir -p /run/voiceguard /evidence && chown node:node /run/voiceguard /evidence
USER node
EXPOSE 8080
CMD ["node", "src/backend/server.js"]
