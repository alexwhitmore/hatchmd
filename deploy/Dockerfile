# syntax=docker/dockerfile:1
# Two images from one build:
#   docker build -f deploy/Dockerfile --target server -t hatch-server .
#   docker build -f deploy/Dockerfile --target web --build-arg HATCH_API_URL=https://api.example.com -t hatch-web .
#   docker build -f deploy/Dockerfile --target runner -t hatch-runner .   (routines, docs/routines.md)

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS build
# Node 26 ships without Corepack, so it comes from npm. It then installs the pnpm in package.json
RUN npm install -g --no-audit --no-fund corepack@0.37.0 && corepack enable
WORKDIR /src
COPY . .
# No install scripts: better-sqlite3 ships prebuilt binaries (its implicit node-gyp step would need Python),
# and the server image needs no Electron download
RUN pnpm install --frozen-lockfile --ignore-scripts
# The web app is told where the server is when it's built
ARG HATCH_API_URL=""
# Crash reports from the app (docs/errors.md). Off when empty
ARG HATCH_ERROR_DSN=""
ARG HATCH_RELEASE=""
# "showcase" starts new visitors in a fuller example vault (fixtures/showcase-vault)
ARG HATCH_STARTER=""
RUN cd apps/web && VITE_HATCH_SERVER="$HATCH_API_URL" VITE_HATCH_ERROR_DSN="$HATCH_ERROR_DSN" VITE_HATCH_RELEASE="$HATCH_RELEASE" VITE_HATCH_STARTER="$HATCH_STARTER" npx vite build --outDir /out/app --logLevel warn
RUN pnpm --filter @hatch/server build && mkdir -p /out/server && cp apps/server/dist/server.mjs apps/server/dist/admin.mjs /out/server/
RUN pnpm --filter @hatch/runner build && mkdir -p /out/runner && cp packages/runner/dist/hatch-runner.mjs /out/runner/
# The only native module. It ships a prebuilt binary for this base image
RUN cd /out/server && npm init -y >/dev/null && npm install --omit=dev --no-audit --no-fund --ignore-scripts better-sqlite3@$(node -p "require('/src/apps/server/node_modules/better-sqlite3/package.json').version")

# Continuous backups (deploy/litestream.yml). Its image also has the CA certificates the slim Node image lacks.
FROM litestream/litestream:0.5.19-scratch@sha256:13ad722125cd60391a24fc762fca52edcfe5b57330f4f16e94af0ea1f8b071fe AS litestream

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS server
ENV NODE_ENV=production PORT=8787 HATCH_DB=/data/hatch.db HATCH_TRUST_PROXY=1
WORKDIR /app
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY --from=litestream /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY deploy/litestream.yml /etc/litestream.yml
COPY deploy/start.sh /app/start.sh
COPY --from=build /out/server/ ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:8787/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["/app/start.sh"]

# Runs a vault's routines (docs/routines.md, deploy/runner.compose.yml). Mount the vault at /vault and
# runner.json with the runner's data at /runner, outside the vault. No ports: it only reaches out.
FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS runner
ENV NODE_ENV=production HATCH_RUNNER_CONFIG=/runner/runner.json TZ=UTC
WORKDIR /app
COPY --from=build /out/runner/hatch-runner.mjs ./
USER node
CMD ["node", "/app/hatch-runner.mjs"]

# The web app on plain HTTP, for a proxy that adds HTTPS in front (Coolify). Before `web`, so a build
# without --target still gets the usual image
FROM caddy:2.11@sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b AS web-plain
COPY deploy/tailnet/Caddyfile /etc/caddy/Caddyfile
COPY deploy/web-start.sh /usr/local/bin/web-start.sh
COPY --from=build /out/app /srv/app
VOLUME /srv/assets
CMD ["/usr/local/bin/web-start.sh"]

FROM caddy:2.11@sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY deploy/web-start.sh /usr/local/bin/web-start.sh
COPY --from=build /out/app /srv/app
# Earlier builds' code, for tabs opened before a deploy (see web-start.sh)
VOLUME /srv/assets
CMD ["/usr/local/bin/web-start.sh"]
