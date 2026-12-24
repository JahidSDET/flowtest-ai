#!/usr/bin/env bash
# The restore drill: proves that a backup brings everything back on a CLEAN install, the way a client would
# after losing a server. Runs against real Docker images (the install-bundle CI job calls it).
#
#   restore-drill.sh SOURCE_DIR SOURCE_URL TARGET_DIR TARGET_URL
#
# SOURCE is a running install, with no secrets of its own yet, that already finished the setup wizard as olive@acme.test. The script adds a
# project, a test, a secret variable and a stored file, makes a backup, stops the source, installs a second,
# empty copy in TARGET (own Docker project, own ports), puts the saved encryption key in it, restores, and
# checks that every piece is there and that the secret can be read.
set -euo pipefail

SRC="${1:?source install folder}" SRC_URL="${2:?source address}" DST="${3:?target install folder}" DST_URL="${4:?target address}"
EMAIL="${DRILL_EMAIL:-olive@acme.test}" PASSWORD="${DRILL_PASSWORD:-correct horse battery}"
SECRET_VALUE="drill-secret-$(date +%s)"
JAR="$(mktemp)"
fail() { echo "DRILL FAILED: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }

api() { # api URL METHOD PATH [JSON]
  local url="$1" method="$2" path="$3" body="${4:-}"
  curl -fsS -X "$method" "$url$path" -b "$JAR" -c "$JAR" -H "Origin: $url" -H 'content-type: application/json' ${body:+-d "$body"}
}
sign_in() { api "$1" POST /api/v1/auth/sign-in/email "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" >/dev/null; }

step "Fill the source install with data"
sign_in "$SRC_URL"
PROJECT_ID="$(api "$SRC_URL" POST /api/v1/projects '{"name":"Drill project"}' | jq -r .id)"
TEST_ID="$(api "$SRC_URL" POST "/api/v1/projects/$PROJECT_ID/tests" '{"name":"Drill test"}' | jq -r .id)"
VAR_ID="$(api "$SRC_URL" POST "/api/v1/projects/$PROJECT_ID/variables" "{\"key\":\"DRILL_PASSWORD\",\"value\":\"$SECRET_VALUE\",\"isSecret\":true}" | jq -r .id)"
for v in "$PROJECT_ID" "$TEST_ID" "$VAR_ID"; do [[ -n $v && $v != null ]] || fail "could not create the sample data"; done
(cd "$SRC" && . ./lib.sh && dc exec -T api sh -c 'mkdir -p /data/storage/drill && echo "stored file from the drill" >/data/storage/drill/hello.txt' </dev/null)

step "Back up the source"
(cd "$SRC" && ./backup.sh)
BACKUP="$(cd "$SRC" && . ./lib.sh && find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name 'flowtest-*' ! -name '*-pre-*' | sort | tail -n 1)"
[[ -f $BACKUP/db.sql.gz && -f $BACKUP/storage.tar.gz ]] || fail "the backup folder $BACKUP is incomplete"
grep -q "$SECRET_VALUE" -r "$BACKUP" && fail "the secret value is readable inside the backup"
(cd "$SRC" && . ./lib.sh && ! grep -rqF "$(env_get ENCRYPTION_KEY)" "$BACKUP") || fail "the encryption key is inside the backup"
KEY_VERSION="$(cd "$SRC" && . ./lib.sh && env_get ENCRYPTION_KEY_VERSION)"
KEY_FILE="$SRC/keys/encryption-key-v$KEY_VERSION.txt"
[[ -f $KEY_FILE ]] || fail "$KEY_FILE is missing, so the key was not saved apart from .env"
KEY="$(sed -n 's/^key=//p' "$KEY_FILE")"
(cd "$SRC" && . ./lib.sh && dc stop >/dev/null) # one stack at a time keeps the CI machine light

step "Install a clean second copy"
mkdir -p "$DST"
cp "$SRC"/*.sh "$SRC/docker-compose.yml" "$SRC/Caddyfile" "$SRC/.env.example" "$DST/"
cp "$SRC/VERSION" "$DST/VERSION" 2>/dev/null || true
export COMPOSE_PROJECT_NAME=flowtest-restore-drill
HTTP_PORT="${DST_URL##*:}"
(cd "$DST" && ./install.sh --yes --host localhost --http-port "$HTTP_PORT" --https-port "$((HTTP_PORT + 363))" --no-cron --offline "${DRILL_IMAGES:?set DRILL_IMAGES to the image tar}")
[[ "$(curl -fsS "$DST_URL/api/v1/setup/status")" == '{"setupComplete":false}' ]] || fail "the second install is not empty"

step "Put the saved encryption key in the clean install, then restore"
(cd "$DST" && . ./lib.sh && env_set ENCRYPTION_KEY "$KEY" && env_set ENCRYPTION_KEY_VERSION "$KEY_VERSION" &&
  dc up -d --force-recreate api worker >/dev/null && wait_healthy api 180)
(cd "$DST" && ./restore.sh "$BACKUP" --yes)

step "Check that everything came back"
[[ "$(curl -fsS "$DST_URL/api/v1/setup/status")" == '{"setupComplete":true}' ]] || fail "the restored install asks for setup again"
: >"$JAR"
sign_in "$DST_URL" || fail "the account from the backup cannot sign in"
api "$DST_URL" GET /api/v1/projects | jq -e --arg id "$PROJECT_ID" '.items[] | select(.id == $id)' >/dev/null || fail "the project is missing"
api "$DST_URL" GET "/api/v1/projects/$PROJECT_ID/tests" | jq -e --arg id "$TEST_ID" '.items[] | select(.id == $id)' >/dev/null || fail "the test is missing"
GOT="$(api "$DST_URL" POST "/api/v1/variables/$VAR_ID/reveal" | jq -r .value)"
[[ $GOT == "$SECRET_VALUE" ]] || fail "the secret variable did not decrypt (got '$GOT')"
FILE_TEXT="$(cd "$DST" && . ./lib.sh && dc exec -T api cat /data/storage/drill/hello.txt </dev/null)"
[[ $FILE_TEXT == *"stored file from the drill"* ]] || fail "the stored file is missing"
(cd "$DST" && ./rotate-key.sh --check) || fail "some secrets cannot be read with the saved key"

step "Without the saved key the secret is lost, everything else is not"
(cd "$DST" && . ./lib.sh && env_set ENCRYPTION_KEY "$(random_base64)" && dc up -d --force-recreate api worker >/dev/null && wait_healthy api 180)
: >"$JAR"; sign_in "$DST_URL"
api "$DST_URL" GET "/api/v1/projects/$PROJECT_ID/tests" | jq -e --arg id "$TEST_ID" '.items[] | select(.id == $id)' >/dev/null || fail "tests should still be there with a wrong key"
if WRONG="$(api "$DST_URL" POST "/api/v1/variables/$VAR_ID/reveal" 2>/dev/null | jq -r '.value // empty')" && [[ $WRONG == "$SECRET_VALUE" ]]; then
  fail "the secret was readable with the wrong key"
fi
(cd "$DST" && . ./lib.sh && env_set ENCRYPTION_KEY "$KEY" && dc up -d --force-recreate api worker >/dev/null && wait_healthy api 180)

step "Clean up: remove the second install and start the source again"
(cd "$DST" && . ./lib.sh && dc down -v >/dev/null)
unset COMPOSE_PROJECT_NAME
(cd "$SRC" && . ./lib.sh && dc start >/dev/null && wait_stack 240)

echo; echo "Restore drill passed: project, test, secret variable, stored file and account all came back on a clean install."
