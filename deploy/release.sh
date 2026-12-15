#!/usr/bin/env bash
# Builds versioned Docker images and the Chrome recorder package (release/flowtest-recorder-<version>.zip).
set -euo pipefail
VERSION="${1:-$(node -p "require('./package.json').version")}"
docker build -f deploy/Dockerfile.api -t "ghcr.io/jahidsdet/flowtest-api:${VERSION}" .
docker build -f deploy/Dockerfile.worker -t "ghcr.io/jahidsdet/flowtest-worker:${VERSION}" .
docker build -f deploy/Dockerfile.web -t "ghcr.io/jahidsdet/flowtest-web:${VERSION}" .
pnpm --filter @flowtest/extension build
mkdir -p release
rm -f "release/flowtest-recorder-${VERSION}.zip"
(cd apps/extension/dist && zip -qr "../../../release/flowtest-recorder-${VERSION}.zip" .)
echo "Built flowtest images and recorder package ${VERSION}"
