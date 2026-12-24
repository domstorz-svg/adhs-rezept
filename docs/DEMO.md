# Demo: Klick-Anleitung

Ein Rundgang durch den ganzen Ablauf in etwa 10 Minuten: Eine Patientin bestellt in der App nach, die Ärztin gibt im Cockpit frei, die MPA versendet das Rezept, die Patientin holt ab. Danach kommen Praxisleitung und Admin dran.

> Nur erfundene Beispieldaten. Keine echten Namen oder Gesundheitsdaten eingeben.

## Vorbereitung

```bash
npm run demo:reset          # frische Demo-Daten (löscht nur die Demo-Datenbank)
# oder beim ersten Mal: docker compose up --build
```

- **Praxis-Cockpit**: <http://localhost:8080>
- **Patienten-App** (Web-Vorschau): <http://localhost:8080/app/>. Am besten in einem schmalen Fenster oder in der Handy-Ansicht der Entwicklertools (z. B. Pixel 7).
- Passwort für alle Praxis-Konten: `Demo-Praxis-2026`. Ein Klick auf ein Demo-Konto füllt E-Mail und Passwort aus.
- Zwei-Faktor: Im Demo-Modus zeigt «Demo: Code ohne App anzeigen» den Code an. Jeder Code gilt nur einmal. Meldet sich dieselbe Person innert 30 Sekunden nochmals an, erscheint «Bitte 30 Sekunden warten».

Tipp: Cockpit und App in zwei Fenstern nebeneinander öffnen. Die App aktualisiert sich alle paar Sekunden von selbst.

---

## 1. Patientin: App aktivieren

Für den Rundgang gibt es den Code `DEMO-LUCA` mit Jahrgang `1991` (Luca M.) oder `DEMO-ELENA` mit `2001`. Einen eigenen Code erzeugt die MPA im Cockpit unter **Verwaltung → Patient anlegen** (z. B. als `rossi@demo.example`).

| | |
|---|---|
| <img src="screenshots/app-01-start.png" width="240" alt="Startseite der App"> | 1. <http://localhost:8080/app/> öffnen, **Los geht's** antippen. |
| <img src="screenshots/app-02-code.png" width="240" alt="Code eingeben"> | 2. Den **Aktivierungscode** aus der Praxis eingeben, **Weiter**. Danach den **Jahrgang** (zweites Merkmal). |
| <img src="screenshots/app-03-pin.png" width="240" alt="PIN wählen"> | 3. Eine **6-stellige PIN** wählen und wiederholen. Zu einfache PINs (123456, 111111 …) lehnt die App ab. |

| <img src="screenshots/app-03b-autopilot.png" width="240" alt="Autopilot wählen"> | 4. Einmalig: **Autopilot**. Wenn noch 10 Tage übrig sind (wählbar 7–14), liegt die Bestellung fertig bereit. **Ja, so machen** oder **Lieber selbst bestellen**; später unter **Ich** änderbar. |

Der Code gilt nur einmal und 14 Tage. Nach 5 falschen Jahrgängen ist er ungültig.

## 2. Patientin: Nachbestellen mit einem Tipp (Autopilot)

| | |
|---|---|
| <img src="screenshots/app-04d-autopilot-bereit.png" width="240" alt="Neues Rezept vorbereitet"> | Mit `DEMO-LUCA` / `1991`: Bei 9 Tagen Vorrat liegt die Bestellung bereit, gleiches Medikament, Stammapotheke, 1 Monat, Antworten wie beim letzten Mal. **Passt, senden** genügt. **Etwas ändern** öffnet die Zusammenfassung, jede Antwort ist antippbar. Die Ärztin sieht die Bestellung erst nach dem Senden und entscheidet wie immer einzeln. |

Ohne früheren Check-in (neue Patientin) fragt die App einmal die vier Fragen:

### Notfall: «Ich habe fast nichts mehr»

Unter 4 Tagen Vorrat erscheint ein ruhiger Knopf, ohne Rot, ohne Fragen. Die Bestellung steht im Cockpit ganz oben (Notfall) und bei der MPA unter «Droht Lücke» zum Rückruf am gleichen Tag.

