#!/bin/bash
# Dump one database to a custom-format archive.
# Usage: DATABASE_URL=postgresql://... scripts/postgres-backup.sh /path/to/backup.dump
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: DATABASE_URL=... $0 <backup-file>" >&2
  exit 1
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

pg_dump --format=custom --no-owner --file "$1" "$DATABASE_URL"
