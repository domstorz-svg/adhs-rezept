# ADHS-Rezept: Testversion (Demo)

Nachbestellung von ADHS-Medikamenten ohne Mail: **Patienten-App** (Expo, iOS/Android), **Praxis-Cockpit** (Web, für Ärztin, MPA, Praxisleitung, Admin) und **API** (Node/Fastify + Postgres).

> Nur erfundene Beispieldaten. Keine echten Patientendaten eingeben. Kein offizielles Produkt einer Praxis.
> Das Betäubungsmittelrezept bleibt Papier mit Originalunterschrift. Die App ersetzt nur Bestellung, Freigabe, Status und Versand-Tracking.

Spezifikation: Konzept-Dokument und klickbarer Prototyp (Links im Projekt). **Klick-Anleitung mit Screenshots: [docs/DEMO.md](docs/DEMO.md).**

Betrieb und Recht: [Runbook Betrieb](docs/BETRIEB.md) (Hosting CH, Überwachung, Backups), [Schlüssel](docs/SCHLUESSEL.md), [Zweckbestimmung/MepV](docs/recht/ZWECKBESTIMMUNG.md), [DSFA-Entwurf](docs/recht/DSFA.md), [Pentest-Auftrag](docs/recht/PENTEST-AUFTRAG.md), [Sicherheits-Selbsttest](docs/sicherheit/SELBSTTEST.md), [Rechts-Checkliste](docs/recht/RECHTS-CHECKLISTE.md), [Löschkonzept](docs/recht/LOESCHKONZEPT.md), [Datenschutzerklärung App](docs/recht/DATENSCHUTZERKLAERUNG-APP.md).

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

CI (GitHub Actions): Lint, API-Tests mit Mindest-Abdeckung, Build Cockpit, Typecheck App, Backup-und-Wiederherstellungs-Probe, danach E2E gegen `docker compose up`. Workflow «Sicherheit»: CodeQL, `npm audit`, Geheimnis-Suche (gitleaks), Container-Scan (Grype), wöchentlich auch ohne Änderung. Dependabot hält Pakete aktuell.

Qualität lokal: `npm run lint`, `npm run test:coverage`. Gemeinsamer Vertrag der Antworten: `contract/index.ts` (API-Test `contract.test.ts` prüft echte Antworten dagegen; Cockpit und App nutzen die Typen). Tests der nativen App auf Geräten: `app/.maestro/` (siehe dort).

Die Workflow-Datei liegt unter `.github/workflows/ci.yml` und läuft bei jedem Push auf main und bei jedem Pull Request.

Native App: `cd app && EXPO_PUBLIC_API_URL=http://<IP>:8080 npx expo start` und mit Expo Go öffnen.

### Demo-Zugänge

| Wer | Login |
|---|---|
| Dr. med. A. Keller (Ärztin) | `keller@demo.example` |
| Dr. med. M. Huber (Arzt) | `huber@demo.example` |
| S. Brunner (MPA, Standort A) | `brunner@demo.example` |
| T. Rossi (MPA, Standort B) | `rossi@demo.example` |
| L. Graf (MPA, Standort C) | `graf@demo.example` |
| N. Weber (MPA, Springerin Standort B + C) | `weber@demo.example` |
| R. Meier (Praxisleitung) | `leitung@demo.example` |
| IT-Admin | `admin@demo.example` |

Passwort für alle: `Demo-Praxis-2026`. Beim ersten Login wird 2FA (TOTP) eingerichtet; im Demo-Modus gibt es den Knopf «Code ohne App anzeigen».
Patienten-App: Code `DEMO-LUCA` + Jahrgang `1991` (Luca M.) oder `DEMO-ELENA` + `2001`.

## Sicherheit (umgesetzt)

