#!/usr/bin/env bash
set -euo pipefail

DB="/var/lib/itd-cinema/cinema.sqlite"
DEST="/var/lib/itd-cinema/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$DEST"
if [ ! -f "$DB" ]; then
    echo "База данных не найдена: $DB" >&2
    exit 1
fi

sqlite3 "$DB" ".timeout 5000" ".backup '$DEST/cinema-$STAMP.sqlite'"
find "$DEST" -maxdepth 1 -type f -name 'cinema-*.sqlite' -mtime +14 -delete
echo "Бэкап создан: $DEST/cinema-$STAMP.sqlite"
