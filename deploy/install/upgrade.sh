#!/usr/bin/env bash
# Moves this install to another FlowTest version. It makes a backup, pulls the images, applies database
# migrations (the api image runs them on start) and checks health. If health fails, it goes back to the
# previous version and restores the backup, so a failed upgrade leaves you where you were.
# Test definitions are upgraded to the new format whenever they are read, so there is nothing more to run.
#
#   ./upgrade.sh 1.1.0
#   ./upgrade.sh 1.1.0 --offline flowtest-images-1.1.0.tar
#   Options: --no-backup (only if you backed up yourself)
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

NEW="" OFFLINE="" BACKUP=1
while (($#)); do
  case "$1" in
    --offline) OFFLINE="${2:?--offline needs a file}"; shift 2 ;;
    --no-backup) BACKUP=0; shift ;;
    -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
    -*) die "Unknown option $1." ;;
    *) NEW="$1"; shift ;;
  esac
done
[[ -n $NEW ]] || NEW="$(bundle_version)"
[[ $NEW =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "'$NEW' is not a version number. Use something like 1.1.0."
require_env_file
need_docker

OLD="$(env_get FLOWTEST_VERSION)"
[[ -n $OLD ]] || die ".env has no FLOWTEST_VERSION. Was this install made with install.sh?"
if [[ $OLD == "$NEW" ]]; then say "Already on $NEW. Nothing to do."; exit 0; fi

BACKUP_PATH=""
if ((BACKUP)); then
  say "Backing up before the upgrade..."
  BACKUP_PATH="$("$ROOT/backup.sh" --label "pre-upgrade-$OLD" --no-prune | sed -n 's/^Backup written to //p')"
  [[ -n $BACKUP_PATH && -d $BACKUP_PATH ]] || die "The backup failed, so nothing was changed."
fi

rollback() {
  warn "The upgrade to $NEW failed. Going back to $OLD..."
  env_set FLOWTEST_VERSION "$OLD"
  if [[ -n $BACKUP_PATH ]]; then
    # The new version may already have changed the database, so the data goes back too.
    "$ROOT/restore.sh" "$BACKUP_PATH" --yes --no-safety ||
      die "Rolling back failed too. Your backup is safe at $BACKUP_PATH; restore it by hand with ./restore.sh."
  else
    dc up -d --remove-orphans || true
  fi
  die "Upgrade to $NEW failed and FlowTest was returned to $OLD. See: docker compose logs"
}

if [[ -n $OFFLINE ]]; then
  load_images "$OFFLINE"
fi
env_set FLOWTEST_VERSION "$NEW"
if [[ -z $OFFLINE ]]; then
  say "Downloading FlowTest $NEW..."
  dc pull || { env_set FLOWTEST_VERSION "$OLD"; die "The images for $NEW could not be downloaded. Nothing was changed. Check the version number and the internet connection."; }
fi

say "Starting $NEW and applying database migrations..."
if ! dc up -d --remove-orphans; then rollback; fi
say "Checking health..."
if ! wait_stack 300; then rollback; fi

say "Upgraded from $OLD to $NEW. The backup from before the upgrade is $BACKUP_PATH"