- **Praxis**: Passwort (Argon2id) + TOTP-2FA Pflicht (jeder Code nur einmal gültig), neue Sitzungs-ID nach 2FA, Sperre nach 5 Fehlversuchen pro E-Mail und IP (15 Min.; ein Angreifer sperrt nur sich selbst, unbekannte E-Mails verhalten sich identisch), globale Schwelle 50 Fehlversuche sperrt nur IPs ohne frühere erfolgreiche Anmeldung, Sitzung endet nach 15 Min. Inaktivität, Cookie `HttpOnly` + `SameSite=Strict`, CSRF-Header auf allen ändernden Anfragen (auch Login/Logout).
- **Patienten**: einmaliger Aktivierungscode (14 Tage) + Jahrgang, Gerätebindung (Geheimnis im Keychain/Keystore; Web-Vorschau als HttpOnly-Cookie, nie in `localStorage`), 6-stellige PIN (Argon2id, schwache PINs verboten, 5 Fehlversuche sperren das Gerät), Face ID optional, App sperrt nach 1 Min. im Hintergrund, «Alle Geräte abmelden».
- **Rollen**: nur die verschreibende Ärztin gibt frei; MPA versendet, legt Patienten an und gibt Aktivierungscodes aus; Praxisleitung sieht nur Kennzahlen (BtM-Liste pseudonymisiert); Admin verwaltet Konten und kann App-Geräte abmelden, sieht aber keine Gesundheitsdaten (auch im Protokoll sind fachliche Details für ihn geschwärzt) und kann keine Codes erzeugen (sonst könnte er mit dem Jahrgang ein Patientenkonto übernehmen). Die Rechte stehen als eine Tabelle in `api/test/roles.test.ts`; eine neue Route ohne Eintrag lässt den Test scheitern.
- **Standorte**: Personal kann an mehreren Standorten arbeiten (Tabelle `staff_user_site`). Ärztin sieht ihre eigenen Patienten (an allen Standorten) plus ihre Standorte; MPA nur ihre Standorte; Praxisleitung und Admin standortübergreifend im Rahmen der Rolle. Ärztin/MPA ohne Standort sehen niemanden (fail-safe, nie «alle»). Fremde Patienten und Bestellungen liefern 404, nicht 403.
- **Neuer Aktivierungscode** für ein Konto mit angemeldetem Gerät: Die Person bekommt eine Nachricht in der App («Warst du das nicht? …»).
- **Proxy**: `TRUST_PROXY` nimmt die IP/CIDR des eigenen Reverse-Proxys (empfohlen) oder eine Hop-Anzahl; ohne Angabe wird `X-Forwarded-For` ignoriert (gefälschte Header umgehen keine Sperre). Kommt der Header trotzdem an, warnt das Log einmal.
- **Verschlüsselung**: alle Gesundheitsdaten (Name, Jahrgang, Medikament, Check-ins, Nachrichten, Begründungen) AES-256-GCM auf Feldebene, jeder Wert an Feld und Person gebunden. Schlüsselring mit Rotation (`DATA_KEYS`, `DATA_KEYS_FILE`, `npm run keys:rotate -w api`). Details: [docs/SCHLUESSEL.md](docs/SCHLUESSEL.md).
- **Protokoll**: jede Aktion und Lesezugriffe, Hash-Kette mit Prüfung im Cockpit, DB-Trigger blockieren UPDATE/DELETE/TRUNCATE.
- **Fachliche Prüfungen**: eine offene Bestellung pro Patient, Warnung bei früher Bestellung (>14 Tage Vorrat) oder <20 Tagen seit letzter, 3 Monate nur mit bestätigter Begründung, Kontrolle fällig nach 180 Tagen.
- HTTP: Helmet (CSP nur `'self'`, HSTS bei HTTPS, no-referrer), Rate-Limits, `Cache-Control: no-store`, Schriften selbst gehostet (keine Google-Requests), ungültige IDs → 404.
- **Demo-Modus** (Demo-Konten, 2FA-Code ohne App) ist mit `NODE_ENV=production` aus, ausser `DEMO_MODE=true` ist ausdrücklich gesetzt.
- **Tests**: `api/test/security.test.ts` prüft Rollen, Datenminimierung, Sitzungsablauf, 2FA-Replay und -Sperre, CSRF, Patienten-Isolation, PIN-/Code-Sperren, Verschlüsselung, Protokoll und Header. `api/test/roles.test.ts` prüft alle Cockpit-Routen gegen alle 4 Rollen, Admin ohne Gesundheitsdaten und ohne Konto-Übernahme, mehrere Standorte, Kontodeaktivierung, Höchstdauer der Sitzung, App-Sitzungen, Demo-Schalter und `TRUST_PROXY`. E2E: HTML in Nachrichten wird nur als Text gezeigt, Header, CSRF, Abmelden.

