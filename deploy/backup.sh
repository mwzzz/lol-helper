#!/usr/bin/env bash
set -euo pipefail

DB_FILE="/opt/lol-helper/data/lol-helper.sqlite"
BACKUP_DIR="/opt/lol-helper/data/backups"
KEEP_DAYS=14

mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB_FILE" ]; then
  echo "[backup] DB file not found: $DB_FILE (skipping)"
  exit 0
fi

STAMP=$(TZ=Asia/Shanghai date +%Y%m%d-%H%M%S)
OUT_FILE="$BACKUP_DIR/lol-helper-$STAMP.sqlite"

# WAL-safe online snapshot
sqlite3 "$DB_FILE" ".backup '$OUT_FILE'"
gzip -f "$OUT_FILE"

# Prune backups older than KEEP_DAYS
find "$BACKUP_DIR" -name 'lol-helper-*.sqlite.gz' -type f -mtime +"$KEEP_DAYS" -delete

echo "[backup] Created ${OUT_FILE}.gz"
