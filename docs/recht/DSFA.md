# Datenschutz-Folgenabschätzung (Entwurf, revDSG Art. 22)

> Entwurf von der Entwicklung als Grundlage. Verantwortlich für die DSFA ist die Praxis bzw. die Betreiberfirma. Vor dem Pilot mit der Datenschutzberatung fertigstellen, Restrisiko bewerten und unterschreiben.

## 1. Beschreibung der Bearbeitung

| | |
|---|---|
| Verantwortliche | Betreiberin der Praxis (Name eintragen) |
| Auftragsbearbeiter | Hoster in der Schweiz (Infomaniak oder Exoscale, AVV), Entwicklung/Betrieb (falls extern, AVV) |
| Zweck | Organisation der Nachbestellung von Folgerezepten, Status, Termine, Nachrichten, Erinnerungen (siehe [Zweckbestimmung](ZWECKBESTIMMUNG.md)) |
| Betroffene | Patientinnen und Patienten der Praxis mit ADHS-Dauertherapie; Praxispersonal |
| Rechtsgrundlage | Behandlungsvertrag; Einwilligung für App-Nutzung, Push und Einnahme-Erinnerung (freiwillig, jederzeit widerrufbar; Bestellung per Telefon bleibt möglich) |

## 2. Daten

| Kategorie | Beispiele | Besonders schützenswert (Art. 5 lit. c) | Schutz |
|---|---|---|---|
| Identität | Name, Jahrgang, Patientennummer | Name + Praxis = Hinweis auf Diagnose | Name und Jahrgang verschlüsselt |
| Gesundheit | Medikament, Dosierschema, Check-in (Wirkung, Nebenwirkungen, Schlaf), Nachrichten, Ablehnungsgründe | **ja** | verschlüsselt, an Person gebunden (ausser Dosierschema, Mengen) |
| Nutzung | Einnahme notiert ja/nein, Zeitpunkte, Erinnerungen | ja (Therapietreue) | nur in der Datenbank, nicht im Push |
| Geräte | Gerätename, Push-Token, Geräte-Geheimnis (nur Hash) | nein | Hash, Token ohne Personenbezug beim Push-Dienst |
| Personal | Name, E-Mail, Rolle, Passwort-Hash, 2FA-Geheimnis | nein | Argon2id, 2FA verschlüsselt |
| Protokoll | wer hat wann was getan | teilweise | nur anhängbar, Hash-Kette, keine Inhalte |

## 3. Empfänger und Bekanntgabe ins Ausland

| Empfänger | Was | Land | Grundlage / Massnahme |
|---|---|---|---|
| Praxis (Ärztin, MPA, Leitung, Admin) | nach Rolle | CH | Rollen- und Standortmodell, Admin ohne Gesundheitsdaten, Leitung nur pseudonymisiert |
| Apotheke | Papierrezept per Post/Bote; Begleitliste | CH | wie bisher |
| Hoster | verschlüsselte Datenbank, Backups | CH | AVV, Schlüssel nicht beim Hoster im Klartext (Secret als Datei, Backups mit age) |
| Expo, Apple (APNs), Google (FCM) | Push-Token und Zeitpunkt, **Text immer neutral** («Kurz an dich denken»), kein Medikament, kein Name | USA | **Entscheid: Standard aus.** Nur mit `PUSH_PROVIDER=expo` und Einwilligung der Person. Prüfen: Art. 16 Abs. 2 (Standardvertragsklauseln) bzw. Swiss-U.S. Data Privacy Framework. Alternative: Push ganz aus, App lädt beim Öffnen |

## 4. Risiken und Massnahmen

