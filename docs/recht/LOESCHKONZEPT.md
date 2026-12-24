# Löschkonzept (Entwurf)

> Entwurf der Entwicklung. Die Fristen legt die Praxis fest, idealerweise mit der Datenschutzberatung. Grundlage: revDSG Art. 6 Abs. 4 (nicht länger aufbewahren als nötig), kantonale Aufbewahrungspflicht der Krankengeschichte.

## Grundsatz

Die Plattform ist **keine Krankengeschichte**. Was für die Behandlung zählt (Verschreibung, Entscheid, Kontrolle), gehört weiterhin in die KG im Praxissystem. Die Plattform darf deshalb kürzer aufbewahren als die KG.

## Fristen (Vorschlag)

| Daten | Wann löschen | Warum so |
|---|---|---|
| Geräte, Sitzungen, Push-Token | sofort beim Abmelden oder beim Austritt | ohne Gerät keine Nutzung, kein Grund zum Behalten |
| Einnahme-Notizen | 90 Tage nach dem Eintrag | dienen nur der Erinnerung im Alltag |
| Erinnerungen und Benachrichtigungen | 90 Tage nach Versand | nur Betrieb |
| Nachrichten | 2 Jahre nach Austritt | Nachvollziehbarkeit; Wichtiges gehört in die KG |
| Bestellungen, Check-ins, Entscheide | 2 Jahre nach Austritt | Nachvollziehbarkeit bei Rückfragen; das Rezept selbst liegt in der KG und bei der Apotheke |
| Person (Name, Jahrgang, Medikament) | 2 Jahre nach Austritt, mit den Bestellungen | |
| Protokoll (wer hat wann was getan) | 10 Jahre, dann ganze Jahrgänge auf einmal | Beweiskraft der Hash-Kette; enthält keine Gesundheitsinhalte, nur Kürzel (Patientennummer) |
| Warnstufen-Bericht | wie Protokoll | Qualitätssicherung, Begründungen verschlüsselt |
| Backups | 30 Tage rollierend | gelöschte Daten verschwinden spätestens nach 30 Tagen auch aus Backups |

## Ablauf beim Austritt

1. MPA klickt im Cockpit unter Verwaltung **«Austritt»**. Die App ist damit sofort gesperrt, eine offene Bestellung wird zurückgezogen, künftige Termine werden frei. Ein Versehen lässt sich mit «Austritt zurücknehmen» korrigieren.
2. Die Person bekommt keine Erinnerungen und keinen Push mehr.
3. Nach Ablauf der Frist löscht ein nächtlicher Job die Daten der Person in einem Schritt.
4. Auf Wunsch der Person vorher: **Auskunft exportieren** (Cockpit, Nachrichten), Datei der Person übergeben.

## Löschung auf Wunsch der Person

Möglich, sofern keine Aufbewahrungspflicht entgegensteht. Weil die Plattform keine KG ist, ist das in der Regel der Fall. Ablauf wie oben, aber ohne Frist. Das Protokoll behält nur die Patientennummer, nie Namen oder Inhalte.

## Technischer Stand

| | Stand |
|---|---|
| Geräte abmelden | ✅ vorhanden |
| Auskunft exportieren | ✅ vorhanden (Dezember 2026), wird protokolliert |
| Austrittsdatum pro Person | ✅ vorhanden (Cockpit → Verwaltung, nur MPA), wird protokolliert |
| Nächtlicher Lösch-Job nach Fristen | ✅ gebaut und getestet, aber **ausgeschaltet**. Erst wenn die Praxis die Fristen bestätigt hat: `RETENTION_PURGE=true` setzen (siehe [BETRIEB](../BETRIEB.md)). Läuft zwischen 2 und 4 Uhr. |
| Warnstufen-Ereignisse einer Person | werden mit der Person gelöscht. Weicht von der Tabelle oben ab («wie Protokoll»): Sie hängen an der Bestellung und enthalten eine Begründung. Der Protokoll-Eintrag bleibt. **Bitte mit der Datenschutzberatung bestätigen.** |
| Protokoll nach 10 Jahren | ⏳ später; braucht eine bewusste Ausnahme vom Lösch-Schutz der Datenbank |