| | |
|---|---|
| <img src="screenshots/app-04e-notfall.png" width="240" alt="Notfall-Knopf"> | «Kein Problem. Wir machen es jetzt schnell.» und darunter der Knopf. |
| <img src="screenshots/app-04f-notfall-gesendet.png" width="240" alt="Notfall gesendet"> | Statusleiste mit echten Zeitstempeln und Prognose aus den Durchlaufzeiten der Praxis («Bereit meist bis Mi Vormittag»). Dauert etwas länger als üblich, sagt es die App zuerst. |

«Tage gut versorgt» fällt nie auf 0: Nach einer Lücke steht «Neuer Abschnitt seit … · insgesamt … Tage gut versorgt». Fehlt die Verbindung beim Senden, bleiben die Antworten gespeichert und gehen automatisch raus. Eine halb ausgefüllte Bestellung bleibt 48 Stunden («Weitermachen, wo du warst»).

## 2b. Patientin: Nachbestellen in 4 Fragen

| | |
|---|---|
| <img src="screenshots/app-04-heute.png" width="240" alt="Heute-Karte mit Tablettenreihe"> | **Heute**: Die Tablettenreihe zeigt den Vorrat als Bild. Bei wenig Vorrat steht oben **«Du bist dran»**. **Nachbestellen** antippen. **Später** bietet nur konkrete Zeitpunkte: heute 18:00, morgen nach dem Aufstehen, wenn ich zu Hause bin. |
| <img src="screenshots/app-05-frage1.png" width="240" alt="Frage 1 von 4"> | Eine Frage pro Bildschirm, **«Frage 1 von 4»** oben rechts. Ein Tipp auf eine Antwort genügt, es geht von selbst weiter. Ein versehentlicher Doppeltipp überspringt keine Frage. |
| <img src="screenshots/app-06-zusammenfassung.png" width="240" alt="Zusammenfassung"> | **Alles richtig?** Eine Antwort antippen, um sie zu ändern. Danach geht es direkt hierher zurück. **Senden**. |
| <img src="screenshots/app-07-gesendet.png" width="240" alt="Gesendet"> | **«Gesendet. Fertig.»** Mehr muss die Patientin nicht tun. |
| <img src="screenshots/app-08-status-aerztin.png" width="240" alt="Status Ärztin"> | Die Karte zeigt jetzt **«Praxis ist dran»**, die Status-Leiste (Gesendet → Ärztin → Unterwegs → Bereit) und wann gesendet wurde. |

### Vorrat: «Stimmt es noch?»

Die Vorrats-Engine rechnet jede Einzeldosis (z. B. 1-1-0 = morgens und mittags) und Pausentage (z. B. «am Wochenende ohne», beim Anlegen durch die MPA) in Schweizer Zeit. Wurde länger als 7 Tage nicht gezählt, steht «etwa» vor dem Datum und die App fragt einmal pro Woche nach. Mit `DEMO-ELENA` / `2001` ist das sofort sichtbar.

| | |
|---|---|
| <img src="screenshots/app-04b-stimmt-es-noch.png" width="240" alt="Stimmt es noch?"> | **Ja** bestätigt den berechneten Bestand. **Korrigieren** öffnet Plus/Minus, ohne Tastatur. |
| <img src="screenshots/app-04c-korrigieren.png" width="240" alt="Korrigieren mit Plus und Minus"> | Grosse Knöpfe, **Speichern**. Das Enddatum rechnet sich sofort neu. |

## 3. Ärztin: Freigeben im Fokus-Modus

Im Cockpit als **Dr. med. A. Keller** (`keller@demo.example`) anmelden.

<img src="screenshots/cockpit-01-login.png" width="640" alt="Anmeldung mit Demo-Konten">

1. Demo-Konto **Dr. med. A. Keller** anklicken, **Weiter**, dann **«Demo: Code ohne App anzeigen»** und **Anmelden**.
2. **Freigaben** öffnet sich als **Fokus-Strasse**: links die Warteschlange nach Ampel (**Notfall** ≤ 3 Tage oder Notfall-Knopf, **Bitte ansehen** (Angabe der Person), **Routine**), in der Mitte genau eine Entscheidung, rechts nur Kontext, der die Entscheidung ändert. **Warum steht das oben?** nennt die Gründe, deterministisch und nachvollziehbar.

   <img src="screenshots/cockpit-03-fokus.png" width="640" alt="Fokus-Strasse">

