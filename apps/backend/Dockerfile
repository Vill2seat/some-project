# Backend image. Build context must be the repository root (npm workspaces:
# apps/backend depends on the @mma-league/engine workspace), e.g.
#   docker build -f apps/backend/Dockerfile .
# or use apps/backend/docker-compose.prod.yml, which sets the context.

FROM node:20-alpine AS build
WORKDIR /repo

# Install with the full workspace manifest set first (layer cache).
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/backend/package.json apps/backend/
RUN npm ci

# Build only what the runtime needs: engine (workspace lib) and backend.
COPY packages/engine packages/engine
COPY apps/backend apps/backend
RUN npm run build -w @mma-league/engine && npm run build -w @mma/backend

# Drop dev dependencies (typescript, eslint, vitest, types) — node-pg-migrate
# and pg are production dependencies at the root, migrations run in runtime.
RUN npm prune --omit=dev

FROM node:20-alpine
WORKDIR /repo
ENV NODE_ENV=production

COPY --from=build /repo/package.json ./package.json
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/engine/package.json ./packages/engine/package.json
COPY --from=build /repo/packages/engine/dist ./packages/engine/dist
COPY --from=build /repo/apps/backend/package.json ./apps/backend/package.json
COPY --from=build /repo/apps/backend/dist ./apps/backend/dist
# SQL migration files are read by node-pg-migrate at container start.
COPY --from=build /repo/apps/backend/src/db/migrations ./apps/backend/src/db/migrations

# Migrations run first (node-pg-migrate, DATABASE_URL from the environment),
# then the server. The container fails fast if migrations fail.
CMD ["sh", "-c", "npm run migrate -w @mma/backend && exec node apps/backend/dist/server.js"]
