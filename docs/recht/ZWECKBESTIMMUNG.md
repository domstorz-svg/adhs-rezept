# Zweckbestimmung und Abgrenzung zum Medizinprodukt (Entwurf)

> Entwurf von der Entwicklung, **keine Rechtsberatung**. Vor dem Pilot durch eine Fachperson für Medizinprodukterecht (z. B. Regulatory-Beratung, Anwaltskanzlei mit Schwerpunkt Heilmittelrecht) prüfen und von der Geschäftsleitung unterschreiben lassen.

## 1. Zweckbestimmung (Vorschlag für den Wortlaut)

> Die Software «ADHS-Rezept» unterstützt Patientinnen und Patienten mit einer bestehenden, ärztlich verordneten Dauertherapie und ihre Praxis **organisatorisch** bei der Nachbestellung von Folgerezepten. Sie dient der Übermittlung der Bestellung, der Anzeige des Bearbeitungsstands, der Verwaltung von Terminen und Nachrichten, der Erinnerung an rechtzeitiges Bestellen und an die verordnete Einnahme sowie der Logistik des Papierrezepts bis zur Apotheke.
>
> Die Software stellt **keine Diagnose**, gibt **keine Therapie- oder Dosierungsempfehlung**, wertet **keine physiologischen Daten** aus und **ersetzt keine ärztliche Entscheidung**. Ob, was und wie viel verschrieben wird, entscheidet ausschliesslich die verschreibende Ärztin oder der verschreibende Arzt. Das Betäubungsmittelrezept bleibt Papier mit Originalunterschrift.

Dieser Wortlaut gehört in: App-Store-Beschreibung, Website, Nutzungsbedingungen, Bildschirm «Ich → Über die App», Verträge mit der Praxis, Marketing. Keine Aussage darf ihm widersprechen (z. B. nicht «verbessert die Therapie», «erkennt Nebenwirkungen», «verhindert Rückfälle»).

## 2. Rechtsrahmen

- **MepV** (SR 812.213), Art. 3: Software ist ein Medizinprodukt, wenn der Hersteller sie für einen medizinischen Zweck bestimmt (Diagnose, Verhütung, Überwachung, Vorhersage, Prognose, Behandlung oder Linderung von Krankheiten). Die MepV übernimmt die Begriffe der EU-MDR 2017/745.
- Auslegungshilfe: **MDCG 2019-11** (Qualifizierung von Software), Entscheidungsbaum Schritt 3: Software nur für Verwaltung, Logistik, Kommunikation, Archivierung oder einfache Suche ist kein Medizinprodukt.
- Swissmedic folgt in der Praxis dieser Auslegung (Merkblatt «Medizinprodukte-Software»).
- **BetmG / BetmKV**: Das Rezept für Betäubungsmittel (Liste a) bleibt auf dem amtlichen Formular mit Originalunterschrift. Die Software berührt das nicht.

## 3. Prüfung Funktion für Funktion

| Funktion | Was sie tut | Einschätzung | Bedingung, damit es so bleibt |
|---|---|---|---|
| Bestellung, Status, Nachrichten, Termine | Übermitteln und anzeigen | Kommunikation/Logistik, **kein MP** | – |
| Vorrats-Rechnung, Prognose «reicht bis» | Zählt Tabletten nach verordnetem Plan | Bestandsverwaltung eines Arzneimittels, keine Aussage über den Körper, **kein MP** | Nur Menge und Datum, nie «Dosis anpassen» |
| Erinnerungs-Leiter, Autopilot | Erinnert ans Bestellen, bereitet Bestellung vor | Logistik, **kein MP** | Autopilot sendet nichts ohne Bestätigung der Person, Ärztin entscheidet |
| Einnahme-Erinnerung | Erinnert zur gewählten Uhrzeit | Nach MDCG 2019-11 (Beispiele) keine MP-Funktion, solange keine Dosis berechnet wird | Keine Dosisberechnung, kein «doppelt nehmen» |
| Warnstufen (Stopp/Achtung/Info) | Prüft Fristen und Regeln (Kontrolle > 12 Monate, frühe Bestellung, zweite offene Bestellung, noch nicht bezogene Monate, 3-Monats-Begründung) | Verwaltungs- und Sorgfaltsregeln der Praxis (BtM-Kontrolle, Missbrauchsschutz), **kein MP** | Regeln bleiben formal (Fristen, Zählungen), nie medizinische Bewertung |
| «Check-in mit Auffälligkeit», Ampel im Cockpit | Hebt hervor, wenn die Person selbst «schlecht»/«Nebenwirkungen» angibt, und sortiert nach oben | **Grenzbereich**. Anzeige von Patientenangaben ist kein MP; eine automatische medizinische Priorisierung könnte als Entscheidungsunterstützung gelten | Wortlaut «organisatorische Dringlichkeit», keine Scores, Antworten unverändert anzeigen, Entscheid bleibt bei der Ärztin. Siehe Abschnitt 4 |
| Leitungs-Kennzahlen (PDC, Durchlaufzeit) | Statistik über die Praxis | Qualitätsmanagement, **kein MP** | Nicht auf Einzelpersonen für Therapieentscheide anwenden |
| Notfall-Knopf | Markiert Bestellung als dringend | Kommunikation, **kein MP** | Kein Versprechen medizinischer Hilfe; Hinweis auf 144/Notfall bleibt sichtbar |

## 4. Empfehlungen an die Entwicklung

1. ✅ *Umgesetzt (Dezember 2026):* Im Cockpit heisst die Spur jetzt **«Bitte ansehen»**, der Tooltip sagt, dass nur die Antworten der Person angezeigt werden. Keine Gewichtung zwischen Symptomen. Regeltitel: «Bitte ansehen: Angabe der Person im Check-in».
2. Neue Regeln in `api/src/rules/` nur mit formalen Kriterien (Fristen, Zählungen, Status). Jede neue Regel kurz gegen diese Tabelle prüfen; die Regel-Version steht im Protokoll.
3. Keine Funktion bauen, die aus Check-in-Antworten oder Einnahmen eine Empfehlung ableitet (z. B. «Dosis erhöhen», «Arzt kontaktieren wegen Nebenwirkung X»). Das wäre MP Klasse IIa oder höher (MDR Regel 11).
4. Texte der App (Mikrotexte) gegen die Zweckbestimmung lesen lassen.

## 5. Ergebnis (vorläufig)

Mit dieser Zweckbestimmung und den Bedingungen oben ist die Software nach Einschätzung der Entwicklung **kein Medizinprodukt** im Sinne der MepV. Diese Einschätzung ist zu dokumentieren (dieses Dokument, unterschrieben), bei jeder neuen Funktion zu wiederholen und durch eine Fachperson zu bestätigen.

Offene Fragen an die Fachperson:
- Genügt die Formulierung zur Ampel/Auffälligkeit, oder soll die automatische Sortierung nach Patientenangaben entfallen?
- Braucht es für die Einnahme-Erinnerung einen ausdrücklichen Hinweis «ersetzt keine ärztliche Anweisung»?
- Gilt die Firma als Herstellerin, die Praxis als Betreiberin, und wie wird das vertraglich festgehalten?