3. **Routine-Stapel**: Fälle ohne jede Abweichung (gleiches Medikament und Dosis, Check-in unauffällig, Kontrolle nicht fällig, Intervall normal) als Tabelle. Jede Zeile wird einzeln mit **F** freigegeben, ↑/↓ wählt die Zeile. Es gibt bewusst keinen Knopf «alle freigeben». In der Demo: Tim W. und Lea H.

   <img src="screenshots/cockpit-02-routine-stapel.png" width="640" alt="Routine-Stapel">

4. Tasten: **F** freigeben, **K** Kontrolle verlangen, **N** Nachricht an den Patienten, **→** später, **Z** rückgängig (5 Sekunden, erst dann wird gesendet), **⌘K** bzw. **Strg+K** sucht Patient, Bestellnummer oder Bereich. Die Strasse merkt sich die Position. Die Zeit vom Anzeigen bis zur Entscheidung wird gemessen (Ziel: Routine unter 15 Sekunden).

   <img src="screenshots/cockpit-03b-suchen.png" width="640" alt="Suchen mit Befehlstaste K">

   <img src="screenshots/cockpit-04-rueckgaengig.png" width="640" alt="Rückgängig-Leiste">

5. **Warnstufen**: nur drei. **Stopp** (z. B. Kontrolle über 12 Monate, in der Demo bei Jonas B.) lässt sich nicht mit F wegdrücken: F öffnet einen Dialog, Freigeben geht nur mit Begründung. Näher liegt «Kontrolle verlangen» (K). **Achtung** (frühe Bestellung, 3 Monate, Kontrolle fällig) blockiert nicht. **Info** steht nur klein im Verlauf. Jede Warnung sagt, was zu tun ist.

   <img src="screenshots/cockpit-04b-stopp.png" width="640" alt="Stopp-Warnung">

   <img src="screenshots/cockpit-04c-stopp-begruendung.png" width="640" alt="Begründung beim Übergehen">

6. 3-Monats-Bestellungen fragen nach, ob die Begründung in der Krankengeschichte steht. **Ablehnen** schickt der Patientin eine Nachricht.
7. **Kontrollen** zeigt, wer länger als 6 Monate nicht da war. Ein Klick schickt Terminvorschläge in die App.

   <img src="screenshots/cockpit-05-kontrollen.png" width="640" alt="Kontrollen">

Nur die verschreibende Ärztin kann freigeben. Als Dr. M. Huber (`huber@demo.example`, Standort B) erscheinen unter Freigaben und Kontrollen nur die eigenen Patienten. Patienten anderer Ärztinnen an anderen Standorten sind gar nicht sichtbar, auch nicht über eine direkte Adresse (404).

## 4. MPA: Rezept drucken und versenden

Abmelden, dann als MPA anmelden: **S. Brunner** (Standort A), **T. Rossi** (B), **L. Graf** (C) oder **N. Weber** (Springerin, B und C). Mia S. aus den Bildern ist an Standort B; Luca M. an Standort A.

1. **Versand** ist die **Rezept-Strasse**: oben zwei Schritte, darunter alle Rezepte zwischen Freigabe und Apotheke.

   <img src="screenshots/cockpit-06-versand.png" width="640" alt="Rezept-Strasse">

2. **Sammeldruck**: Alle freigegebenen Rezepte (vorgewählt, einzeln abwählbar) kommen als ein PDF: je eine Seite fürs amtliche Formular mit Strichcode der Bestellnummer, dazu eine Begleitliste pro Apotheke. Den **Druckrand** (links/rechts, oben/unten in 0,5-mm-Schritten) merkt sich der Arbeitsplatz. Einzeln drucken geht weiterhin mit **Drucken** in der Zeile.

   <img src="screenshots/cockpit-07-druckvorlage.png" width="640" alt="Druckvorlage">

3. Die Ärztin unterschreibt den Stapel. **Scannen**: den Strichcode auf dem Formular scannen (oder `B-2043` eintippen), dann die Formularnummer. Damit ist «versendet» belegt, die Nummer steht im Protokoll. Ohne Scanner geht es Zeile für Zeile: **Unterschrieben**, Formular-Nummer, **Versendet** (erst mit Nummer aktiv).
4. In der App steht jetzt «Unterwegs».
5. **Apotheke meldet: eingetroffen** simuliert die Rückmeldung der Apotheke. Im echten Betrieb macht das die Apotheke selbst.
6. **Droht Lücke** (eigener Bereich mit Zähler): Wer höchstens 2 Tage Vorrat und keine laufende Bestellung hat, steht hier, mit Anruf-Skript. Ergebnis mit einem Klick: erreicht, nicht erreicht, Nachricht hinterlassen. In der Demo: Ben K. (Standort A, als `brunner@demo.example`).

   <img src="screenshots/cockpit-06b-droht-luecke.png" width="640" alt="Droht Lücke">

