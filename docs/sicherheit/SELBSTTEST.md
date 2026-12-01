# Sicherheits-Selbsttest (Dezember 2026)

> Eigener Angriffstest der Entwicklung, **kein Ersatz für den externen Pentest** ([Auftrag](../recht/PENTEST-AUFTRAG.md)).
> Ziel: offensichtliche Lücken vor dem externen Test schliessen, damit dieser sich auf das Schwierige konzentrieren kann.
> Alle Angriffe sind als automatische Tests im Code und laufen bei jeder Änderung mit: `npm test`.

## Kurzfassung

| | |
|---|---|
| Geprüft | API (Cockpit und Patienten-App), Rollen, Sitzungen, Verschlüsselung, Protokoll |
| Methode | Angriffe nach OWASP API Security Top 10 (2023) und ASVS 4.0 Stufe 2, als wiederholbare Tests |
| Neue Angriffstests | 17 in `api/test/angriff.test.ts`, dazu die bestehenden in `security.test.ts` und `roles.test.ts` |
| Ergebnis | **Keine Lücke gefunden.** Alle Angriffe werden abgewehrt, die Protokoll-Kette bleibt intakt |
| Abhängigkeiten | `npm audit`: 0 bekannte Schwachstellen (Produktion und Entwicklung) |
| Offen | externer Pentest, Test der Produktivumgebung (TLS, Server, Backups), App auf echten Geräten |

## Was angegriffen wurde

| # | Angriff | OWASP API / ASVS | Erwartung | Ergebnis |
|---|---|---|---|---|
| 1 | Sitzungs-Fixierung: altes Cookie nach der 2FA weiterverwenden | API2 / V3.2.1 | neues Cookie nach Anmeldung, altes 401 | ✅ |
| 2 | Gefälschte und manipulierte Cockpit-Cookies (Bit gekippt, leer, SQL, 4 KB, doppelt) | API2 / V3.2 | 401 | ✅ |
| 3 | Gefälschte und manipulierte Patienten-Tokens | API2 / V3.5 | 401 | ✅ |
| 4 | Injection-Fuzzing: SQL, NoSQL-Objekte, Template, Pfade, Nullbytes, Riesen-Strings, Emojis, Unicode-Steuerzeichen an Login, Vorrat, Bestellung, Aktivierung, Cockpit-Suche und Nachrichten | API8 / V5.3 | nie 5xx, keine Daten von anderen, keine neuen Patienten | ✅ |
| 5 | Prototype Pollution über JSON (`__proto__`, `constructor`) | API8 / V5.1 | wird nicht übernommen | ✅ |
| 6 | Falscher Content-Type, kaputtes JSON | API8 / V13.1 | 4xx | ✅ |
| 7 | Mass Assignment: Patient schickt `status`, `patientId`, Freigabe mit | API3 / V5.1.4 | Felder werden ignoriert | ✅ |
| 8 | Fremde Bestellung freigeben oder drucken (IDOR) | API1 / V4.2.1 | 404, verrät nicht, dass es sie gibt | ✅ |
| 9 | Wettlauf: drei gleichzeitige Freigaben derselben Bestellung | API6 / V11.1 | genau eine gilt | ✅ |
| 10 | Gespeichertes XSS über Nachrichten | API8 / V5.3.3 | kommt als JSON-Text zurück, `nosniff`, CSP ohne Inline-Skripte | ✅ |
| 11 | Unerwartete HTTP-Verben (PUT, DELETE, PATCH, TRACE …) | API8 / V13.2 | nie 2xx | ✅ |
| 12 | Pfad-Traversal und versteckte Dateien (`../`, `.env`, `.git`) | API8 / V12.5 | nichts wird ausgeliefert | ✅ |
| 13 | Server-Version, offene CORS-Freigaben | API8 / V14.3 | kein `x-powered-by`, kein `access-control-allow-origin: *` | ✅ |
| 14 | Grenzwerte: negative, gebrochene, riesige Mengen | API4 / V5.1.3 | 400 | ✅ |
| 15 | Auskunfts-Export: alle Daten entschlüsselt, aber keine Geheimnisse (Hashes, Schlüsseltexte) | API3 / V8.3 | nur Personendaten, Export protokolliert | ✅ |
| 16 | Auskunfts-Export für fremde Person, durch Admin oder mit Patienten-Token | API1, API5 / V4.1 | 404, 403, 401 | ✅ |
| 17 | Protokoll nach allen Angriffen | V7.3 | Hash-Kette lückenlos | ✅ |

## Was schon vorher getestet war

Aus `security.test.ts` und `roles.test.ts` (laufen ebenfalls bei jeder Änderung):

- Vollständige Rollenmatrix: **jede** Cockpit-Route ist für jede Rolle geprüft. Eine neue Route ohne Eintrag lässt den Test scheitern.
- Standorte: Personal sieht nur seine Standorte, fremde Personen sind 404.
- Admin sieht keine Gesundheitsdaten, Praxisleitung nur pseudonymisiert.
- Anmeldung: Argon2id, 2FA-Pflicht, 2FA-Code nicht zweimal verwendbar, Sperre nach 5 Fehlversuchen, gleiche Antwortzeit bei unbekannter E-Mail.
- Sitzungen: 15 Minuten Inaktivität, höchstens 12 Stunden, Hintergrund-Abfragen verlängern nicht.
- Patienten-App: Einmal-Code plus Jahrgang, Gerätebindung, PIN mit Sperre, «alle Geräte abmelden».
- CSRF: jede ändernde Cockpit-Anfrage braucht einen eigenen Header.
- Verschlüsselung: jede `*_enc`-Spalte ist erfasst, Werte sind an Feld und Person gebunden (vertauschen schlägt fehl), Schlüsselwechsel getestet.
- Protokoll: Ändern oder Löschen wird von der Datenbank selbst blockiert.

## Was dieser Test nicht abdeckt

Das muss der externe Pentest oder der Betrieb leisten:

1. **Produktivumgebung**: TLS-Konfiguration, Server-Härtung, offene Ports, Reverse Proxy, Backups und deren Verschlüsselung.
2. **Native App auf echten Geräten**: Speicherung auf dem Gerät, Bildschirm-Schutz, Verhalten bei gestohlenem Telefon.
3. **Logik-Angriffe mit Fachwissen**: z. B. Missbrauch der Vorrats-Rechnung für zu frühe Bestellungen über mehrere Wochen.
4. **Social Engineering** gegen das Praxisteam (Aktivierungscodes, Telefon).
5. **Last und Verfügbarkeit**: Rate-Limits sind getestet, ein echter Lasttest nicht.

## Wiederholen

```
cd api && npm test            # alle Tests, inkl. Angriffe
npm audit --omit=dev          # bekannte Schwachstellen in Abhängigkeiten
```
