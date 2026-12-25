#!/usr/bin/env bash
# Installs FlowTest on this server: checks Docker, asks for the host name, creates the secrets in .env,
# pulls the images and starts everything. Afterwards the browser shows the setup wizard.
#
#   ./install.sh                         asks questions
#   ./install.sh --host flowtest.example.com --yes
#   ./install.sh --offline flowtest-images-1.0.0.tar     no internet on this server
#
# Options: --host NAME  --version X.Y.Z  --offline FILE  --http-port N  --https-port N
#          --backup-dir FOLDER (where backups go, default backups/)  --no-cron (no nightly backup at 02:00)
#          --with-image-cleanup (weekly removal of unused old images)
#          --all-browsers (also Firefox, WebKit and Edge: a bigger download)
#          --block-private-targets (tests may not reach localhost or private networks) / --allow-private-targets
#          --no-start  --yes (no questions)
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

HOST="" VERSION="" OFFLINE="" HTTP_PORT="" HTTPS_PORT="" ASSUME_YES=0 NO_START=0 NO_CRON=0 BACKUP_FOLDER="" WITH_CLEANUP=0 ALL_BROWSERS=0 BLOCK_PRIVATE=
while (($#)); do
  case "$1" in
    --host) HOST="${2:?--host needs a name}"; shift 2 ;;
    --version) VERSION="${2:?--version needs a number}"; shift 2 ;;
    --offline) OFFLINE="${2:?--offline needs a file}"; shift 2 ;;
    --http-port) HTTP_PORT="${2:?--http-port needs a number}"; shift 2 ;;
    --https-port) HTTPS_PORT="${2:?--https-port needs a number}"; shift 2 ;;
    --with-cron) shift ;; # the nightly backup is on by default now; kept so old command lines still work
    --no-cron) NO_CRON=1; shift ;;
    --backup-dir) BACKUP_FOLDER="${2:?--backup-dir needs a folder}"; shift 2 ;;
    --with-image-cleanup) WITH_CLEANUP=1; shift ;;
    --all-browsers) ALL_BROWSERS=1; shift ;;
    --block-private-targets) BLOCK_PRIVATE=yes; shift ;;
    --allow-private-targets) BLOCK_PRIVATE=no; shift ;;
    --no-start) NO_START=1; shift ;;
    --yes | -y) ASSUME_YES=1; shift ;;
    -h | --help) sed -n '2,13p' "$0"; exit 0 ;;
    *) die "Unknown option $1. Run ./install.sh --help." ;;
  esac
done

[[ -f $ENV_FILE ]] && die "FlowTest is already set up here (.env exists), so nothing was changed. If an earlier install stopped halfway, finish it with: docker compose pull && docker compose up -d. Use ./upgrade.sh to move to a new version. To start over, move .env and the Docker volumes away on purpose first."
command -v openssl >/dev/null 2>&1 || die "openssl is needed to create the secrets. Install it (for example: sudo apt install openssl)."
need_docker

ask() { # ask "Question" default -> answer
  local answer
  if ((ASSUME_YES)); then printf '%s' "$2"; return; fi
  read -r -p "$1 [$2]: " answer || true
  printf '%s' "${answer:-$2}"
}

[[ -n $HOST ]] || HOST="$(ask "Host name people will use (for example flowtest.example.com, or localhost to try it)" "localhost")"
[[ $HOST =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "'$HOST' is not a valid host name. Use letters, numbers, dots and dashes, for example flowtest.example.com."
VERSION="${VERSION:-$(bundle_version)}"

# Private addresses (localhost, 10.x, 192.168.x) are where internal test sites live, so they stay reachable unless asked.
# On a server that other people share, blocking them stops a test from reaching the server's own network.
if [[ -z $BLOCK_PRIVATE ]]; then
  say "Tests can reach any address by default, including internal ones such as localhost and 192.168.x.x."
  say "Answer yes to block those, if people you do not fully trust will use this server (cloud metadata addresses are always blocked)."
  case "$(ask "Block tests from reaching private addresses? (yes/no)" "no")" in
    [Yy]*) BLOCK_PRIVATE=yes ;;
    *) BLOCK_PRIVATE=no ;;
  esac
fi

