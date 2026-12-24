#!/bin/sh
# Starts the service as the unprivileged "node" user. The container starts as root for one moment only, to make
# the shared storage volume writable for that user (older installs and restores leave root-owned files), then
# gives up root before running anything. Test steps and browsers never run as root.
set -e
if [ "$(id -u)" = "0" ]; then
  if [ -d /data/storage ] && [ -n "$(find /data/storage ! -user node -print -quit)" ]; then
    chown -R node:node /data/storage
  fi
  export HOME=/home/node
  exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- "$@"
fi
exec "$@"
