#!/usr/bin/env bash
# The same checks as the CI "check" job, run on your own machine so a pull request is green before it
# uses any GitHub Actions minutes. Needs Postgres reachable at DATABASE_URL (the dev one from
# docker-compose is fine). Add --full for the install-script checks too (needs shellcheck).
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="${DATABASE_URL:-postgresql://flowtest:flowtest@localhost:5432/flowtest}"
export TURBO_TELEMETRY_DISABLED=1

pnpm install --frozen-lockfile
pnpm gen
git diff --exit-code -- . ':(exclude)pnpm-lock.yaml' || { echo "Generated files are stale: commit the output of 'pnpm gen'."; exit 1; }
pnpm lint
pnpm typecheck
pnpm --filter @flowtest/db migrate:deploy
pnpm test
pnpm build

if [ "${1:-}" = "--full" ]; then
  shellcheck -x -S warning deploy/install/*.sh deploy/install/test/*.sh deploy/release.sh
  bash deploy/install/test/scripts.test.sh
fi
echo "Local checks passed. E2E, docker and install-bundle still run in CI when you label the PR full-ci or merge."