Bekannte Restrisiken (vor Pilot klären):

- Rate-Limits und Login-Sperre arbeiten pro IP: hinter einem Proxy `TRUST_PROXY=<Proxy-IP>` setzen (das Log warnt, wenn es fehlt). Rate-Limits liegen im Speicher eines Prozesses; bei mehreren Instanzen einen gemeinsamen Speicher (Redis) verwenden.
- Das nächtliche Löschen nach Fristen ist gebaut, aber aus (`RETENTION_PURGE`), bis die Praxis die Fristen bestätigt ([Löschkonzept](docs/recht/LOESCHKONZEPT.md)).
- Admin kann App-Geräte abmelden, aber keine Codes ausgeben: Das ist die sichere Variante, verlangt aber, dass immer eine MPA erreichbar ist.

## Entscheidungen ohne Rückfrage (sichere Variante gewählt)

- **Admin** gibt keine Aktivierungscodes aus und legt keine Patienten an (Konto-Übernahme), darf aber Geräte abmelden.
- **Personal ohne Standort** (Ärztin/MPA) sieht keine fremden Patienten statt alle.
- **Fremde Bestellungen** liefern 404 statt 403.
- **TRUST_PROXY=true** bleibt möglich, warnt aber; empfohlen ist die Proxy-IP.
- **Formular-Layout**: Die Feldpositionen im Sammeldruck (`api/src/printBatch.ts`, `FORM`) sind ein Platzhalter. Das echte amtliche Formular lag nicht vor; vor dem Einsatz mit einem Original abgleichen. Der Strichcode trägt nur die Bestellnummer, keine Patientendaten.
- **Einnahme-Erinnerung** (PR 11) ist standardmässig aus; die Person schaltet sie unter «Ich» ein. Tägliche Pushs sind persönlicher als die Bestell-Erinnerung, deshalb kein Opt-out-Standard.
- **Push**: Standard `PUSH_PROVIDER=log` (nichts verlässt den Server). Der Expo-Versand ist eingebaut, aber nur mit ausdrücklicher Einstellung aktiv, weil er Dienste ausserhalb der Schweiz nutzt.
- **Design**: Der klickbare Prototyp war von dieser Umgebung aus nicht erreichbar. Der Feinschliff folgt den Farben, Schriften und Mustern, die bereits aus dem Prototyp im Code stehen (tiefes Grün, warmes Gelb, Lexend/Outfit, «Du bist dran / Praxis ist dran», Tablettenreihe, Fokus-Karte), und gängigen ADHS-Prinzipien (Fehler verhindern, Zeit sichtbar machen, keine Beschämung, wenig Reize). Abgleich mit dem Prototyp bitte noch von Hand.
- **Demo-Datenbank** wurde für die neuen Demo-Konten zurückgesetzt (nur Demo-Daten).

## Aufbau

```
api/      Fastify + pg, SQL-Migrationen (api/migrations), Seed, Tests (api/test); Cockpit-Routen nach Bereich in api/src/routes/staff/
cockpit/  Vite + React, Seiten in cockpit/src/pages
app/      Expo (SDK 58), src/Onboarding.tsx (Aktivierung/PIN), src/Main.tsx (Navigation), src/screens/ (Heute, Bestellen, Termine, Nachrichten, Ich)
contract/ gemeinsame Form der API-Antworten (zod), von API-Tests geprüft, von Cockpit und App als Typen genutzt
deploy/   Compose + Caddy für Produktion/Staging; ops/ Backup und Wiederherstellungs-Probe
```

