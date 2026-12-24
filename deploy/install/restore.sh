#!/usr/bin/env bash
# Restores the database and storage folder from a backup made by backup.sh.
# It first makes a safety backup of the current state, then replaces the data and restarts FlowTest.
#
#   ./restore.sh backups/flowtest-20261215-020000          asks you to confirm
#   ./restore.sh backups/flowtest-... --yes                no question (used by upgrade.sh)
#   Options: --no-safety (skip the safety backup)
#
# The install's .env must hold the encryption key the backup was made with (see its manifest.txt).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SRC="" YES=0 SAFETY=1
while (($#)); do
  case "$1" in
    --yes | -y) YES=1; shift ;;
    --no-safety) SAFETY=0; shift ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) die "Unknown option $1." ;;
    *) SRC="$1"; shift ;;
  esac
done
[[ -n $SRC ]] || die "Say which backup to restore, for example: ./restore.sh backups/flowtest-20261215-020000"
SRC="${SRC%/}"
[[ -d $SRC && -f $SRC/db.sql.gz && -f $SRC/storage.tar.gz ]] || die "$SRC is not a backup folder (db.sql.gz and storage.tar.gz are missing)."
require_env_file
need_docker

gzip -t "$SRC/db.sql.gz" || die "The database dump in this backup is damaged."
tar -tzf "$SRC/storage.tar.gz" >/dev/null || die "The storage archive in this backup is damaged."

if [[ -f $SRC/manifest.txt ]]; then
  BK_KEY="$(grep -E '^encryption_key_version=' "$SRC/manifest.txt" | cut -d= -f2 || true)"
  NOW_KEY="$(env_get ENCRYPTION_KEY_VERSION)"
  if [[ -n $BK_KEY && $BK_KEY != "${NOW_KEY:-1}" ]]; then
    warn "This backup was made with encryption key version $BK_KEY, but .env uses version ${NOW_KEY:-1}. Secret variables can only be read if .env also has the old key (ENCRYPTION_KEY_PREVIOUS). See keys/."
  fi
fi

if ((YES == 0)); then
  say "This replaces ALL current data (database and storage) with the backup $SRC."
  read -r -p "Type 'restore' to continue: " answer || true
  [[ ${answer:-} == restore ]] || die "Cancelled. Nothing was changed."
fi

PG_USER="$(env_get POSTGRES_USER)"; PG_USER="${PG_USER:-flowtest}"
PG_DB="$(env_get POSTGRES_DB)"; PG_DB="${PG_DB:-flowtest}"

dc up -d db
wait_healthy db 120 || die "The database service did not start. See: docker compose logs db"
if ((SAFETY)); then
  say "Making a safety backup of the current state first..."
  "$ROOT/backup.sh" --label pre-restore --no-prune >/dev/null || die "The safety backup failed, so nothing was changed. Fix that or use --no-safety."
fi

say "Stopping the app..."
dc stop caddy web worker api >/dev/null

say "Restoring the database..."
dc exec -T db psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$PG_DB\" WITH (FORCE)" -c "CREATE DATABASE \"$PG_DB\"" </dev/null
gzip -dc "$SRC/db.sql.gz" | dc exec -T db psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 --single-transaction -q >/dev/null

say "Restoring the storage folder..."
dc run --rm --no-deps -T --entrypoint sh api -c 'find /data/storage -mindepth 1 ! -name .backup-status.json -delete && tar -xzf - -C /data/storage' <"$SRC/storage.tar.gz"

say "Starting FlowTest..."
dc up -d --remove-orphans
wait_stack 300 || die "The data was restored, but FlowTest is not healthy yet. See: docker compose logs"
say "Restore finished."
