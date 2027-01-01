#!/bin/sh
set -eu
point="${1:-}"
echo "$point" | grep -Eq '^hnu_[0-9]{8}_[0-9]{6}_[0-9]+$'
[ -f "/vault/points/$point" ] || exit 2
[ -z "$(ls -A /var/lib/postgresql/data)" ] && [ -z "$(ls -A /materials)" ] || { echo 'Only empty recovery volumes are accepted.' >&2; exit 3; }
base="$(cat "/vault/points/$point")"
export PGBACKREST_REPO1_CIPHER_PASS="$(cat /run/secrets/archive)"
export RESTIC_REPOSITORY=/vault/files RESTIC_PASSWORD_FILE=/run/secrets/files-pass
export RESTIC_CACHE_DIR=/tmp/restic
chown postgres:postgres /var/lib/postgresql/data
chmod 700 /var/lib/postgresql/data
gosu postgres pgbackrest --config=/ops/backrest.conf --stanza=hnu --set="$base" --type=name --target="$point" --target-action=promote --archive-mode=off restore
restic --no-lock restore latest --tag "$point" --include /materials --target / --verify
chown 1000:1000 /materials
echo "Restored base $base with materials for $point. Start PostgreSQL with archive mode off."