## Umsetzung «Nie wieder leer» (Konzept Version 2)

Spezifikation: Konzept «Nie wieder leer», Kapitel 10 «Umsetzungsauftrag». Je ein PR, gestapelt: PR 2 baut auf PR 1 auf usw. Bitte in dieser Reihenfolge mergen.

| PR | Inhalt | Stand |
|---|---|---|
| 1 | Bestellkern als Zustandsmaschine | fertig: 12 Zustände, Übergangstabelle in Code und Datenbank (Trigger), Ereignisse mit Person/Zeit/Grund, Hash-Protokoll, Verfall nach 48 h/30 Tagen, Zurückziehen durch Patient, Rezept-Strasse drucken → unterschreiben → versenden |
| 2 | Vorrats-Engine | fertig: Einzeldosen und Pausentage, Schweizer Zeit inkl. Zeitumstellung, ehrliche Unsicherheit («etwa»), wöchentliche Mini-Frage mit Plus/Minus |
| 3 | Autopilot | fertig: einmalige Wahl nach der Aktivierung (Standard an, 7–14 Tage, Standard 10), vorbereitete Bestellung mit letztem Check-in, «Passt, senden», «Etwas ändern», Einstellungen unter «Ich», Job alle 10 Min., 72 h Pause nach Zurückziehen/Ablehnung |
| 4 | Erinnerungs-Leiter | fertig: Stufen −10/−7/−5/−2 an Ankern, Europe/Zurich, Ruhezeit 21–7, max. 1 pro Tag, Ende bei Bestellung, «Später» nur mit Ankern, Push ohne Inhalt (Expo; Demo: nur Protokoll), Status-Pushs, App lädt bei Push statt alle 8 s |
| 5 | Cockpit Fokus-Strasse | fertig: Ampel Notfall > Bitte ansehen > Routine mit «Warum steht das oben?», Routine-Stapel mit Einzel-F pro Zeile, Tasten F/K/N/→/Z, ⌘K, Position gemerkt, Zeit pro Entscheidung gespeichert (mit Spur) |
| 6 | Warnstufen als Regeltabelle | fertig: Stopp/Achtung/Info, eine Regel pro Datei mit Version (`api/src/rules/`), Regelwerk-Version im Protokoll, Stopp nur mit verschlüsselter Begründung, Bericht «übergangene Warnungen» pro Monat (Ärztin, Leitung) |
| 7 | Rezept-Strasse | fertig: Sammeldruck als PDF (Formularseiten mit Code-128-Strichcode, Begleitliste pro Apotheke, Druckrand einstellbar), Scan von Strichcode und Formularnummer setzt «versendet», «Droht Lücke» mit Anruf-Skript und Ergebnis |
| 8 | App: Status, Notfall, Mikrotexte | fertig: Statusleiste mit Zeitstempeln und Prognose aus Median-Durchlaufzeiten (inkl. Verzögerungshinweis), Notfall-Knopf unter 4 Tagen, «Tage gut versorgt» ohne Rückfall auf 0, Mikrotexte gemäss Konzept, Ausgang ohne Verbindung, Entwurf 48 h; Rate-Limit nur für die API |
| 9 | Leitungs-Kennzahlen | fertig: Nordstern PDC (30/90 Tage, Ziel > 95 %, Tage ohne Medikament), Durchlaufzeit gesendet→bereit, Anteil Autopilot, Notfälle pro Monat, Zeit pro Routine-Freigabe, Vorrat bei Bestellung; Ziel erreicht/verfehlt als Text |
| 10 | Barrierefreiheit (WCAG 2.2 AA) | fertig: axe-core-Prüfung aller App-Bildschirme und Cockpit-Bereiche inkl. Dialoge, Touch-Ziele ≥ 48 px in der App (≥ 24 px Cockpit), Screenreader-Namen und -Rollen, dekorative Zeichen versteckt, Kontraste nachgeschärft, Cockpit-Schrift in rem (folgt der Browser-Einstellung, 200 % ohne seitliches Scrollen), Sprunglink, «Bewegung reduzieren» geprüft |
| 11 (Zusatz) | Tägliche Einnahme-Erinnerung | fertig: Uhrzeit wählbar (Standard 07:30), optional zweite Dosis (nur wenn der Plan eine hat), Push «Guten Morgen ☀️ Kurz an dich denken» ohne Medikament, «Genommen» zählt den Vorrat mit (auch früher eingenommen, ohne Doppelzählung), «Heute ausgelassen» neutral, nichts notiert = kein Vorwurf, Ruhezeit 21–7, Europe/Zurich, eigener Sender ohne Tageslimit der Leiter |

