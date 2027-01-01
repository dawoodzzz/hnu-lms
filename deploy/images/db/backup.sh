#!/bin/sh
set -eu
export PGBACKREST_REPO1_CIPHER_PASS="$(cat /run/secrets/archive)"
export RESTIC_REPOSITORY=/vault/files RESTIC_PASSWORD_FILE=/run/secrets/files-pass
export RESTIC_CACHE_DIR=/tmp/restic
pgbr(){ gosu postgres pgbackrest --config=/ops/backrest.conf --stanza=hnu "$@"; }
sql(){ gosu postgres psql -X -qAt -d postgres -v ON_ERROR_STOP=1 -c "$1"; }
if [ "${1:-}" = loop ]; then
  # Docker can restart the backup container before PostgreSQL has opened its socket.
  attempts=0
  until gosu postgres pg_isready -q -h /var/run/postgresql -d postgres; do
    attempts=$((attempts+1))
    [ "$attempts" -lt 30 ] || break
    sleep 2
  done
  while :; do
    if /ops/backup.sh once; then
      sleep 300
    else
      touch /status/failed
      echo 'Backup failed.' >&2
      sleep 60
    fi
  done
fi
[ "${1:-}" = once ] || exit 2
exec 9>/vault/.backup.lock
flock 9
[ "$(sql 'show archive_mode')" = on ] || exit 3
mkdir -p /vault/postgres /vault/points
chown postgres:postgres /vault/postgres
if [ ! -f /vault/files/config ]; then restic init -q; fi
if [ ! -f /vault/postgres/backup/hnu/backup.info ]; then pgbr stanza-create; fi
today="$(date -u +%Y%m%d)"
if [ ! -s /vault/base ] || [ "$(cut -c1-8 /vault/base)" != "$today" ]; then
  pgbr check
  pgbr --type=full backup
  base="$(readlink /vault/postgres/backup/hnu/latest || true)"
  if [ -z "$base" ]; then base="$(ls /vault/postgres/backup/hnu | grep -E '^[0-9]{8}-[0-9]{6}F$' | sort | tail -1)"; fi
  [ -n "$base" ] || exit 4
  echo "$base" > /vault/base.next
  mv /vault/base.next /vault/base
  restic forget --group-by paths --keep-within 9d --prune -q
  find /vault/points -type f -name 'hnu_*' -mtime +8 -delete
fi
# Record the WAL position before taking the immutable-materials snapshot.
point="hnu_$(date -u +%Y%m%d_%H%M%S)_$(od -An -N4 -tu4 /dev/urandom | tr -d ' ')"
segment="$(sql "SELECT pg_walfile_name(pg_create_restore_point('$point'))")"
sql 'SELECT pg_switch_wal()' >/dev/null
restic backup --exclude "/materials/.incoming-*" --host hnu --tag "$point" -q /settings /materials
attempts=0
until pgbr archive-get "$segment" "/tmp/$point.wal" >/dev/null 2>&1; do
  attempts=$((attempts+1)); [ "$attempts" -lt 60 ] || { echo "WAL $segment was not archived" >&2; exit 5; }
  sleep 2
done
rm -f "/tmp/$point.wal"
cat /vault/base > "/vault/points/$point"
touch /tmp/last-success /status/last-success
rm -f /status/failed
echo "RECOVERY_POINT=$point"
