#!/bin/sh
set -eu

if snapctl is-connected chromium-sandbox; then
  exec "$SNAP/usr/lib/z2m-automations/Z2M-Automations" --disable-setuid-sandbox "$@"
else
  status=$?
  if [ "$status" -ne 1 ]; then
    printf '%s\n' 'Unable to determine the Chromium sandbox connection.' >&2
    exit "$status"
  fi
fi

exec "$SNAP/usr/lib/z2m-automations/Z2M-Automations" --no-sandbox "$@"