### Stand der Umsetzung (30.11.2026, früh)

| PR | Stand | Offen |
|---|---|---|
| 1 Bestellkern | 100 % | – |
| 2 Vorrats-Engine | 100 % | – |
| 3 Autopilot | 100 % | – (Monatsbezug bei 3-Monats-Rezepten seit 24.12.2026) |
| 4 Erinnerungs-Leiter | 90 % | echter Push-Versand braucht ein EAS-Projekt und `PUSH_PROVIDER=expo`; Stufe 4 (Vertrauensperson) ist Horizont 2 |
| 5 Fokus-Strasse | 100 % | – |
| 6 Warnstufen | 100 % | – |
| 7 Rezept-Strasse | 90 % | Feldpositionen mit echtem amtlichem Formular abgleichen |
| 8 App-Status, Notfall, Mikrotexte | 100 % | – |
| 9 Leitungs-Kennzahlen | 95 % | PDC wird genauer mit Apotheken-Rückmeldung «abgegeben» (H2) |
| 10 Barrierefreiheit | 85 % | Prüfung mit echten Screenreadern und mit Betroffenen (G14) |
| 11 Einnahme-Erinnerung (Zusatz) | 100 % | – |

**Umsetzungsauftrag inkl. Zusatz: rund 95 %.** Tests (Stand 24.12.2026): 228 API-Tests und 26 Playwright-Tests grün (inkl. WCAG-2.2-AA-Prüfung), Screenshots in `docs/DEMO.md` auf frischer Demo erzeugt.

**Pilot-Reife: geschätzt 70 %** (vorher 60 %). Laut Konzept nur nach Rückfrage und deshalb nicht angefangen: Passkeys, Trennung Identitäts-/Gesundheitsdatenbank, Schlüsselrotation, Apotheken-Rückmeldelink per HIN, KIS über FHIR. Dazu kommen Hosting in der Schweiz, externer Pentest und DSFA.

Reihenfolge zum Mergen: #1 → #2 → … → #11 (gestapelt, jeder PR baut auf dem vorherigen auf).

## Ausbau 24.12.2026

- **3-Monats-Rezept, Monat für Monat**: Beim ersten Abholen fragt die App, wie viel es gab. Sind noch Monate offen, erinnert sie ans Abholen statt neu zu bestellen; der Autopilot wartet so lange. Vorher zählte sie sofort 3 Monate dazu, auch wenn die Apotheke nur einen abgab. Offene Bezüge gelten 92 Tage ab Freigabe (`REFILL_VALID_DAYS`).
- **App**: Hauptknopf ohne Scrollen sichtbar, Einnahme als eine Zeile, «Ich» als Übersicht mit einer Sache pro Seite, eigene Symbole statt Schriftzeichen, Verlauf der letzten 4 Wochen, Reise-Bescheinigung in drei Fragen, Apotheke selbst wechseln, Bestellung zurückziehen, Termin absagen, klare Meldung ohne Verbindung.
- **Cockpit**: Austritt eintragen und zurücknehmen (MPA), Standorte von Konten ändern (Admin), Patientensuche in der Verwaltung, alle Protokoll-Einträge in Worten.
- **Löschen nach Fristen** als nächtlicher Job, standardmässig aus.
- **Web-Demo ohne Server** (`EXPO_PUBLIC_DEMO=1`): alle neuen Funktionen, dazu «7 Tage vorspulen».

