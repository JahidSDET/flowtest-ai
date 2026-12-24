#!/usr/bin/env bash
# Shared helpers for install.sh, upgrade.sh, backup.sh, restore.sh and rotate-key.sh. Source it; do not run it.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${FLOWTEST_ENV_FILE:-$ROOT/.env}"
COMPOSE_FILE="$ROOT/docker-compose.yml"
# Where backups go: FLOWTEST_BACKUP_DIR, else BACKUP_DIR in .env (set by install.sh --backup-dir), else ./backups.
# A relative folder is relative to this install folder.
_bd="${FLOWTEST_BACKUP_DIR:-}"
if [[ -z $_bd && -f $ENV_FILE ]]; then
  _bd="$(grep -E '^BACKUP_DIR=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true)"
fi
_bd="${_bd:-backups}"
[[ $_bd == /* ]] || _bd="$ROOT/$_bd"
# shellcheck disable=SC2034 # used by the scripts that source this file
BACKUP_DIR="${_bd%/}"
unset _bd
# Seconds between health checks. Tests set it to 0.
POLL_SECONDS="${FLOWTEST_POLL_SECONDS:-3}"

say() { printf '%s\n' "$*"; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

need_docker() {
  command -v docker >/dev/null 2>&1 ||
    die "Docker is not installed. Install Docker Engine (Linux) or Docker Desktop (Windows, with WSL2), then run this again."
  docker compose version >/dev/null 2>&1 ||
    die "Docker Compose v2 is missing. Update Docker, or install the 'docker-compose-plugin' package."
  docker info >/dev/null 2>&1 ||
    die "Docker is installed but not running, or your user may not use it. Start Docker, or add your user to the 'docker' group and sign in again."
}

# docker compose for this install, always with the same project, file and .env.
dc() {
  docker compose --project-directory "$ROOT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

require_env_file() {
  [[ -f $ENV_FILE ]] || die "No .env found in $ROOT. Run ./install.sh first."
}

# env_get KEY -> value of KEY in .env (empty when missing). Surrounding quotes are removed.
env_get() {
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"
  line="${line#\"}"
  printf '%s' "$line"
}

# env_set KEY VALUE -> replaces the line (or appends it). The value goes through the environment, so
# characters like / & $ need no escaping. The file keeps its permissions.
env_set() {
  local tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  KEY="$1" VALUE="$2" awk '
    BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"]; done = 0 }
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$ENV_FILE" >"$tmp"
  chmod --reference="$ENV_FILE" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# env_unset KEY -> removes the line.
env_unset() {
  local tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  grep -v -E "^$1=" "$ENV_FILE" >"$tmp" || true
  chmod --reference="$ENV_FILE" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

random_base64() { openssl rand -base64 32; }
random_hex() { openssl rand -hex 24; }

# service_status SERVICE -> healthy | starting | unhealthy | running | exited | missing
service_status() {
  local cid
  cid="$(dc ps -q "$1" 2>/dev/null | head -n 1 || true)"
  [[ -n $cid ]] || {
    printf 'missing'
    return
  }
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || printf 'missing'
}

# wait_healthy SERVICE [SECONDS] -> 0 when the service is healthy (or running, when it has no health check).
wait_healthy() {
  local svc="$1" limit="${2:-240}" waited=0 status step="$POLL_SECONDS"
  ((step > 0)) || step=1 # tests poll without sleeping but still count down
  while ((waited <= limit)); do
    status="$(service_status "$svc")"
    case "$status" in
      healthy | running) return 0 ;;
      unhealthy | exited) return 1 ;;
    esac
    sleep "$POLL_SECONDS"
    waited=$((waited + step))
  done
  return 1
}

# wait_stack -> 0 when every service that must be up is healthy.
wait_stack() {
  local svc
  for svc in db api worker web caddy; do
    wait_healthy "$svc" "${1:-240}" || {
      warn "The $svc service is not healthy. See: docker compose logs $svc"
      return 1
    }
  done
}

# load_images FILE -> docker load for an offline install or upgrade.
load_images() {
  [[ -f $1 ]] || die "The image file $1 was not found."
  say "Loading images from $1 (this can take a few minutes)..."
  docker load -i "$1" >/dev/null
}

bundle_version() {
  if [[ -f $ROOT/VERSION ]]; then tr -d '[:space:]' <"$ROOT/VERSION"; else printf 'latest'; fi
}
