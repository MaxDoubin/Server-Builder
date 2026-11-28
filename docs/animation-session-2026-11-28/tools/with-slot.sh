#!/usr/bin/env bash
# Run a command only when a free "slot" of the given kind exists, so many agents
# can share this 4-CPU box. Usage:
#   with-slot.sh build   2 -- npm run build
#   with-slot.sh browser 2 -- node my-capture.js
# Waits (polls every 5 s) until one of N slots is free, holds it while the
# command runs, releases it when the command exits. Exit status is the command's.
set -u
kind="$1"; max="$2"; shift 2
[ "${1:-}" = "--" ] && shift
dir="$(dirname "$0")/slots"
mkdir -p "$dir"
waited=0
while true; do
  for i in $(seq 1 "$max"); do
    exec {fd}>"$dir/$kind.$i.lock"
    if flock -n "$fd"; then
      [ "$waited" -gt 0 ] && echo "[with-slot] got $kind slot $i after ${waited}s" >&2
      "$@"
      rc=$?
      exec {fd}>&-
      exit "$rc"
    fi
    exec {fd}>&-
  done
  sleep 5
  waited=$((waited + 5))
  [ $((waited % 60)) -eq 0 ] && echo "[with-slot] still waiting for a $kind slot (${waited}s)" >&2
done
