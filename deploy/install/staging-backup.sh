#!/usr/bin/env bash
# Nightly backup for a server that runs FlowTest as a Docker Compose project made by hand
# (for example our staging server), not with install.sh. Plain language, no options needed.
#
#   bash staging-backup.sh            back up now
#   bash staging-backup.sh --schedule back up now, then every night at 02:00
#
# Saves the database and the stored files (screenshots, traces) into ~/flowtest-backups/ and tells
# the app, so Admin > System health shows "Last backup". Keeps the newest 7 backups.
# The encryption key is NOT inside a backup. Keep a copy of it somewhere else.
set -euo pipefail

PROJECT="${FLOWTEST_PROJECT:-flowtest-staging}"
DIR="${BACKUP_DIR:-$HOME/flowtest-backups}"
KEEP="${BACKUP_KEEP:-7}"
DB="${PROJECT}-db-1"
API="${PROJECT}-api-1"

if [[ ${1:-} == --schedule ]]; then
  SELF="$DIR/staging-backup.sh"
  mkdir -p "$DIR"
  [[ $(readlink -f "$0") == "$SELF" ]] || cp "$0" "$SELF"
  chmod 700 "$SELF"
  LINE="0 2 * * * bash '$SELF' >> '$DIR/backup.log' 2>&1"
  { crontab -l 2>/dev/null | grep -v -F "$SELF" || true; echo "$LINE"; } | crontab -
  echo "Nightly backup scheduled for 02:00."
fi

umask 077
mkdir -p "$DIR"
DEST="$DIR/flowtest-$(date +%Y%m%d-%H%M%S)"
OK=0
trap '((OK)) || rm -rf "$DEST"' EXIT
mkdir -p "$DEST"

echo "Backing up the database..."
docker exec "$DB" pg_dump -U flowtest --clean --if-exists --no-owner flowtest | gzip >"$DEST/db.sql.gz"
gzip -t "$DEST/db.sql.gz"
[[ -s $DEST/db.sql.gz ]] || { echo "The database dump is empty."; exit 1; }

echo "Backing up the stored files..."
docker exec "$API" tar -C /data/storage --exclude=./.backup-status.json --exclude='./.health-*' -czf - . >"$DEST/storage.tar.gz"
tar -tzf "$DEST/storage.tar.gz" >/dev/null
# shellcheck disable=SC2034 # read by the EXIT trap above
OK=1

SIZE="$(du -sk "$DEST" | cut -f1)"
printf '{"createdAt":"%s","sizeBytes":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$((SIZE * 1024))" |
  docker exec -i "$API" sh -c 'cat >/data/storage/.backup-status.json' ||
  echo "Could not tell the app about this backup. The backup itself is fine."

# Keep only the newest $KEEP backups made by this script.
ls -1d "$DIR"/flowtest-* 2>/dev/null | sort -r | tail -n +"$((KEEP + 1))" | xargs -r rm -rf
echo "Backup saved in $DEST"
