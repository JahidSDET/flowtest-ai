#!/usr/bin/env bash
# Removes Docker images that no container uses and that are older than a week, so old FlowTest versions
# do not fill the disk after upgrades. Volumes (database, storage) and running containers are never touched.
#
#   ./cleanup-images.sh                 clean up now
#   ./cleanup-images.sh --schedule      also run it every Sunday at 03:00 (adds one crontab line; safe to repeat)
#   ./cleanup-images.sh --unschedule    remove that crontab line
#   ./cleanup-images.sh --hours N       only remove images older than N hours (default 168 = one week)
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

HOURS=168 ACTION=run
while (($#)); do
  case "$1" in
    --schedule) ACTION=schedule; shift ;;
    --unschedule) ACTION=unschedule; shift ;;
    --hours) HOURS="${2:?--hours needs a number}"; shift 2 ;;
    -h | --help) sed -n '2,8p' "$0"; exit 0 ;;
    *) die "Unknown option $1. Run ./cleanup-images.sh --help." ;;
  esac
done
[[ $HOURS =~ ^[0-9]+$ ]] || die "--hours needs a whole number, for example --hours 168."

MARK="'$ROOT' && ./cleanup-images.sh"
LINE="0 3 * * 0 cd '$ROOT' && ./cleanup-images.sh >> '$BACKUP_DIR/cleanup-images.log' 2>&1"

case "$ACTION" in
  schedule | unschedule)
    command -v crontab >/dev/null 2>&1 || die "crontab is not available. Add this line with your scheduler: $LINE"
    current="$(crontab -l 2>/dev/null | grep -v -F "$MARK" || true)"
    if [[ $ACTION == schedule ]]; then
      { [[ -z $current ]] || printf '%s\n' "$current"; printf '%s\n' "$LINE"; } | crontab -
      say "Weekly image cleanup scheduled (Sundays 03:00). Remove it with: ./cleanup-images.sh --unschedule"
    else
      { [[ -z $current ]] || printf '%s\n' "$current"; } | crontab -
      say "Weekly image cleanup removed from the crontab."
    fi
    ;;
  run)
    need_docker
    docker image prune -af --filter "until=${HOURS}h"
    ;;
esac
