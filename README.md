# ADHS-Rezept: Testversion (Demo)

Nachbestellung von ADHS-Medikamenten ohne Mail: **Patienten-App** (Expo, iOS/Android), **Praxis-Cockpit** (Web, für Ärztin, MPA, Praxisleitung, Admin) und **API** (Node/Fastify + Postgres).

> Nur erfundene Beispieldaten. Keine echten Patientendaten eingeben. Kein offizielles Produkt einer Praxis.
> Das Betäubungsmittelrezept bleibt Papier mit Originalunterschrift. Die App ersetzt nur Bestellung, Freigabe, Status und Versand-Tracking.

Spezifikation: Konzept-Dokument und klickbarer Prototyp (Links im Projekt).

## Vorschau mit Docker (ein Befehl)

Voraussetzung: Docker mit Compose (Docker Desktop, OrbStack oder `colima start`).

```bash
docker compose up --build      # oder: npm run demo
```

- Praxis-Cockpit: <http://localhost:8080>
- Patienten-App (Web-Vorschau, am besten in schmalem Fenster / Handy-Ansicht der DevTools): <http://localhost:8080/app/>
- Demo-Daten zurücksetzen: `npm run demo:reset` (löscht das DB-Volume, lädt beim Start neu)
- Stoppen: `npm run demo:stop`

Beim ersten Start werden Migrationen angewendet und Demo-Daten geladen (`DEMO_SEED=if-empty`); danach bleiben Änderungen erhalten. Der Port ist nur auf `127.0.0.1` offen, die Datenbank gar nicht. Der `DATA_KEY` in `docker-compose.yml` ist ein öffentlicher Demo-Schlüssel – für jedes Hosting eigenen setzen.

## Schnellstart (lokal, ohne Docker)

Voraussetzungen: Node 22, Postgres 16.

```bash
# Datenbank
createuser adhs -P            # Passwort: adhs_dev
createdb adhs -O adhs

npm install                   # API + Cockpit (npm-Workspaces)
(cd app && npm install)       # Patienten-App separat

npm run seed -w api           # setzt DB zurück und lädt Demo-Daten
npm run build -w cockpit
(cd app && EXPO_OFFLINE=1 npx expo export --platform web --output-dir dist)
npm run dev -w api            # http://localhost:8080  (Cockpit) und /app/ (App-Webvorschau)
npm test -w api               # End-to-End- und Sicherheits-Tests über die API
```

Tests ohne lokales Postgres (Wegwerf-Datenbank im Container):

```bash
docker run -d --name adhs-testdb -e POSTGRES_USER=adhs -e POSTGRES_PASSWORD=adhs_dev -e POSTGRES_DB=adhs -p 127.0.0.1:55432:5432 postgres:16-alpine
DATABASE_URL=postgres://adhs:adhs_dev@127.0.0.1:55432/adhs LOG_LEVEL=silent npm test -w api
```

E2E-Tests (Playwright) gegen die laufende Docker-Demo; legen eigene Testpatienten an, laufen also ohne Reset beliebig oft:

```bash
cd e2e && npm ci && npx playwright install chromium
npx playwright test               # oder mit installiertem Chrome: npm run test:chrome
```

CI (GitHub Actions): API-Tests mit Postgres, Build Cockpit, Typecheck App, danach E2E gegen `docker compose up`.

> **CI noch nicht aktiv:** Die Workflow-Datei liegt vorerst unter `ci/github-actions-ci.yml`, weil das lokale GitHub-Token keine `workflow`-Berechtigung hat und GitHub den Push nach `.github/workflows/` abgelehnt hat (sichere Variante: nichts am Token ändern ohne Rückfrage). Aktivieren:
> `gh auth refresh -h github.com -s workflow && ./scripts/ci-aktivieren.sh`
> Die ursprünglichen, nicht gepushten Commits mit der Datei am alten Ort liegen lokal im Branch `lokal/mit-workflow-originale` (kann danach gelöscht werden).

Native App: `cd app && EXPO_PUBLIC_API_URL=http://<IP>:8080 npx expo start` und mit Expo Go öffnen.

### Demo-Zugänge

| Wer | Login |
|---|---|
| Dr. med. A. Keller (Ärztin) | `keller@demo.example` |
| Dr. med. M. Huber (Arzt) | `huber@demo.example` |
| S. Brunner (MPA, Standort A) | `brunner@demo.example` |
| T. Rossi (MPA, Standort B) | `rossi@demo.example` |
| L. Graf (MPA, Standort C) | `graf@demo.example` |
| R. Meier (Praxisleitung) | `leitung@demo.example` |
| IT-Admin | `admin@demo.example` |

Passwort für alle: `Demo-Praxis-2026`. Beim ersten Login wird 2FA (TOTP) eingerichtet; im Demo-Modus gibt es den Knopf «Code ohne App anzeigen».
Patienten-App: Code `DEMO-LUCA` + Jahrgang `1991` (Luca M.) oder `DEMO-ELENA` + `2001`.

## Sicherheit (umgesetzt)

