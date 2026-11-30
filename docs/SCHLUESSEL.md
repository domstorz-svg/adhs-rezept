# Verschlüsselung und Schlüssel

## Was verschlüsselt ist

AES-256-GCM auf Feldebene. Jeder Wert ist an sein Feld und an die Person gebunden (Kontext als *Additional Authenticated Data*). Kopiert jemand mit Datenbankzugriff einen verschlüsselten Wert in eine andere Zeile oder ein anderes Feld, lässt er sich dort nicht mehr entschlüsseln.

| Tabelle | Spalte | Inhalt |
|---|---|---|
| `patient` | `name_enc` | Name |
| `patient` | `birth_year_enc` | Jahrgang (zweiter Faktor der Aktivierung, Quasi-Identifikator) |
| `medication` | `name_enc` | Medikament |
| `rx_order` | `medication_name_enc` | Medikament zum Zeitpunkt der Bestellung |
| `rx_order` | `checkin_enc` | Check-in (Wirkung, Nebenwirkungen, Schlaf) |
| `rx_order` | `reject_reason_enc` | Begründung einer Ablehnung |
| `message` | `body_enc` | Nachrichten |
| `warning_event` | `reason_enc` | Begründung beim Übergehen einer Stopp-Warnung |
| `staff_user`, `staff_session` | `totp_secret_enc`, `pending_totp_secret_enc` | 2FA-Geheimnisse |

Die Liste steht als Code in `api/src/fields.ts`. Der Test `api/test/encryption.test.ts` schlägt fehl, wenn eine neue `*_enc`-Spalte dort fehlt, und er durchsucht die Tabellen nach Medikamentennamen, Namen und Jahrgängen im Klartext.

**Bewusst im Klartext**, weil Berechnungen und Abfragen sie brauchen und sie ohne Medikament und Namen wenig aussagen: Dosierschema (`1-0-0`), Tablettenzahlen, Pausentage, Warn-Flags (z. B. `NOTFALL`), Zeitstempel, Patientennummer (`P-1001`), Standort, Apotheke. Im Protokoll (`audit_log`) stehen keine Gesundheitsdaten, nur Aktionen und Nummern.

## Schlüsselring

| Variable | Bedeutung |
|---|---|
| `DATA_KEYS` | `k2:<base64>,k1:<base64>`: alle Schlüssel, die noch gelesen werden müssen |
| `DATA_KEYS_FILE` | Pfad zu einer Datei mit demselben Inhalt (eine Zeile pro Schlüssel erlaubt). Für Secrets aus einem KMS oder Secret-Store, als Datei eingehängt. Hat Vorrang vor `DATA_KEYS`. |
| `DATA_KEY_ACTIVE` | ID des Schlüssels für neue Werte. Ohne Angabe: der erste in der Liste |
| `DATA_KEY` | Alte Variante mit einem Schlüssel. Gilt als `k1` |

Neuen Schlüssel erzeugen: `npm run keys:new -w api` (32 Zufallsbyte, base64).

In Produktion startet die API ohne Schlüssel nicht. Der Demo-Schlüssel in `docker-compose.yml` ist öffentlich und nur für die lokale Vorschau.

## Schlüssel wechseln (Rotation)

1. Neuen Schlüssel erzeugen und **vorne** ergänzen: `DATA_KEYS=k2:<neu>,k1:<alt>`, `DATA_KEY_ACTIVE=k2`.
2. Server neu starten. Neue Werte werden ab jetzt mit `k2` verschlüsselt, alte bleiben lesbar.
3. `npm run keys:rotate -w api` (im Container: `node dist/rekey.js`). Verschlüsselt alle Werte in einer Transaktion neu und schreibt einen Eintrag ins Protokoll (`keys.rotated`). Ein zweiter Lauf ändert nichts.
4. `k1` aus `DATA_KEYS` entfernen, Server neu starten.
5. Alten Schlüssel im KMS deaktivieren, aber erst nach Ablauf der Backup-Aufbewahrung löschen: Alte Backups brauchen ihn noch.

Empfehlung: jährlich wechseln, sofort bei Verdacht auf Abfluss oder wenn eine Person mit Zugriff auf Schlüssel die Firma verlässt.

`warning_event` ist nur zum Anhängen. Einzige Ausnahme: Während eines Schlüsselwechsels (`app.rekey`) darf `reason_enc` neu geschrieben werden, keine andere Spalte. Das prüft ein Datenbank-Trigger.

## Schlüssel aus einem Schweizer KMS

Der Code liest die Schlüssel nur aus Umgebung oder Datei. Damit funktioniert jeder Secret-Store, der eine Datei einhängt, ohne eigene Programmierung:

- **Infomaniak / Exoscale (Kubernetes)**: Kubernetes-Secret als Datei unter `/run/secrets/data_keys`, `DATA_KEYS_FILE=/run/secrets/data_keys`. Das Secret selbst mit Sealed Secrets oder SOPS verschlüsselt im Repo der Infrastruktur.
- **Mit HSM**: Schlüssel als *Envelope*: Der Datenschlüssel liegt nur verschlüsselt mit einem HSM-Schlüssel im Secret-Store; ein Init-Container entschlüsselt ihn beim Start in eine Datei im Arbeitsspeicher (`tmpfs`).

## Nächster Schritt: Identität und Gesundheit trennen

Heute liegen beide in derselben Datenbank, aber getrennt verschlüsselt. Die vollständige Trennung (eigene Datenbank für Name und Jahrgang, verknüpft nur über eine zufällige ID, eigener Schlüssel und eigene Zugangsdaten) ist der nächste Ausbau. Sie verändert fast jede Abfrage im Cockpit und lohnt sich, sobald das Hosting steht.