Hinter jedem Schritt steht die Zustandsmaschine des Bestellkerns (`api/src/orderState.ts`): vorbereitet → gesendet → (Kontrolle) → freigegeben → gedruckt → unterschrieben → versendet → eingetroffen → abgegeben, dazu abgelehnt, zurückgezogen und verfallen. Ein Schritt in falscher Reihenfolge ist nicht möglich, auch nicht direkt in der Datenbank. Jeder Übergang steht mit Person, Zeit und Grund im Protokoll.
7. Unter **Verwaltung** legt die MPA Patientinnen an und gibt Aktivierungscodes aus. Ist schon ein Gerät angemeldet, bekommt die Person dazu eine Nachricht in der App.

   <img src="screenshots/cockpit-08-verwaltung.png" width="640" alt="Verwaltung der MPA">

## 5. Patientin: Abholen

| | |
|---|---|
| <img src="screenshots/app-09-bereit.png" width="240" alt="Liegt bereit"> | In der App: **«Liegt bereit in der Apotheke …»**, wieder **«Du bist dran»**. Nach dem Abholen **Abgeholt** antippen. Bei 3 Monaten fragt die App, ob es 1 Monat oder alles gab, und erinnert später an den Rest. |
| <img src="screenshots/app-10-abgeholt.png" width="240" alt="Vorrat aufgefüllt"> | Der Vorrat ist aufgefüllt, die nächste Erinnerung kommt von selbst. |
| <img src="screenshots/app-11-termine.png" width="240" alt="Termine"> | **Termine**: freie Video-Kontrollen, ein Tipp bucht. Wartet eine Bestellung auf eine Kontrolle, geht sie mit dem Termin zurück zur Ärztin. |
| <img src="screenshots/app-12-nachrichten.png" width="240" alt="Nachrichten"> | **Nachrichten**: sicher zwischen Patientin und Praxis, verschlüsselt gespeichert, keine Mail. |
| <img src="screenshots/app-13-ich.png" width="240" alt="Ich"> | **Ich**: alles auf einen Blick mit den aktuellen Werten. Jede Zeile öffnet eine kurze Seite: Verlauf, Einnahme, Vorrat nachzählen, Autopilot, Apotheke, Reisen, Erinnerungen, Geräte. |
| <img src="screenshots/app-15-verlauf.png" width="240" alt="Verlauf"> | **Dein Verlauf**: vier Wochen Einnahme und die letzten Bestellungen mit den Antworten. Leere Tage bleiben leer, ohne Vorwurf. |
| <img src="screenshots/app-16-reise.png" width="240" alt="Reise"> | **Reisen**: drei Fragen, dann geht die Anfrage für die Bescheinigung an die Praxis. |

**Tägliche Einnahme** (unter **Ich** einschalten, Standard 07:30, bei Plänen wie 1-1-0 optional eine zweite Uhrzeit): Der Push sagt nur «Guten Morgen ☀️ Kurz an dich denken». Auf **Heute** genügt ein Tipp **Genommen**, der Vorrat zählt mit. **Ausgelassen** lässt die Tablette im Vorrat. Wer nichts tippt, bekommt keinen Vorwurf: Am nächsten Tag ist der Punkt einfach wieder offen.

| | |
|---|---|
| <img src="screenshots/app-14-einnahme.png" width="240" alt="Einnahme notieren"> | Oben auf **Heute** in einer Zeile: Uhrzeit, **Genommen**, **Ausgelassen**. Danach «Heute notiert». |

**Erinnerungs-Leiter** (läuft im Hintergrund, alle 5 Minuten): 10 Tage vor leer ein Push am Morgen-Anker, 7 Tage eine Zahl auf dem App-Symbol, 5 Tage ein Push am Abend-Anker, 2 Tage sieht die MPA die Person im Cockpit. Höchstens eine Erinnerung pro Tag, nie zwischen 21 und 7 Uhr, Schluss sobald bestellt ist. Der Push sagt nur «Es gibt etwas Neues in der App.». In der Demo werden Pushs nicht verschickt, sondern nur protokolliert (`PUSH_PROVIDER=expo` schaltet den Versand ein).

