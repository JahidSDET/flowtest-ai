#!/usr/bin/env bash
# Builds versioned Docker images. The extension package joins in M4.
set -euo pipefail
VERSION="${1:-$(node -p "require('./package.json').version")}"
docker build -f deploy/Dockerfile.api -t "ghcr.io/jahidsdet/flowtest-api:${VERSION}" .
docker build -f deploy/Dockerfile.web -t "ghcr.io/jahidsdet/flowtest-web:${VERSION}" .
echo "Built flowtest images ${VERSION}"
