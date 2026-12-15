#!/usr/bin/env bash
# Backs up the database and the storage folder (screenshots, traces) into backups/flowtest-<date>/.
# Backups older than BACKUP_KEEP_DAYS (default 14, set in .env) are removed afterwards.
# The encryption key is NOT inside a backup. Keep keys/ somewhere safe, apart from the backups.
#
#   ./backup.sh [--label NAME] [--no-prune]      prints the folder it wrote
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

LABEL="" PRUNE=1
while (($#)); do
  case "$1" in
    --label) LABEL="${2:?--label needs a name}"; shift 2 ;;
    --no-prune) PRUNE=0; shift ;;
    -h | --help) sed -n '2,8p' "$0"; exit 0 ;;
    *) die "Unknown option $1." ;;
  esac
done
require_env_file
need_docker
[[ -z $LABEL || $LABEL =~ ^[A-Za-z0-9._-]+$ ]] || die "Use only letters, numbers, dots, dashes and underscores in --label."

PG_USER="$(env_get POSTGRES_USER)"; PG_USER="${PG_USER:-flowtest}"
PG_DB="$(env_get POSTGRES_DB)"; PG_DB="${PG_DB:-flowtest}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$BACKUP_DIR/flowtest-$STAMP${LABEL:+-$LABEL}"
umask 077
mkdir -p "$DEST"
COMPLETE=0
# A half-written backup is worse than none, so anything that stops the script removes it.
trap '((COMPLETE)) || rm -rf "$DEST"' EXIT

say "Backing up the database..."
dc exec -T db pg_dump -U "$PG_USER" --clean --if-exists --no-owner "$PG_DB" </dev/null | gzip >"$DEST/db.sql.gz"
gzip -t "$DEST/db.sql.gz" || die "The database dump is damaged. Nothing was kept."
[[ -s $DEST/db.sql.gz ]] || die "The database dump is empty. Is the db service running? Try: docker compose ps"

say "Backing up the storage folder..."
dc exec -T api tar -C /data/storage -czf - . </dev/null >"$DEST/storage.tar.gz"
tar -tzf "$DEST/storage.tar.gz" >/dev/null || die "The storage archive is damaged. Nothing was kept."

{
  echo "created=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "version=$(env_get FLOWTEST_VERSION)"
  echo "encryption_key_version=$(env_get ENCRYPTION_KEY_VERSION)"
  echo "label=$LABEL"
} >"$DEST/manifest.txt"
# shellcheck disable=SC2034 # read by the EXIT trap
COMPLETE=1

if ((PRUNE)); then
  KEEP="$(env_get BACKUP_KEEP_DAYS)"; KEEP="${KEEP:-14}"
  [[ $KEEP =~ ^[0-9]+$ ]] || die "BACKUP_KEEP_DAYS in .env must be a number of days."
  # Only folders this script made, never anything else in the folder.
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name 'flowtest-*' -mtime "+$KEEP" -exec rm -rf {} + 2>/dev/null || true
fi

say "Backup written to $DEST"
say "Reminder: the encryption key is not in this backup. Keep a copy of keys/ somewhere else."
