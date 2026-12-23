#!/usr/bin/env bash
# Builds versioned Docker images, the Chrome recorder package and the install bundle.
#
#   bash deploy/release.sh [VERSION] [--offline] [--all-browsers]
#
# Writes to release/:
#   flowtest-recorder-<version>.zip       the Chrome extension
#   flowtest-install-<version>.tar.gz     install.sh, upgrade.sh, backup.sh, restore.sh, rotate-key.sh, cleanup-images.sh, compose file, guides
#   flowtest-images-<version>.tar         (--offline) every image, for servers without internet: docker load
#
# --all-browsers also builds flowtest-worker-browsers (Firefox, WebKit and Edge) and adds it to the offline file.
set -euo pipefail
VERSION=""
OFFLINE=0
ALL_BROWSERS=0
for arg in "$@"; do
  case "$arg" in
    --offline) OFFLINE=1 ;;
    --all-browsers) ALL_BROWSERS=1 ;;
    -*) echo "Unknown option $arg" >&2; exit 1 ;;
    *) VERSION="$arg" ;;
  esac
done
VERSION="${VERSION:-$(node -p "require('./package.json').version")}"

docker build -f deploy/Dockerfile.api -t "ghcr.io/jahidsdet/flowtest-api:${VERSION}" .
docker build -f deploy/Dockerfile.worker -t "ghcr.io/jahidsdet/flowtest-worker:${VERSION}" .
EXTRA_IMAGES=()
if [[ $ALL_BROWSERS -eq 1 ]]; then
  EXTRA_IMAGES=("ghcr.io/jahidsdet/flowtest-worker-browsers:${VERSION}")
  docker build -f deploy/Dockerfile.worker --build-arg BROWSERS="chromium firefox webkit msedge" -t "${EXTRA_IMAGES[0]}" .
fi
docker build -f deploy/Dockerfile.web -t "ghcr.io/jahidsdet/flowtest-web:${VERSION}" .

pnpm --filter @flowtest/extension build
mkdir -p release
rm -f "release/flowtest-recorder-${VERSION}.zip"
(cd apps/extension/dist && zip -qr "../../../release/flowtest-recorder-${VERSION}.zip" .)

# The install bundle: scripts, compose file and the guides a client's admin needs.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/flowtest/docs"
cp deploy/install/{install.sh,upgrade.sh,backup.sh,restore.sh,rotate-key.sh,cleanup-images.sh,lib.sh,docker-compose.yml,Caddyfile,.env.example} "$STAGE/flowtest/"
cp docs/INSTALL.md docs/ADMIN_GUIDE.md docs/USER_GUIDE.md docs/EXERCISES.md "$STAGE/flowtest/docs/"
echo "${VERSION}" >"$STAGE/flowtest/VERSION"
chmod +x "$STAGE"/flowtest/*.sh
tar -C "$STAGE" -czf "release/flowtest-install-${VERSION}.tar.gz" flowtest

if [[ $OFFLINE -eq 1 ]]; then
  docker pull postgres:16-alpine
  docker pull caddy:2-alpine
  docker save -o "release/flowtest-images-${VERSION}.tar" \
    "ghcr.io/jahidsdet/flowtest-api:${VERSION}" \
    "ghcr.io/jahidsdet/flowtest-worker:${VERSION}" \
    "ghcr.io/jahidsdet/flowtest-web:${VERSION}" \
    ${EXTRA_IMAGES[@]+"${EXTRA_IMAGES[@]}"} \
    postgres:16-alpine caddy:2-alpine
fi
echo "Built flowtest ${VERSION}: images, recorder package and install bundle in release/"
