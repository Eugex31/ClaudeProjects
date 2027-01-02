#!/bin/sh
# Puts a dump of the database in the backup bucket, then removes those older than
# BACKUP_DAYS. An old one is only removed once a new one is safely there.
set -eu

name="lynesign-$(date -u +%Y%m%dT%H%M%SZ).dump"
file="/tmp/$name"
trap 'rm -f "$file"' EXIT

pg_dump --format=custom --file="$file"
pg_restore --list "$file" >/dev/null
rclone copyto "$file" "backup:$BACKUP_BUCKET/$name"
rclone delete --min-age "${BACKUP_DAYS:-30}d" --include "lynesign-*.dump" "backup:$BACKUP_BUCKET"
echo "backup $name done"
