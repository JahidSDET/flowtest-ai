#!/usr/bin/env bash
# Tests for the install scripts, run with a fake `docker` (no Docker needed): bash deploy/install/test/scripts.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(dirname "$HERE")"
PASS=0 FAIL=0

ok() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
check() { # check "name" command...
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi
}
refuses() { # refuses "name" command... : must exit non-zero
  local name="$1"; shift
  if "$@" >/dev/null 2>&1; then bad "$name"; else ok "$name"; fi
}

new_install() { # copies the scripts into a fresh folder and prints its path
  local d
  d="$(mktemp -d)"
  cp "$SRC"/*.sh "$SRC/docker-compose.yml" "$SRC/Caddyfile" "$SRC/.env.example" "$d/"
  echo "1.0.0" >"$d/VERSION"
  mkdir -p "$d/bin" "$d/state"
  cp "$HERE/fake-docker" "$d/bin/docker"
  # A fake crontab, so no test ever touches the real one.
  printf '#!/usr/bin/env bash\n[[ ${1:-} == -l ]] && { cat "$FAKE_STATE/crontab" 2>/dev/null; exit 0; }\ncat >"$FAKE_STATE/crontab"\n' >"$d/bin/crontab"
  chmod +x "$d/bin/docker" "$d/bin/crontab" "$d"/*.sh
  printf '%s' "$d"
}
run() { # run DIR script args...
  local d="$1"; shift
  (cd "$d" && PATH="$d/bin:$PATH" FAKE_STATE="$d/state" FLOWTEST_POLL_SECONDS=0 "$@")
}
val() { grep -E "^$2=" "$1/.env" | cut -d= -f2-; }

echo "install.sh"
D="$(new_install)"
run "$D" ./install.sh --yes --host localhost >/dev/null 2>&1
check "creates .env" test -f "$D/.env"
check ".env is private (600)" test "$(stat -c %a "$D/.env")" = 600
check "uses the bundle version" test "$(val "$D" FLOWTEST_VERSION)" = 1.0.0
check "plain HTTP for localhost" test "$(val "$D" APP_URL)" = http://localhost
check "creates three different secrets" test "$(val "$D" POSTGRES_PASSWORD)" != "$(val "$D" BETTER_AUTH_SECRET)" -a "$(val "$D" BETTER_AUTH_SECRET)" != "$(val "$D" ENCRYPTION_KEY)" -a -n "$(val "$D" ENCRYPTION_KEY)"
check "encryption key is 32 bytes" test "$(val "$D" ENCRYPTION_KEY | base64 -d | wc -c)" = 32
check "keeps a copy of the first key apart" grep -q "key=$(val "$D" ENCRYPTION_KEY)" "$D/keys/encryption-key-v1.txt"
check "schedules the nightly backup by default" grep -q "backup.sh >> '$D/backups/backup.log'" "$D/state/crontab"
check "pulls and starts everything" grep -q "up -d" "$D/state/calls.log"
refuses "refuses to install over an install" run "$D" ./install.sh --yes --host localhost
D2="$(new_install)"
run "$D2" ./install.sh --yes --host flowtest.example.com --version 2.1.0 >/dev/null 2>&1
check "a domain gets automatic HTTPS" test "$(val "$D2" SITE_ADDRESS)" = flowtest.example.com -a "$(val "$D2" APP_URL)" = https://flowtest.example.com
check "an explicit version wins" test "$(val "$D2" FLOWTEST_VERSION)" = 2.1.0
check "the worker has Chromium only by default" test "$(val "$D2" WORKER_IMAGE)" = flowtest-worker
D8="$(new_install)"
run "$D8" ./install.sh --yes --host localhost --all-browsers >/dev/null 2>&1
check "--all-browsers picks the bigger worker image" test "$(val "$D8" WORKER_IMAGE)" = flowtest-worker-browsers
check "private addresses stay reachable by default" test -z "$(val "$D2" BLOCK_PRIVATE_TARGETS)"
D9="$(new_install)"
run "$D9" ./install.sh --yes --host localhost --block-private-targets >/dev/null 2>&1
check "--block-private-targets turns the block on" test "$(val "$D9" BLOCK_PRIVATE_TARGETS)" = true
D10="$(new_install)"
(cd "$D10" && printf 'no\n' | PATH="$D10/bin:$PATH" FAKE_STATE="$D10/state" FLOWTEST_POLL_SECONDS=0 ./install.sh --host localhost >/dev/null 2>&1)
check "answering no keeps private addresses reachable" test -z "$(val "$D10" BLOCK_PRIVATE_TARGETS)"
D11="$(new_install)"
(cd "$D11" && printf 'yes\n' | PATH="$D11/bin:$PATH" FAKE_STATE="$D11/state" FLOWTEST_POLL_SECONDS=0 ./install.sh --host localhost >/dev/null 2>&1)
check "answering yes blocks private addresses" test "$(val "$D11" BLOCK_PRIVATE_TARGETS)" = true
D12="$(new_install)"
run "$D12" ./install.sh --yes --host localhost --no-cron >/dev/null 2>&1
check "--no-cron leaves the crontab alone" bash -c "! test -f '$D12/state/crontab' || ! grep -q backup.sh '$D12/state/crontab'"
D13="$(new_install)"; BK="$(mktemp -d)/my-backups"
run "$D13" ./install.sh --yes --host localhost --backup-dir "$BK" >/dev/null 2>&1
check "--backup-dir is saved in .env and created" test "$(val "$D13" BACKUP_DIR)" = "$BK" -a -d "$BK"
check "--backup-dir is used by the nightly line" grep -q "$BK/backup.log" "$D13/state/crontab"
run "$D13" ./backup.sh --no-prune >/dev/null 2>&1
check "backup.sh writes into the chosen folder" bash -c "ls '$BK' | grep -q '^flowtest-'"
check "backup.sh tells the app when it finished" bash -c "grep -q createdAt '$D13/state/backup-status.json'"
refuses "rejects a backup folder with spaces" run "$(new_install)" ./install.sh --yes --host localhost --backup-dir "/tmp/a b"
run "$D13" ./backup.sh --schedule >/dev/null 2>&1; run "$D13" ./backup.sh --schedule >/dev/null 2>&1
check "--schedule does not duplicate the line" test "$(grep -c 'backup.sh' "$D13/state/crontab")" = 1
run "$D13" ./backup.sh --unschedule >/dev/null 2>&1
check "--unschedule removes it" bash -c "! grep -q backup.sh '$D13/state/crontab'"
D3="$(new_install)"
refuses "rejects a bad host name" run "$D3" ./install.sh --yes --host 'bad host;rm'
check "a bad host leaves no .env" test ! -f "$D3/.env"
D4="$(new_install)"
FAKE_FAIL_PULL=1 refuses "a failed download stops the install" run "$D4" ./install.sh --yes --host localhost
D5="$(new_install)"
touch "$D5/images.tar"
run "$D5" ./install.sh --yes --host localhost --offline "$D5/images.tar" >/dev/null 2>&1
check "offline install loads images and does not pull" bash -c "grep -q 'docker load' '$D5/state/calls.log' && ! grep -q ' pull' '$D5/state/calls.log'"

echo "cleanup-images.sh"
D7="$(new_install)"; cp "$D7/.env.example" "$D7/.env"; mkdir -p "$D7/backups"
run "$D7" ./cleanup-images.sh >/dev/null 2>&1
check "prunes unused images older than a week" grep -q 'image prune -af --filter until=168h' "$D7/state/calls.log"
check "never prunes volumes" bash -c "! grep -q 'volume' '$D7/state/calls.log'"
run "$D7" ./cleanup-images.sh --hours 24 >/dev/null 2>&1
check "--hours changes the age" grep -q 'until=24h' "$D7/state/calls.log"
refuses "rejects a bad --hours" run "$D7" ./cleanup-images.sh --hours '1;rm'
mkdir -p "$D7/bin"; printf '#!/usr/bin/env bash\n[[ ${1:-} == -l ]] && { cat "$FAKE_STATE/crontab" 2>/dev/null; exit 0; }\ncat >"$FAKE_STATE/crontab"\n' >"$D7/bin/crontab"; chmod +x "$D7/bin/crontab"
echo "5 5 * * * other-job" >"$D7/state/crontab"
run "$D7" ./cleanup-images.sh --schedule >/dev/null 2>&1
run "$D7" ./cleanup-images.sh --schedule >/dev/null 2>&1
check "--schedule adds one line, repeats do not duplicate" test "$(grep -c 'cleanup-images.sh' "$D7/state/crontab")" = 1
check "--schedule keeps other cron lines" grep -q other-job "$D7/state/crontab"
run "$D7" ./cleanup-images.sh --unschedule >/dev/null 2>&1
check "--unschedule removes only its line" bash -c "! grep -q cleanup-images '$D7/state/crontab' && grep -q other-job '$D7/state/crontab'"

echo "env helpers"
D6="$(new_install)"; cp "$D6/.env.example" "$D6/.env"; chmod 600 "$D6/.env"
(cd "$D6" && . ./lib.sh && env_set SMTP_URL 'smtp://u:p$a/s&x@h:587' && env_set SMTP_URL 'smtp://u:p$a/s&x@h:587' && env_unset LICENSE_KEY)
check "env_set keeps odd characters and does not duplicate" test "$(grep -c '^SMTP_URL=' "$D6/.env")" = 1 -a "$(val "$D6" SMTP_URL)" = 'smtp://u:p$a/s&x@h:587'
check "env_unset removes the line" test "$(grep -c '^LICENSE_KEY=' "$D6/.env")" = 0
check "env_set keeps the file private" test "$(stat -c %a "$D6/.env")" = 600

echo "backup.sh"
run "$D" ./backup.sh --no-prune >/dev/null 2>&1
B="$(find "$D/backups" -mindepth 1 -maxdepth 1 -type d -name 'flowtest-*' | head -n 1)"
check "writes database, storage and manifest" test -s "$B/db.sql.gz" -a -s "$B/storage.tar.gz" -a -s "$B/manifest.txt"
check "dump is a valid gzip" gzip -t "$B/db.sql.gz"
check "storage is a valid tar" tar -tzf "$B/storage.tar.gz"
check "never contains the encryption key" bash -c "! grep -r -q -F '$(val "$D" ENCRYPTION_KEY)' '$B'"
check "manifest records the key version" grep -q '^encryption_key_version=1' "$B/manifest.txt"
mkdir -p "$D/backups/flowtest-20200101-000000" "$D/backups/notes"
touch -d '40 days ago' "$D/backups/flowtest-20200101-000000" "$D/backups/notes"
run "$D" ./backup.sh >/dev/null 2>&1
check "removes backups older than the retention period" test ! -d "$D/backups/flowtest-20200101-000000"
check "never touches other folders" test -d "$D/backups/notes"
sleep 1
FAKE_ROTATE_EXIT=0 refuses "rejects an odd label" run "$D" ./backup.sh --label "bad label!"

echo "restore.sh"
refuses "refuses a folder that is not a backup" run "$D" ./restore.sh "$D/backups/notes" --yes
refuses "asks before replacing data" bash -c "cd '$D' && echo no | PATH='$D/bin:$PATH' FAKE_STATE='$D/state' FLOWTEST_POLL_SECONDS=0 ./restore.sh '$B'"
run "$D" ./restore.sh "$B" --yes >/dev/null 2>&1
check "restores the database and storage" bash -c "grep -q 'DROP DATABASE' '$D/state/calls.log' && test -s '$D/state/run-stdin'"
check "makes a safety backup first" bash -c "ls '$D/backups' | grep -q pre-restore"
sed -i 's/^encryption_key_version=.*/encryption_key_version=7/' "$B/manifest.txt"
check "warns about a different key version" bash -c "cd '$D' && PATH='$D/bin:$PATH' FAKE_STATE='$D/state' FLOWTEST_POLL_SECONDS=0 ./restore.sh '$B' --yes --no-safety 2>&1 | grep -q 'key version 7'"

echo "upgrade.sh"
run "$D" ./upgrade.sh 1.1.0 >/dev/null 2>&1
check "moves to the new version" test "$(val "$D" FLOWTEST_VERSION)" = 1.1.0
check "backs up before upgrading" bash -c "ls '$D/backups' | grep -q 'pre-upgrade-1.0.0'"
check "does nothing when already there" run "$D" ./upgrade.sh 1.1.0
FAKE_BAD_VERSION=2.0.0 refuses "a failed upgrade reports failure" run "$D" ./upgrade.sh 2.0.0
check "a failed upgrade returns to the old version" test "$(val "$D" FLOWTEST_VERSION)" = 1.1.0
check "a failed upgrade restores the backup" bash -c "grep -c 'DROP DATABASE' '$D/state/calls.log' | grep -qv '^1$'"
FAKE_FAIL_PULL=1 refuses "a failed download stops the upgrade" run "$D" ./upgrade.sh 3.0.0
check "a failed download changes nothing" test "$(val "$D" FLOWTEST_VERSION)" = 1.1.0
refuses "rejects a bad version" run "$D" ./upgrade.sh '1;rm -rf'

echo "rotate-key.sh"
OLDKEY="$(val "$D" ENCRYPTION_KEY)"
FAKE_ROTATE_EXIT=1 refuses "a failed rotation reports failure" run "$D" ./rotate-key.sh
check "a failed rotation puts the old key back" test "$(val "$D" ENCRYPTION_KEY)" = "$OLDKEY" -a "$(val "$D" ENCRYPTION_KEY_VERSION)" = 1 -a -z "$(val "$D" ENCRYPTION_KEY_PREVIOUS)"
run "$D" ./rotate-key.sh >/dev/null 2>&1
check "uses a new key, version 2" test "$(val "$D" ENCRYPTION_KEY)" != "$OLDKEY" -a "$(val "$D" ENCRYPTION_KEY_VERSION)" = 2
check "removes the old key from .env afterwards" test -z "$(val "$D" ENCRYPTION_KEY_PREVIOUS)" -a -z "$(val "$D" ENCRYPTION_KEY_PREVIOUS_VERSION)"
check "keeps both keys in keys/" bash -c "grep -q 'key=$OLDKEY' '$D/keys/encryption-key-v1.txt' && grep -q 'version=2' '$D/keys/encryption-key-v2.txt'"
refuses "refuses while a rotation is in progress" bash -c "cd '$D' && echo 'ENCRYPTION_KEY_PREVIOUS=abc' >>.env && PATH='$D/bin:$PATH' FAKE_STATE='$D/state' FLOWTEST_POLL_SECONDS=0 ./rotate-key.sh"
check "--check only counts" run "$D" ./rotate-key.sh --check

echo "quick-install.sh"
QB="$(mktemp -d)"; QD="$(mktemp -d)/flowtest"
mkdir -p "$QB/bin"; cp "$HERE/fake-docker" "$QB/bin/docker"; chmod +x "$QB/bin/docker"
qi() { (cd "$QB" && PATH="$QB/bin:$PATH" FAKE_STATE="$QB/state" FLOWTEST_POLL_SECONDS=0 FLOWTEST_RAW_BASE="file://$SRC" bash "$SRC/quick-install.sh" "$@"); }
mkdir -p "$QB/state"
qi --dir "$QD" --host localhost </dev/null >/dev/null 2>&1
check "downloads the files and installs" test -f "$QD/.env" -a -x "$QD/install.sh" -a -f "$QD/.env.example"
check "runs the latest images by default" test "$(val "$QD" FLOWTEST_VERSION)" = latest
refuses "does not install over an install" qi --dir "$QD" --host localhost </dev/null
QD2="$(mktemp -d)/flowtest"
qi --dir "$QD2" --host flowtest.example.com --version 2.0.0 </dev/null >/dev/null 2>&1
check "--version pins the images and --host gets HTTPS" test "$(val "$QD2" FLOWTEST_VERSION)" = 2.0.0 -a "$(val "$QD2" APP_URL)" = https://flowtest.example.com
refuses "a missing download stops with a message" bash -c "cd '$QB' && PATH='$QB/bin:$PATH' FLOWTEST_RAW_BASE=file:///nonexistent bash '$SRC/quick-install.sh' --dir '$(mktemp -d)/x' --host localhost </dev/null"

echo
echo "$PASS passed, $FAIL failed"
((FAIL == 0))
