#!/usr/bin/env bash
# Local development stack (docs/roadmap.md): postgres + redis via docker
# compose, migrations, backend on :3100, then the end-to-end scenario.
#
#   npm run dev:up          # from apps/backend (or npm run dev:up -w @mma/backend from the root)
#
# The backend stays up after the script; stop it with `npm run dev:down`.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-3100}"
BASE="http://127.0.0.1:${PORT}"
export ADMIN_KEY="${ADMIN_KEY:-dev-admin-key}"

echo "==> postgres + redis (docker compose)"
docker compose up -d
for i in $(seq 1 30); do
  if docker compose exec -T postgres pg_isready -U mma -d mma >/dev/null 2>&1; then break; fi
  sleep 1
done
docker compose exec -T postgres pg_isready -U mma -d mma >/dev/null

echo "==> migrations"
DATABASE_URL="${DATABASE_URL:-postgres://mma:mma@localhost:5432/mma}" npm run migrate

echo "==> build"
npm run build

if curl -sf "${BASE}/health" >/dev/null 2>&1; then
  echo "==> backend already running on ${BASE}"
else
  echo "==> starting backend on :${PORT}"
  DATABASE_URL="${DATABASE_URL:-postgres://mma:mma@localhost:5432/mma}" \
  REDIS_URL="${REDIS_URL:-redis://localhost:6379}" \
  PORT="${PORT}" \
  nohup node dist/server.js > /tmp/mma-backend.log 2>&1 &
  echo $! > /tmp/mma-backend.pid
  for i in $(seq 1 30); do
    if curl -sf "${BASE}/health" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  curl -sf "${BASE}/health" >/dev/null
  echo "==> backend up (pid $(cat /tmp/mma-backend.pid), log /tmp/mma-backend.log)"
fi

echo "==> end-to-end scenario"
node scripts/e2e.mjs "${BASE}"

echo
echo "Dev stack is ready: API on ${BASE} (stop with: kill \$(cat /tmp/mma-backend.pid) && docker compose down)"
