# Rechts-Checkliste vor dem Pilot

> Vorbereitet von der Entwicklung, damit eine Fachperson (Datenschutz, Heilmittelrecht) gezielt prüfen kann statt bei null anzufangen.
> **Das ist keine Rechtsberatung.** Wo «zu bestätigen» steht, braucht es die Fachperson.

Legende: ✅ technisch umgesetzt · 📝 Dokument liegt als Entwurf vor · ⚖️ von Fachperson zu bestätigen · ⏳ offen

## 1. Betäubungsmittel (BetmG, BetmKV)

ADHS-Medikamente wie Methylphenidat oder Lisdexamfetamin unterstehen dem Betäubungsmittelrecht.

| Punkt | Wie die Plattform es löst | Stand |
|---|---|---|
| Rezept auf amtlichem Formular, vom Arzt unterschrieben | Die Plattform ersetzt das Rezept nicht. Der Arzt gibt frei, das Papierrezept wird wie bisher ausgestellt und verschickt; die Formularnummer wird erfasst | ✅ ⚖️ |
| Abgabemenge und Dauer (in der Regel 1 Monat, mit Begründung bis 3 Monate) | Bestellung nur 1 oder 3 Monate; der Arzt entscheidet die Menge | ✅ ⚖️ genaue Regel bestätigen |
| Keine zu frühen Folgerezepte | Warnstufen bei zu früher Bestellung, nur eine offene Bestellung pro Person, Entscheid und übergangene Warnungen werden protokolliert | ✅ |
| Jede Verschreibung ist ein einzelner ärztlicher Entscheid | Keine Sammelfreigabe, jede Zeile einzeln | ✅ |
| Elektronisches BetM-Rezept | Wird bewusst **nicht** genutzt; Papier bleibt | ⚖️ ob das so bleiben soll |

## 2. Medizinprodukt (MepV, MDCG 2019-11)

| Punkt | Stand |
|---|---|
| Zweckbestimmung: Organisation von Folgerezepten, keine Diagnose, keine Therapieempfehlung ([Dokument](ZWECKBESTIMMUNG.md)) | 📝 ⚖️ |
| Kein Score, keine Gewichtung von Symptomen; Antworten der Person werden unverändert angezeigt | ✅ |
| Spur im Cockpit heisst «Bitte ansehen» statt «Auffälligkeit» (Empfehlung aus der Zweckbestimmung) | ✅ Dezember 2026 |
| Sortierung nach Patientenangaben: reicht die Formulierung als «organisatorische Dringlichkeit», oder soll sie entfallen? | ⚖️ |
| Vorrats-Rechnung ist Logistik, keine Dosierungsberechnung | ✅ ⚖️ |

## 3. Datenschutz (revDSG)

| Artikel | Punkt | Stand |
|---|---|---|
| Art. 5 lit. c | Gesundheitsdaten sind besonders schützenswert: Feld-Verschlüsselung, an Person gebunden | ✅ |
| Art. 6 Abs. 4 | Löschfristen ([Löschkonzept](LOESCHKONZEPT.md)) | 📝 Fristen festlegen, dann Lösch-Job einschalten (gebaut) |
| Art. 7 | Datenschutz durch Technik und Voreinstellungen: Push aus, Einnahme-Erinnerung aus, Leitung nur pseudonymisiert | ✅ |
| Art. 8 | Datensicherheit: 2FA, Rollen, Protokoll, Verschlüsselung, Selbsttest ([Bericht](../sicherheit/SELBSTTEST.md)) | ✅, externer Pentest ⏳ |
| Art. 9 | Auftragsbearbeitung: AVV mit Hoster (Schweiz) und ggf. externem Betrieb | ⏳ |
| Art. 12 | Verzeichnis der Bearbeitungstätigkeiten (für kleine Praxen evtl. ausgenommen; bei Gesundheitsdaten empfohlen) | ⚖️ |
| Art. 16/17 | Bekanntgabe ins Ausland nur bei Push (Apple, Google), neutraler Text, Standard aus | ✅ ⚖️ Grundlage bestätigen |
| Art. 19 | Informationspflicht: [Datenschutzerklärung](DATENSCHUTZERKLAERUNG-APP.md) | 📝 |
| Art. 22 | Datenschutz-Folgenabschätzung ([DSFA](DSFA.md)) | 📝 unterschreiben |
| Art. 24 | Meldung von Datenschutzverletzungen an den EDÖB: Ablauf im Betrieb ([BETRIEB.md](../BETRIEB.md)) festhalten | ⏳ |
| Art. 25 | Auskunft: Export pro Person im Cockpit, protokolliert | ✅ Dezember 2026 |

## 4. Berufsgeheimnis und Kanton

| Punkt | Stand |
|---|---|
| Arztgeheimnis (StGB Art. 321): Hoster und Betrieb als Hilfspersonen vertraglich zur Verschwiegenheit verpflichten | ⏳ im AVV |
| Aufbewahrung der Krankengeschichte (kantonal): die Plattform ist keine KG, Wichtiges wird in die KG übernommen | 📝 ⚖️ |
| Einwilligung der Person für App, Push und Einnahme-Erinnerung; Telefon bleibt immer möglich | ✅ Ablauf, Text ⏳ |

## Was die Fachperson konkret bekommt

1. Diese Liste
2. [Zweckbestimmung](ZWECKBESTIMMUNG.md), [DSFA](DSFA.md), [Löschkonzept](LOESCHKONZEPT.md), [Datenschutzerklärung](DATENSCHUTZERKLAERUNG-APP.md)
3. [Selbsttest Sicherheit](../sicherheit/SELBSTTEST.md) und [Pentest-Auftrag](PENTEST-AUFTRAG.md)
4. Zugang zur Demo (nur Demo-Daten)
