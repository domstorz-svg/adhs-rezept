#!/usr/bin/env bash
# Wiederherstellung üben: Backup entschlüsseln, in eine LEERE Prüf-Datenbank laden, Inhalt prüfen.
# Monatlich ausführen (Runbook docs/BETRIEB.md). Nie gegen die Produktions-Datenbank!
#
#   ops/restore-check.sh backups/adhs-20261130T021500Z.dump.age
#   BACKUP_AGE_IDENTITY    Datei mit dem privaten age-Schlüssel (liegt NICHT auf dem Server)
#   RESTORE_DATABASE_URL   leere Prüf-Datenbank
#   DATA_KEYS / DATA_KEYS_FILE / DATA_KEY  Schlüssel der Feld-Verschlüsselung (zeigt, dass Backup + Schlüssel zusammen reichen)
set -euo pipefail
file="${1:?Backup-Datei angeben}"
: "${BACKUP_AGE_IDENTITY:?BACKUP_AGE_IDENTITY fehlt}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL fehlt}"
here="$(cd "$(dirname "$0")/.." && pwd)"

if [ -f "$file.sha256" ]; then
  [ "$(sha256sum "$file" | awk '{print $1}')" = "$(cat "$file.sha256")" ] || { echo "Prüfsumme stimmt nicht: $file" >&2; exit 1; }
fi
n="$(psql "$RESTORE_DATABASE_URL" -tAc "select count(*) from information_schema.tables where table_schema='public'")"
[ "$n" = "0" ] || { echo "Prüf-Datenbank ist nicht leer ($n Tabellen). Abbruch." >&2; exit 1; }

age -d -i "$BACKUP_AGE_IDENTITY" "$file" | pg_restore --no-owner --no-privileges --exit-on-error -d "$RESTORE_DATABASE_URL"
echo "Geladen. Prüfe Inhalt …"
if [ -f "$here/api/dist/checkRestore.js" ]; then
  (cd "$here/api" && DATABASE_URL="$RESTORE_DATABASE_URL" node dist/checkRestore.js)
else
  (cd "$here/api" && DATABASE_URL="$RESTORE_DATABASE_URL" npx tsx src/checkRestore.ts)
fi
