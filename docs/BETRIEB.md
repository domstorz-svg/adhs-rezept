# Betrieb (Runbook)

Für den Pilot mit echten Daten. Alles läuft in der Schweiz, die Datenbank ist von aussen nicht erreichbar.

## Aufbau

```
Internet ──HTTPS──> proxy (Caddy, Zertifikat automatisch)
                      │  Netz «edge»
                    web (ROLE=web, 1..n Instanzen)  ──┐
                    worker (ROLE=worker, genau 1)  ───┤ Netz «internal» (ohne Internet)
                                                     db (Postgres 16, Prüfsummen an)
```

- **web** beantwortet Anfragen, **worker** arbeitet den 5-Minuten-Takt ab (Autopilot, Erinnerungen, Verfall). Startet versehentlich ein zweiter Worker, arbeitet trotzdem nur einer (Datenbank-Sperre).
- Beim Start migriert genau ein Prozess; die anderen warten.
- Bei `docker compose stop` oder einem Deploy fährt jeder Prozess sauber herunter: keine neuen Anfragen, laufende fertig, Takt abwarten (höchstens 15 s).

Dateien: `deploy/docker-compose.prod.yml`, `deploy/Caddyfile`, `deploy/.env.example`.

## Hoster

Beide Anbieter haben Rechenzentren und Firmensitz in der Schweiz und bieten einen Auftragsverarbeitungsvertrag (AVV) nach revDSG:

| | Infomaniak Public Cloud | Exoscale |
|---|---|---|
| Standort | Genf / Winterthur | Genf (ch-gva-2), Zürich (ch-dk-2) |
| Server | VM mit Docker | Compute-Instanz mit Docker |
| Ausser-Haus-Backup | Swiss Backup (S3) | SOS Object Storage (S3) |
| Verwaltetes Postgres | ja | ja (DBaaS) |

Empfehlung für den Pilot: eine VM (2 vCPU, 4 GB) mit dieser Compose-Datei, Backups in den Object Storage des gleichen Anbieters, aber anderes Rechenzentrum. Später verwaltetes Postgres, dann entfällt der Dienst `db`.

## Erstes Aufsetzen

1. VM anlegen (Ubuntu 24.04 LTS), nur Ports 22 (SSH mit Schlüssel), 80, 443 offen. Automatische Sicherheits-Updates an (`unattended-upgrades`).
2. Docker installieren, Repo nach `/srv/adhs` holen.
3. `cp deploy/.env.example deploy/.env`, Werte setzen. `POSTGRES_PASSWORD`: `openssl rand -base64 32`.
4. Schlüssel: `mkdir -p deploy/secrets && umask 077 && echo "k1:$(openssl rand -base64 32)" > deploy/secrets/data_keys`. **Kopie des Schlüssels in den Passwort-Tresor der Firma** (zwei Personen). Ohne Schlüssel sind Backups wertlos.
5. Backup-Schlüssel (age) auf einem Arbeitsgerät erzeugen, nicht auf dem Server: `age-keygen -o adhs-backup.key`. Den öffentlichen Teil (`age1…`) als `BACKUP_AGE_RECIPIENT` in `.env`. Die private Datei in den Tresor.
6. DNS-Eintrag auf die VM, dann `docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d`.
7. Prüfen: `https://<domain>/api/health/ready` und `/api/health/jobs` liefern 200.
8. Erstes Konto: Admin per Datenbank anlegen (Ablauf in einem eigenen Schritt mit der Praxis klären), 2FA einrichten.

## Testumgebung (Staging)

Gleiche Compose-Datei auf einer zweiten, kleineren VM, eigene Domain (`test.…`), eigene Schlüssel, `DEMO_MODE` bleibt aus, **nur erfundene Daten**. Jede neue Version läuft zuerst dort mindestens einen Tag.

## Deploy und Zurück

- Neue Version: `IMAGE=…:<version>` in `.env`, dann `docker compose … pull && docker compose … up -d`. Vorher Backup (`ops/backup.sh`).
- Zurück: alte Version in `IMAGE` eintragen, `up -d`. Migrationen laufen nur vorwärts: Ist eine neue Migration dabei, zuerst in Staging prüfen, im Notfall das Backup von vor dem Deploy zurückspielen.

## Überwachung und Alarm

Externer Prüfdienst (z. B. Uptime Kuma auf einer zweiten VM beim gleichen Anbieter, oder der Monitoring-Dienst des Hosters), jede Minute:

| Adresse | Bedeutung | Alarm |
|---|---|---|
| `/api/health/ready` | Web läuft und erreicht die Datenbank | nach 2 Fehlschlägen |
| `/api/health/jobs` | Takt lief in den letzten 15 Min. ohne Fehler | nach 1 Fehlschlag: **Erinnerungen und Autopilot stehen** |
| Zertifikat | läuft in < 14 Tagen ab | einmal |

Alarm per SMS/E-Mail an zwei Personen. Die Endpunkte enthalten keine Personendaten.

Logs: `docker compose … logs --since 1h web worker`. Die API protokolliert keine Anfrage-Inhalte, Cookies oder Tokens; Caddy filtert sie ebenfalls.

## Löschen nach Fristen

`RETENTION_PURGE=true` in `.env` schaltet den nächtlichen Lösch-Job ein (2 bis 4 Uhr, Rolle `worker`). Er entfernt alte Einnahme-Notizen, Erinnerungen und Benachrichtigungen (90 Tage) und ausgetretene Personen (2 Jahre). **Das ist endgültig**: erst einschalten, wenn die Praxis die Fristen im [Löschkonzept](recht/LOESCHKONZEPT.md) bestätigt hat, und vorher in der Testumgebung laufen lassen.

## Backups

- Täglich 02:15 per cron: `ops/backup.sh` (verschlüsselt mit age, Kopie per rclone in den Object Storage). Aufbewahrung lokal 35 Tage, im Object Storage per Lebenszyklus-Regel 90 Tage.
- **Monatlich Wiederherstellung üben**: `ops/restore-check.sh <datei>` gegen eine leere Prüf-Datenbank. Das Skript prüft die Protokoll-Kette und ob jedes verschlüsselte Feld mit den Schlüsseln lesbar ist. Ergebnis notieren (Datum, Dauer, in Ordnung ja/nein).
- Die CI übt das bei jedem Pull Request automatisch mit Demo-Daten (Job «Backup und Wiederherstellung»).

Ziele: höchstens 24 h Datenverlust (RPO), Wiederherstellung in 4 h (RTO).

## Vorfall

1. Ausfall: Hoster-Status prüfen, `docker compose ps`, Logs. Praxis informieren: Bestellungen per Telefon, nichts geht verloren, was schon in der App ist.
2. Verdacht auf Datenabfluss: Zugänge sperren, Schlüssel wechseln (docs/SCHLUESSEL.md), Praxisleitung informieren. Meldung an den EDÖB innert der gesetzlichen Frist prüfen (revDSG Art. 24), Betroffene informieren, wenn nötig.
