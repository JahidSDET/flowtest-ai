#!/usr/bin/env bash
# Replaces the encryption key and re-encrypts every secret with it.
#
#   ./rotate-key.sh            backs up, makes a new key, re-encrypts, removes the old key from .env
#   ./rotate-key.sh --check    only counts how many secrets are still on an older key
#
# Old backups can only be read with the key they were made with, so both keys stay in keys/. Move
# keys/ to a safe place that is not this server, and keep it as long as the backups exist.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

CHECK=0
while (($#)); do
  case "$1" in
    --check) CHECK=1; shift ;;
    -h | --help) sed -n '2,9p' "$0"; exit 0 ;;
    *) die "Unknown option $1." ;;
  esac
done
require_env_file
need_docker
command -v openssl >/dev/null 2>&1 || die "openssl is needed to create the new key."

if ((CHECK)); then
  dc exec -T api node dist/cli/rotate-key.js --dry-run </dev/null
  exit 0
fi

OLD_KEY="$(env_get ENCRYPTION_KEY)"
OLD_VERSION="$(env_get ENCRYPTION_KEY_VERSION)"; OLD_VERSION="${OLD_VERSION:-1}"
[[ -n $OLD_KEY ]] || die ".env has no ENCRYPTION_KEY."
[[ -z "$(env_get ENCRYPTION_KEY_PREVIOUS)" ]] || die "A rotation is already in progress (ENCRYPTION_KEY_PREVIOUS is set). Run ./rotate-key.sh --check, finish or undo it first."
NEW_VERSION=$((OLD_VERSION + 1))
NEW_KEY="$(random_base64)"

say "Backing up first..."
"$ROOT/backup.sh" --label "pre-rotate-key-$OLD_VERSION" --no-prune >/dev/null || die "The backup failed, so nothing was changed."

umask 077
mkdir -p "$ROOT/keys"
printf 'version=%s\nkey=%s\n' "$OLD_VERSION" "$OLD_KEY" >"$ROOT/keys/encryption-key-v$OLD_VERSION.txt"
printf 'version=%s\nkey=%s\n' "$NEW_VERSION" "$NEW_KEY" >"$ROOT/keys/encryption-key-v$NEW_VERSION.txt"

undo() {
  warn "Going back to the old key."
  env_set ENCRYPTION_KEY "$OLD_KEY"
  env_set ENCRYPTION_KEY_VERSION "$OLD_VERSION"
  env_unset ENCRYPTION_KEY_PREVIOUS
  env_unset ENCRYPTION_KEY_PREVIOUS_VERSION
  dc up -d --force-recreate api worker >/dev/null || true
  die "$1 Nothing was lost: the old key is back in .env and the backup is in $BACKUP_DIR."
}

# Both keys at once, so the app can read old values while the new key writes.
env_set ENCRYPTION_KEY "$NEW_KEY"
env_set ENCRYPTION_KEY_VERSION "$NEW_VERSION"
env_set ENCRYPTION_KEY_PREVIOUS "$OLD_KEY"
env_set ENCRYPTION_KEY_PREVIOUS_VERSION "$OLD_VERSION"
dc up -d --force-recreate api worker >/dev/null || undo "The services could not restart with the new key."
wait_healthy api 180 || undo "The API did not become healthy with the new key."

say "Re-encrypting secrets..."
dc exec -T api node dist/cli/rotate-key.js </dev/null || undo "Re-encrypting failed, so nothing was changed in the database."

env_unset ENCRYPTION_KEY_PREVIOUS
env_unset ENCRYPTION_KEY_PREVIOUS_VERSION
dc up -d --force-recreate api worker >/dev/null
wait_healthy api 180 || die "The API did not restart after the rotation. See: docker compose logs api"

say "Done. The encryption key is now version $NEW_VERSION."
say "Copy the keys/ folder to a safe place that is not this server. Backups made before today need the old key."
