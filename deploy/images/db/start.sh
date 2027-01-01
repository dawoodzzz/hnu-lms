#!/bin/sh
set -eu
cp /run/secrets/db-key /tmp/server.key
chmod 600 /tmp/server.key
chown postgres:postgres /tmp/server.key
export PGBACKREST_REPO1_CIPHER_PASS="$(cat /run/secrets/archive)"
exec docker-entrypoint.sh "$@" -c ssl=on -c ssl_cert_file=/run/secrets/db-crt -c ssl_key_file=/tmp/server.key -c hba_file=/ops/hba.conf -c archive_mode="${ARCHIVE_MODE:-on}" -c archive_timeout=300 -c "archive_command=pgbackrest --config=/ops/backrest.conf --stanza=hnu archive-push %p"