# A real domain gets automatic HTTPS. localhost and plain IP addresses stay on HTTP.
if [[ $HOST == localhost || $HOST =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  HTTP_PORT="${HTTP_PORT:-80}"
  HTTPS_PORT="${HTTPS_PORT:-443}"
  SITE_ADDRESS="http://$HOST"
  APP_URL="http://$HOST"
  [[ $HTTP_PORT == 80 ]] || APP_URL="http://$HOST:$HTTP_PORT"
  warn "$HOST has no HTTPS. That is fine for a trial; use a real domain name for anything people sign in to."
else
  HTTP_PORT="${HTTP_PORT:-80}"
  HTTPS_PORT="${HTTPS_PORT:-443}"
  SITE_ADDRESS="$HOST"
  APP_URL="https://$HOST"
  [[ $HTTPS_PORT == 443 ]] || APP_URL="https://$HOST:$HTTPS_PORT"
  say "HTTPS will be set up automatically for $HOST. Its DNS record must point at this server, and ports $HTTP_PORT and $HTTPS_PORT must be open."
fi

if [[ -z $BACKUP_FOLDER ]] && ((NO_CRON == 0)); then
  BACKUP_FOLDER="$(ask "Folder for the nightly backups (an absolute path, or a name inside this folder)" "backups")"
fi
if [[ -n $BACKUP_FOLDER ]]; then
  [[ $BACKUP_FOLDER =~ ^[A-Za-z0-9._/@+-]+$ ]] || die "'$BACKUP_FOLDER' is not a usable backup folder. Use letters, numbers and . _ - / only, with no spaces."
fi

umask 077
sed "s|__VERSION__|$VERSION|" "$ROOT/.env.example" >"$ENV_FILE"
chmod 600 "$ENV_FILE"
env_set FLOWTEST_VERSION "$VERSION"
env_set FLOWTEST_HOST "$HOST"
env_set SITE_ADDRESS "$SITE_ADDRESS"
env_set APP_URL "$APP_URL"
env_set HTTP_PORT "$HTTP_PORT"
env_set HTTPS_PORT "$HTTPS_PORT"
env_set POSTGRES_PASSWORD "$(random_hex)"
env_set BETTER_AUTH_SECRET "$(random_base64)"
env_set ENCRYPTION_KEY "$(random_base64)"
env_set ENCRYPTION_KEY_VERSION 1
if [[ $BLOCK_PRIVATE == yes ]]; then env_set BLOCK_PRIVATE_TARGETS true; fi
if ((ALL_BROWSERS)); then env_set WORKER_IMAGE flowtest-worker-browsers; fi
if [[ -n $BACKUP_FOLDER && $BACKUP_FOLDER != backups ]]; then
  env_set BACKUP_DIR "$BACKUP_FOLDER"
  [[ $BACKUP_FOLDER == /* ]] && BACKUP_DIR="${BACKUP_FOLDER%/}" || BACKUP_DIR="$ROOT/${BACKUP_FOLDER%/}"
fi
mkdir -p "$ROOT/certs" "$BACKUP_DIR" "$ROOT/keys"
chmod 700 "$BACKUP_DIR" "$ROOT/keys"
# The first key is kept apart from .env so a copy can be stored somewhere safe (see docs/ADMIN_GUIDE.md).
printf 'version=1\nkey=%s\n' "$(env_get ENCRYPTION_KEY)" >"$ROOT/keys/encryption-key-v1.txt"
say "Created .env with new secrets (only this server's root and your user can read it)."

if [[ -n $OFFLINE ]]; then
  load_images "$OFFLINE"
elif ((NO_START == 0)); then
  say "Downloading FlowTest $VERSION..."
  dc pull || die "The images could not be downloaded. Check the internet connection and the version '$VERSION', or use --offline with an image file."
fi

if ((NO_START)); then
  say "Not starting, as asked. Start later with: docker compose up -d"
else
  say "Starting FlowTest..."
  dc up -d --remove-orphans
  say "Waiting for everything to be healthy (the first start takes a minute or two)..."
  wait_stack 300 || die "FlowTest did not become healthy. Look at the messages above, then run: docker compose logs"
fi

if ((NO_CRON)); then
  say "No nightly backup, as asked. Turn it on later with: ./backup.sh --schedule"
else
  "$ROOT/backup.sh" --schedule || warn "The nightly backup was not scheduled. Add it later with ./backup.sh --schedule, or run ./backup.sh yourself."
fi

if ((WITH_CLEANUP)); then
  "$ROOT/cleanup-images.sh" --schedule || warn "The weekly image cleanup was not scheduled. You can run ./cleanup-images.sh --schedule later."
elif ((ASSUME_YES == 0)); then
  say "Old images pile up after upgrades. ./cleanup-images.sh --schedule removes unused ones weekly (never data). Skip it if you prefer to do this yourself."
fi

SCHEDULE_NOTE=""
((NO_CRON)) && SCHEDULE_NOTE=" (no nightly schedule)"
cat <<DONE

FlowTest is running.

  Open:      $APP_URL
  Next:      the setup wizard creates the first Owner and your organization.

Two things to do today:
  1. Copy keys/encryption-key-v1.txt to a safe place that is NOT this server (a password manager is fine).
     Backups cannot bring the secret test variables back without it. If it is lost, everything else
     still restores, but each secret variable must be typed in again.
  2. Run ./backup.sh once to see it work. Backups go to $BACKUP_DIR${SCHEDULE_NOTE} and the last 14 days are kept.
     Admin shows when the last backup finished. Practice ./restore.sh --help on a spare machine too.
DONE
