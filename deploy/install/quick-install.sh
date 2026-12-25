#!/usr/bin/env bash
# One command to install FlowTest on this computer or server. It downloads the install files into a
# folder (default ~/flowtest), then runs install.sh, which creates new random secrets, downloads the
# ready-made images and starts everything.
#
#   curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash
#   ... | bash -s -- --host flowtest.example.com      a real domain gets automatic HTTPS
#
# Options: --host NAME  --dir FOLDER  --version X.Y.Z (default: latest)
#          anything else goes to install.sh (--http-port, --https-port, --backup-dir, --no-cron, --with-image-cleanup, --all-browsers)
# Settings by environment: FLOWTEST_REF (branch or tag to download the files from, default main).
set -euo pipefail

REF="${FLOWTEST_REF:-main}"
BASE="${FLOWTEST_RAW_BASE:-https://raw.githubusercontent.com/jahidsdet/flowtest-ai/$REF/deploy/install}"
FILES=(install.sh upgrade.sh backup.sh restore.sh rotate-key.sh cleanup-images.sh lib.sh docker-compose.yml Caddyfile .env.example)

say() { printf '%s\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

DIR="${FLOWTEST_DIR:-$HOME/flowtest}" HOST="" VERSION="" PASS=()
while (($#)); do
  case "$1" in
    --host) HOST="${2:?--host needs a name}"; shift 2 ;;
    --dir) DIR="${2:?--dir needs a folder}"; shift 2 ;;
    --version) VERSION="${2:?--version needs a number}"; shift 2 ;;
    -h | --help) sed -n '2,11p' "$0"; exit 0 ;;
    *) PASS+=("$1"); shift ;;
  esac
done

command -v curl >/dev/null 2>&1 || die "curl is needed to download the install files. Install it (for example: sudo apt install curl)."
command -v docker >/dev/null 2>&1 || die "Docker is not installed. Install Docker Engine (Linux) or Docker Desktop (Windows or Mac), start it, then run this command again. Guide: https://docs.docker.com/get-docker/"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing. Update Docker, or install the 'docker-compose-plugin' package, then run this command again."
docker info >/dev/null 2>&1 || die "Docker is installed but not running, or your user may not use it. Start Docker (on Linux: add your user to the 'docker' group and sign in again), then run this command again."

if [[ -f $DIR/.env ]]; then
  die "FlowTest is already set up in $DIR (its .env file exists), so nothing was changed and your secrets are safe. To start it or update it, run: cd $DIR && docker compose pull && docker compose up -d && docker compose ps   (on a real install run ./backup.sh first). If an earlier install stopped halfway, those same commands finish it."
fi

# With "curl | bash" the keyboard is not the script's input, so ask through the terminal when there is one.
if [[ -z $HOST ]]; then
  HOST=localhost
  if [[ -r /dev/tty ]] && { : </dev/tty; } 2>/dev/null; then
    printf 'Address people will use: a domain such as flowtest.example.com, or localhost to try it [localhost]: ' >/dev/tty
    answer=""
    read -r answer </dev/tty || true
    HOST="${answer:-localhost}"
  fi
fi

mkdir -p "$DIR"
say "Downloading the install files into $DIR ..."
for f in "${FILES[@]}"; do
  curl -fsSL "$BASE/$f" -o "$DIR/$f" || die "Could not download $f from $BASE. Check the internet connection, then run this command again."
done
chmod +x "$DIR"/*.sh
[[ -z $VERSION ]] || printf '%s\n' "$VERSION" >"$DIR/VERSION"

cd "$DIR"
./install.sh --yes --host "$HOST" ${PASS[@]+"${PASS[@]}"}

cat <<DONE

How to check it works:
  1. Open the address above. You should see the FlowTest setup page.
  2. Create the first account (it becomes the Owner). Add the sample project when it asks.
  3. In FlowTest open Admin, then System health. Every line should say OK.

Everything is in $DIR. Useful commands there:
  docker compose ps          shows what is running
  docker compose logs api    shows the API messages when something looks wrong
  ./backup.sh                saves the database and files (this also runs every night at 02:00)

Keep a copy of the keys/ folder somewhere that is not this computer. Backups cannot restore secret
variables without it.
DONE
