#!/bin/bash
# Restore a custom-format archive into an empty database.
# Usage: DATABASE_URL=postgresql://.../target scripts/postgres-restore.sh /path/to/backup.dump
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: DATABASE_URL=... $0 <backup-file>" >&2
  exit 1
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

if [[ ! -f "$1" ]]; then
  echo "Backup file not found" >&2
  exit 1
fi

# Newer pg_restore clients emit SET transaction_timeout, which PostgreSQL 16 rejects.
pg_restore --no-owner --file=- "$1" \
  | sed -E '/^[[:space:]]*SET[[:space:]]+transaction_timeout[[:space:]]*=/d' \
  | psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f -