- **Praxis**: Passwort (Argon2id) + TOTP-2FA Pflicht (jeder Code nur einmal gültig), neue Sitzungs-ID nach 2FA, Sperre nach 5 Fehlversuchen pro E-Mail und IP (15 Min.; ein Angreifer sperrt nur sich selbst, unbekannte E-Mails verhalten sich identisch), globale Schwelle 50 Fehlversuche sperrt nur IPs ohne frühere erfolgreiche Anmeldung, Sitzung endet nach 15 Min. Inaktivität, Cookie `HttpOnly` + `SameSite=Strict`, CSRF-Header auf allen ändernden Anfragen (auch Login/Logout).
- **Patienten**: einmaliger Aktivierungscode (14 Tage) + Jahrgang, Gerätebindung (Geheimnis im Keychain/Keystore; Web-Vorschau als HttpOnly-Cookie, nie in `localStorage`), 6-stellige PIN (Argon2id, schwache PINs verboten, 5 Fehlversuche sperren das Gerät), Face ID optional, App sperrt nach 1 Min. im Hintergrund, «Alle Geräte abmelden».
- **Rollen**: nur die verschreibende Ärztin gibt frei; MPA versendet; Praxisleitung sieht nur Kennzahlen (BtM-Liste pseudonymisiert); Admin sieht keine Gesundheitsdaten.
- **Standorte**: Ärztin sieht ihre eigenen Patienten (an allen Standorten) plus ihren Standort; MPA nur ihren Standort; Personal ohne Standort (Admin, Leitung) alles im Rahmen der Rolle. Fremde Patienten liefern 404.
- **Verschlüsselung**: Patientennamen, Check-ins, Nachrichten, Ablehnungsgründe AES-256-GCM auf Feldebene (`DATA_KEY`, in Produktion aus HSM/KMS).
- **Protokoll**: jede Aktion und Lesezugriffe, Hash-Kette mit Prüfung im Cockpit, DB-Trigger blockieren UPDATE/DELETE/TRUNCATE.
- **Fachliche Prüfungen**: eine offene Bestellung pro Patient, Warnung bei früher Bestellung (>14 Tage Vorrat) oder <20 Tagen seit letzter, 3 Monate nur mit bestätigter Begründung, Kontrolle fällig nach 180 Tagen.
- HTTP: Helmet (CSP nur `'self'`, HSTS bei HTTPS, no-referrer), Rate-Limits, `Cache-Control: no-store`, Schriften selbst gehostet (keine Google-Requests), ungültige IDs → 404.
- **Demo-Modus** (Demo-Konten, 2FA-Code ohne App) ist mit `NODE_ENV=production` aus, ausser `DEMO_MODE=true` ist ausdrücklich gesetzt.
- **Tests**: `api/test/security.test.ts` prüft Rollenmatrix, Datenminimierung, Sitzungsablauf, 2FA-Replay und -Sperre, CSRF, Patienten-Isolation, PIN-/Code-Sperren, Verschlüsselung, Protokoll und Header.

Bekannte Restrisiken (vor Pilot klären):

- Rate-Limits und Login-Sperre arbeiten pro IP: hinter einem Proxy zwingend `TRUST_PROXY=true`, sonst teilen sich alle eine IP.
- Personal mit mehreren Standorten ist nicht abbildbar (ein Standort pro Konto).

## Aufbau

```
api/      Fastify + pg, SQL-Migrationen (api/migrations), Seed, Tests (api/test)
cockpit/  Vite + React, Seiten in cockpit/src/pages
app/      Expo (SDK 58), src/Onboarding.tsx (Aktivierung/PIN), src/Main.tsx (Heute, Bestellen, Termine, Nachrichten, Ich)
```

## Stand & nächste Schritte

Stand 29.11.2026:

- [x] API komplett für den Kernablauf: Aktivieren → Bestellen mit Check-in → Freigeben/Kontrolle/Ablehnen → Drucken/Versenden (Formular-Nr.) → Apotheke «bereit» (simuliert) → Abholen. Dazu Termine, Nachrichten, Erinnerungen, Verwaltung, Auswertung, BtM-Übersicht, Protokoll. `npm test -w api` grün.
- [x] Cockpit: alle Bereiche gebaut und gegen die API geprüft (Login mit 2FA, Fokus-Modus mit Tasten F/K/→).
- [x] Docker: `docker compose up --build` startet Postgres + API mit Cockpit und App-Web (Multi-Stage, read-only Container, ohne Root).
- [x] ADHS-Feinschliff: 5 Sek. «Rückgängig» nach Freigabe/Kontrolle (Taste Z), Esc schliesst Dialoge, Toasts bleiben je nach Textlänge stehen, «Frage X von 4», Doppeltipp-Schutz, «Bewegung reduzieren» respektiert, Touch-Ziele ≥ 44 px.
- [x] Sicherheit: 35 API-Tests grün. Behoben: PIN- und Aktivierungs-Sperre griffen nie (Zähler wurden zurückgerollt), 2FA-Replay, Demo-Modus standardmässig an, Admin sah Medikamente, 500er bei ungültigen IDs, Login ohne CSRF-Header.
- [x] Restrisiken behoben: Login-Sperre verrät keine Konten mehr und sperrt die Praxis nicht aus, Geräte-Geheimnis der Web-Vorschau nur als HttpOnly-Cookie, Sichtbarkeit nach Standort. 46 API-Tests, 6 E2E-Tests, CI.
- [x] Patienten-App: Aktivierung, PIN/Face ID, Heute-Karte mit Tablettenreihe, «Du bist dran / Praxis ist dran», 4-Fragen-Bestellung, Status-Leiste, Termine, Nachrichten, Vorrat korrigieren, Geräte abmelden. Webvorschau unter `/app/` getestet.

Nächste Schritte:

1. **Hosting für Testpersonen**: Schweizer Anbieter (z. B. Infomaniak, Exoscale), HTTPS, `SECURE_COOKIES=true`, `TRUST_PROXY=true`, eigener `DATA_KEY`.
2. **Push-Mitteilungen** ohne Inhalt (Expo Notifications) statt Abfragen alle 8 s; Erinnerungen (`reminder`) per Job verschicken.
3. Sicherheit vor Pilot: Key-Rotation, Trennung Identitäts-/Gesundheitsdatenbank, Passkeys, externer Pentest, DSFA.
4. Zeitzone: Erinnerungen rechnen fest mit UTC+1 (`api/src/routes/patient.ts`), auf Europe/Zurich umstellen.
