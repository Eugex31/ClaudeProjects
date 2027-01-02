#!/bin/sh
# Runs backup.sh every day at BACKUP_HOUR_UTC, by default in the night in the US.
hour="${BACKUP_HOUR_UTC:-7}"
while true; do
  now=$(date -u +%s)
  next=$((now - now % 86400 + hour * 3600))
  [ "$next" -gt "$now" ] || next=$((next + 86400))
  sleep $((next - now))
  backup.sh || echo "BACKUP FAILED" >&2
done
