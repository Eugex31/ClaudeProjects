#!/bin/sh
# restore.sh                  lists the backups
# restore.sh NAME             restores NAME into the database lynesign_restore
# restore.sh NAME --replace   makes NAME the live database; stop web and worker first.
#                             The old one is kept, renamed.
set -eu

if [ $# -eq 0 ]; then
  rclone lsf --include "lynesign-*.dump" "backup:$BACKUP_BUCKET"
  exit 0
fi

file="/tmp/$1"
trap 'rm -f "$file"' EXIT
rclone copyto "backup:$BACKUP_BUCKET/$1" "$file"

dropdb --if-exists lynesign_restore
createdb --owner=lynesign_app lynesign_restore
pg_restore --exit-on-error --dbname=lynesign_restore "$file"
echo "restored $1 into lynesign_restore"

if [ "${2:-}" = "--replace" ]; then
  old="lynesign_replaced_$(date -u +%Y%m%d%H%M%S)"
  # Both renames or neither. It fails, changing nothing, while anything is connected.
  psql --dbname=postgres -v ON_ERROR_STOP=1 --single-transaction \
    -c "ALTER DATABASE lynesign RENAME TO $old" \
    -c "ALTER DATABASE lynesign_restore RENAME TO lynesign"
  echo "lynesign is now $1. The database it replaced is $old."
fi
