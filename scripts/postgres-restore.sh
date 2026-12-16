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

pg_restore --no-owner --exit-on-error --dbname "$DATABASE_URL" "$1"