| # | Risiko | Wahrscheinlichkeit / Schwere vorher | Massnahmen (umgesetzt) | Rest |
|---|---|---|---|---|
| R1 | Datenbank wird kopiert (Einbruch, Fehlkonfiguration, Backup verloren) | mittel / hoch | Feld-Verschlüsselung mit Kontextbindung, Schlüssel getrennt, Backups mit age (Server kann sie nicht lesen), DB ohne offenen Port | gering |
| R2 | Konto des Personals übernommen | mittel / hoch | Argon2id, 2FA Pflicht ohne Wiederverwendung, Sperre nach 5 Versuchen, 15 Min. Inaktivität, Sitzung max. 12 h | gering bis mittel (Passkeys geplant) |
| R3 | Konto einer Patientin übernommen | mittel / hoch | Einmal-Code + Jahrgang, Gerätebindung, 6-stellige PIN mit Sperre, Hinweis bei neuem Code, «alle Geräte abmelden» | gering |
| R4 | Personal sieht mehr als nötig | mittel / mittel | Rollen, Standorte, fremde Bestellungen 404, Admin ohne Gesundheitsdaten, Protokoll auch für Lesezugriffe | gering |
| R5 | Push verrät Diagnose (Sperrbildschirm, Anbieter) | hoch / mittel | neutraler Text ohne Medikament, Standard ohne externen Versand | gering |
| R6 | Manipulation von Protokoll oder Entscheiden | gering / hoch | Hash-Kette, DB-Trigger gegen Ändern/Löschen, Zustandsmaschine in Code und Datenbank | gering |
| R7 | Ausfall, Daten verloren | mittel / hoch (Versorgungslücke) | tägliches Backup ausser Haus, monatlicher Wiederherstellungstest, Überwachung mit Alarm, Telefon als Rückfallebene | gering |
| R8 | Fehler in der Vorrats-Rechnung führt zu Lücke | gering / hoch | Tests inkl. Zeitumstellung und Pausentage, Anzeige «etwa» bei Unsicherheit, wöchentliche Mini-Frage, Ärztin entscheidet | gering |
| R9 | Missbrauch von Betäubungsmitteln (zu frühe Bestellungen) | mittel / hoch | Warnstufen, eine offene Bestellung, Papierrezept bleibt | gering |

## 5. Rechte der Betroffenen

- Auskunft (Art. 25): ✅ Cockpit, Nachrichten, «Auskunft exportieren»: alle Daten der Person entschlüsselt als Datei, ohne Sicherheitsmerkmale; jeder Export wird protokolliert (Dezember 2026).
- Berichtigung: über die Praxis.
- Löschung: nach Ende der Behandlung; Aufbewahrungsfrist der Krankengeschichte (kantonal, meist 10–20 Jahre) beachten. Die App-Daten sind kein Ersatz der Krankengeschichte; Fristen und Ablauf: [Löschkonzept](LOESCHKONZEPT.md) (Entwurf: Geräte sofort, Daten 2 Jahre nach Austritt, Protokoll 10 Jahre).
- Widerruf der Einwilligung: App deinstallieren / Geräte abmelden; Bestellung per Telefon bleibt möglich.

## 6. Ergebnis

Mit den Massnahmen oben schätzt die Entwicklung das Restrisiko als **gering bis mittel** ein. Bei hohem Restrisiko wäre der EDÖB vorab zu konsultieren (Art. 23). Stand Dezember 2026:

| Punkt | Stand |
|---|---|
| Eigener Sicherheitstest | ✅ [Selbsttest](../sicherheit/SELBSTTEST.md), keine Lücke gefunden |
| Auskunft pro Person | ✅ gebaut und getestet |
| Löschkonzept | 📝 [Entwurf](LOESCHKONZEPT.md), Fristen durch die Praxis festlegen; Lösch-Job ist gebaut und bis dahin ausgeschaltet |
| Datenschutzerklärung App | 📝 [Entwurf](DATENSCHUTZERKLAERUNG-APP.md) |
| Push | ✅ Entscheid: Standard aus, nur mit Einwilligung |
| Rechtliche Punkte gesammelt | 📝 [Rechts-Checkliste](RECHTS-CHECKLISTE.md) |
| Externer Pentest | ⏳ [Auftrag](PENTEST-AUFTRAG.md) bereit, Offerten einholen |
| AVV mit Hoster | ⏳ |
| Prüfung und Unterschrift durch die Praxis | ⏳ |