## Zusammenfassung Nachtarbeit (29./30.11.2026)

| Etappe | Stand | Bemerkung |
|---|---|---|
| 1. Playwright-Tests + GitHub Actions | 90 % | 9 E2E-Tests im Repo, grün gegen die Docker-Demo, laufen ohne Reset beliebig oft. CI ist seit PR 12 aktiv. |
| 2. Drei Restrisiken beheben, mit Tests | 100 % | Login-Sperre ohne Konto-Ausspähung, Geräte-Geheimnis als HttpOnly-Cookie, Sichtbarkeit nach Standort. Dazu die zwei Folgerisiken: `TRUST_PROXY` nur für die Proxy-IP, mehrere Standorte pro Konto. |
| 3. Weitere Sicherheits- und Rollentests | 100 % | 76 API-Tests (vorher 46): alle 26 Cockpit-Routen × 4 Rollen, Admin ohne Konto-Übernahme, Sitzungs-Lebensdauer, App-Sitzungen, Demo-Schalter, Proxy. 5 echte Lücken gefunden und behoben. |
| 4. ADHS-Feinschliff gemäss Prototyp | 75 % | Umgesetzt: Vorwarnung vor Abmeldung, Antworten ändern, Zeitanker, keine Beschämung bei Neustart, Fehler verhindern. Der Prototyp war von hier aus nicht erreichbar; ein Abgleich Bild für Bild steht noch aus. |
| 5. docs/DEMO.md mit Screenshots | 100 % | 25 Screenshots, per Skript reproduzierbar. |

**Gesamt: rund 93 % des Nachtauftrags.** Offen sind nur die CI-Aktivierung (braucht deine Anmeldung) und der Abgleich mit dem Prototyp.

Gemessen am Ziel «Pilot mit echten Testpersonen» ist das Projekt bei geschätzt **60 %**: Die Demo ist vollständig und getestet. Es fehlen Hosting mit HTTPS, Push-Mitteilungen, Tests der nativen App auf echten Geräten, Key-Rotation, Passkeys, externer Pentest und die DSFA (siehe nächste Schritte).

Hinweise für morgen:

- Lokal fehlt der Playwright-Browser; die Tests liefen mit installiertem Chrome (`npm run test:chrome`). Für Chromium: `npx playwright install chromium`.
- Die Docker-Demo-Datenbank wurde für das neue Demo-Konto (N. Weber) zurückgesetzt. Nur Demo-Daten; eine Sicherung des alten Stands lag im temporären Ordner der Sitzung.
- Commits dieser Nacht: `c943602` (CI unter `ci/`), `dd0e918` (Etappe 3), `f8bbb4d` (Etappe 4), `ae81d02` (Etappe 5) und dieser Abschluss. Die Etappen 1 und 2 waren schon lokal committet und sind mit `c943602` gepusht.

## Stand & nächste Schritte

Stand 29.11.2026:

- [x] API komplett für den Kernablauf: Aktivieren → Bestellen mit Check-in → Freigeben/Kontrolle/Ablehnen → Drucken/Versenden (Formular-Nr.) → Apotheke «bereit» (simuliert) → Abholen. Dazu Termine, Nachrichten, Erinnerungen, Verwaltung, Auswertung, BtM-Übersicht, Protokoll. `npm test -w api` grün.
- [x] Cockpit: alle Bereiche gebaut und gegen die API geprüft (Login mit 2FA, Fokus-Modus mit Tasten F/K/→).
- [x] Docker: `docker compose up --build` startet Postgres + API mit Cockpit und App-Web (Multi-Stage, read-only Container, ohne Root).
- [x] ADHS-Feinschliff: 5 Sek. «Rückgängig» nach Freigabe/Kontrolle (Taste Z), Esc schliesst Dialoge, Toasts bleiben je nach Textlänge stehen, «Frage X von 4», Doppeltipp-Schutz, «Bewegung reduzieren» respektiert, Touch-Ziele ≥ 44 px.
- [x] Sicherheit: 35 API-Tests grün. Behoben: PIN- und Aktivierungs-Sperre griffen nie (Zähler wurden zurückgerollt), 2FA-Replay, Demo-Modus standardmässig an, Admin sah Medikamente, 500er bei ungültigen IDs, Login ohne CSRF-Header.
- [x] Restrisiken behoben: Login-Sperre verrät keine Konten mehr und sperrt die Praxis nicht aus, Geräte-Geheimnis der Web-Vorschau nur als HttpOnly-Cookie, Sichtbarkeit nach Standort. 46 API-Tests, 6 E2E-Tests, CI.
- [x] Sicherheits- und Rollentests (Etappe 3): 74 API-Tests, 8 E2E-Tests. Behoben: Admin konnte über einen neuen Aktivierungscode ein Patientenkonto übernehmen und sah im Protokoll Medikamenten-Details; fremde Ärztin bekam 403 statt 404 (verriet Bestellungen an anderen Standorten); `TRUST_PROXY` vertraute jedem Header; 2FA-Reset für unbekannte Konten meldete Erfolg. Neu: mehrere Standorte pro Konto (fail-safe), Hinweis an Patienten bei neuem Code.
- [x] ADHS-Feinschliff 2 (Etappe 4): Vorwarnung eine Minute vor der automatischen Abmeldung mit grossem «Weiterarbeiten» und Erklärung danach; Antworten in der Zusammenfassung antippen und ändern, ohne neu zu beginnen; Zeitanker im Status («Gesendet Sa 05.12. um 21:31»); keine «0 Tage ohne Lücke» (die Reihe erscheint ab Tag 1); «Nichts Neues» statt «0 insgesamt»; «Versendet» erst mit Formular-Nummer (Fehler verhindern statt melden). Behoben: Die Zähler-Abfrage alle 10 s hielt die Cockpit-Sitzung ewig offen; automatische Abfragen (`x-background: 1`) verlängern Sitzungen jetzt nicht mehr (Cockpit und App).
- [x] Demo-Anleitung (Etappe 5): [docs/DEMO.md](docs/DEMO.md) mit 25 Screenshots; `npm run docs:screenshots` in `e2e/` klickt den Rundgang durch und erzeugt die Bilder neu. Dabei gefunden und behoben: Kontrollen, Auswertung und Protokoll hielten die Sitzung per Abfrage ebenfalls offen; jetzt markiert `useLoad` jede automatische Abfrage selbst.
- [x] Patienten-App: Aktivierung, PIN/Face ID, Heute-Karte mit Tablettenreihe, «Du bist dran / Praxis ist dran», 4-Fragen-Bestellung, Status-Leiste, Termine, Nachrichten, Vorrat korrigieren, Geräte abmelden. Webvorschau unter `/app/` getestet.

Nächste Schritte:

1. **Hosting für Testpersonen**: Schweizer Anbieter (z. B. Infomaniak, Exoscale), HTTPS, `SECURE_COOKIES=true`, `TRUST_PROXY=<Proxy-IP>`, eigener `DATA_KEY`.
2. **Push-Versand einschalten**: EAS-Projekt anlegen (`extra.eas.projectId`), `PUSH_PROVIDER=expo` und `EXPO_ACCESS_TOKEN` setzen. Achtung: Expo und APNs/FCM laufen nicht in der Schweiz; der Inhalt ist deshalb immer neutral. Vor dem Pilot klären, ob das genügt.
3. Sicherheit vor Pilot: Key-Rotation, Trennung Identitäts-/Gesundheitsdatenbank, Passkeys, externer Pentest, DSFA.
4. ~~Zeitzone~~: erledigt in PR 2 und 4 (Europe/Zurich).
