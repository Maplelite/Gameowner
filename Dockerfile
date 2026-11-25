# check=skip=SecretsUsedInArgOrEnv
# One image for a deployed game (B9.0b): the game server, the game client and the editor,
# all on one port. Railway builds it from here (railway.json); docs/deploy.md has the steps.
# Started with DATABASE_URL, SECRETS_KEY and PORT, it migrates the database, seeds a new
# one, and serves the game at /, the editor at /editor/, the API, /healthz and /ws.
#
# A build machine behind a proxy that re-signs TLS can pass its certificates as the build
# secret `ca` (docker build --secret id=ca,src=<file>); nothing else needs it.

FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
    && npm install --global --no-fund --no-audit pnpm@10.28.0

FROM base AS build
# The packages first, from the lockfile only, so a change to the code reuses them.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi \
    && pnpm fetch
COPY . .
# Everything, development tools too: the server runs its TypeScript through tsx.
RUN pnpm install --offline --frozen-lockfile
RUN pnpm --filter @mmorpg/client-web build && pnpm --filter @mmorpg/editor build

FROM base
# A live server behind Railway's HTTPS proxy, seeding a new database with the game (the
# opening, levels 1 to 40), serving both apps.
# Players go straight in (the second password is theirs to turn on); staff still need an
# authenticator code in production. Any of these can be changed in Railway's variables.
ENV NODE_ENV=production
ENV SERVER_ROLE=live
ENV TRUST_PROXY=1
ENV SEED_EMPTY=1
ENV GAME_WORLD=opening
ENV DEMO_WORLD=0
ENV SECOND_PASSWORD=optional
ENV CLIENT_DIR=packages/client-web/dist
ENV EDITOR_DIR=packages/editor/dist
COPY --from=build --chown=node:node /app /app
USER node
# It listens on PORT (Railway sets it; 3000 when unset), so no port is fixed here.
# One process, so a stop (SIGTERM on a redeploy) reaches the server, which saves everyone.
CMD ["node", "--import", "tsx", "packages/core/src/main.ts"]
