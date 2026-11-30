#!/usr/bin/env bash
# Verschlüsseltes Backup der Datenbank. Der Server kennt nur den öffentlichen Schlüssel (age):
# Wer den Server übernimmt, kann alte Backups nicht lesen.
#
#   DATABASE_URL          Quelle (postgres://…)
#   BACKUP_AGE_RECIPIENT  öffentlicher age-Schlüssel (age1…), mehrere mit Komma
#   BACKUP_DIR            lokaler Ordner (Standard: ./backups)
#   BACKUP_KEEP_DAYS      lokale Aufbewahrung in Tagen (Standard: 35)
#   RCLONE_REMOTE         optional, z. B. «swissbackup:adhs» (Infomaniak Swiss Backup, Exoscale SOS); Kopie ausser Haus
#
# Täglich per cron, z. B.: 15 2 * * * cd /srv/adhs && ops/backup.sh >> /var/log/adhs-backup.log 2>&1
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL fehlt}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT fehlt (öffentlicher age-Schlüssel)}"
dir="${BACKUP_DIR:-./backups}"
keep="${BACKUP_KEEP_DAYS:-35}"
mkdir -p "$dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$dir/adhs-$stamp.dump.age"
recipients=()
IFS=',' read -ra keys <<< "$BACKUP_AGE_RECIPIENT"
for k in "${keys[@]}"; do recipients+=(-r "$k"); done

umask 077
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" | age "${recipients[@]}" -o "$file.tmp"
mv "$file.tmp" "$file"
sha256sum "$file" | awk '{print $1}' > "$file.sha256"
echo "Backup: $file ($(du -h "$file" | cut -f1))"

if [ -n "${RCLONE_REMOTE:-}" ]; then
  rclone copy "$file" "$RCLONE_REMOTE/" && rclone copy "$file.sha256" "$RCLONE_REMOTE/"
  echo "Kopie ausser Haus: $RCLONE_REMOTE"
fi

find "$dir" -name 'adhs-*.dump.age*' -mtime +"$keep" -print -delete | sed 's/^/Gelöscht (älter als '"$keep"' Tage): /'