## 6. Praxisleitung und Admin

Als **R. Meier** (`leitung@demo.example`) anmelden:

- **Auswertung**: nur Kennzahlen, keine Namen. Oben der **Nordstern**: Anteil Patiententage mit Medikament (PDC, Ziel über 95 %). Daneben Durchlaufzeit, Anteil Autopilot, Zeit pro Routine-Freigabe (Ziel unter 15 s), Vorrat bei Bestellung (Ziel 7–12 Tage) und Notfälle pro Monat. Ob ein Ziel erreicht ist, steht als Text, nicht nur als Farbe.

  <img src="screenshots/cockpit-09-auswertung.png" width="640" alt="Auswertung">

- **BtM-Übersicht**: welches Formular an welche Apotheke ging, für die Leitung pseudonymisiert (P-1001 statt Namen).

  <img src="screenshots/cockpit-10-btm.png" width="640" alt="BtM-Übersicht">

- **Warnbericht** (auch für Ärztinnen): pro Monat, welche Warnung wie oft angezeigt und trotzdem übergangen wurde. Häufig übergangene Regeln sind markiert und werden überprüft. Die Regeln liegen als Tabelle mit Versionsnummer in `api/src/rules/`, eine Datei pro Regel.

  <img src="screenshots/cockpit-10b-warnbericht.png" width="640" alt="Warnbericht">

- **Protokoll**: jede Aktion, auch Lesezugriffe (Schalter oben). Die Hash-Kette wird beim Öffnen geprüft.

  <img src="screenshots/cockpit-11-protokoll.png" width="640" alt="Protokoll">

Als **IT-Admin** (`admin@demo.example`) anmelden: Praxis-Konten verwalten (2FA zurücksetzen, gesperrte Konten sehen) und App-Geräte abmelden. Der Admin sieht keine Medikamente, kann keine Aktivierungscodes erzeugen und sieht im Protokoll keine fachlichen Details.

<img src="screenshots/cockpit-12-admin.png" width="640" alt="Verwaltung des Admins">

## 7. Sicherheit zum Vorzeigen

- **Inaktivität**: Nach 14 Minuten ohne Klick oder Taste erscheint im Cockpit «Noch 60 Sekunden …» mit **Weiterarbeiten**. Danach wird abgemeldet, mit Erklärung auf der Anmeldeseite.
- **Falsche PIN**: In der App unter **Ich → App sperren**, dann eine falsche PIN eingeben. Die App zählt die Versuche herunter. Nach 5 Fehlern ist das Gerät abgemeldet und braucht einen neuen Code.
- **Falsches Passwort**: 5 Fehlversuche sperren diese E-Mail von dieser IP für 15 Minuten. Andere Rechner (z. B. die Praxis) bleiben frei. Unbekannte E-Mails verhalten sich genau gleich.
- **Standorte**: Als `brunner@demo.example` (Standort A) fehlen Jonas, Elena und Sara. Als `weber@demo.example` (B und C) fehlen Luca, Nina und Marc.

## Barrierefreiheit

- App: alle bedienbaren Elemente mindestens 48 × 48 px, Screenreader-Namen (z. B. «5 Tage Vorrat», «Zurück», Termin mit Datum und «buchen»), Auswahl meldet «gedrückt», Schrift folgt der Systemgrösse (iOS/Android), «Bewegung reduzieren» schaltet Animationen ab.
- Cockpit: Tab-Taste zuerst auf «Zum Inhalt springen», alles per Tastatur, Schrift folgt der Browser-Einstellung (200 % ohne seitliches Scrollen), Ziele mindestens 24 px.
- Geprüft automatisch mit axe-core nach WCAG 2.2 AA (`e2e/tests/*.a11y.spec.ts`). Eine Prüfung mit echten Screenreadern (VoiceOver, TalkBack) und mit Betroffenen (G14) bleibt nötig.

## Screenshots neu erzeugen

```bash
npm run demo:reset
cd e2e && npm ci && npm run docs:screenshots   # mit installiertem Chrome; sonst: npx playwright install chromium und ohne PW_CHANNEL
```

Das Skript `e2e/docs/demo-screenshots.spec.ts` klickt genau diesen Rundgang durch und legt die Bilder in `docs/screenshots/` ab.
