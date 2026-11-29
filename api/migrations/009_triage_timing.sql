-- Fokus-Strasse: Zeit pro Entscheidung (gemessen im Cockpit, vom Anzeigen bis zum Tastendruck) und Spur zum Zeitpunkt der Entscheidung.
alter table rx_order
  add column decision_ms int check (decision_ms between 0 and 3600000),
  add column decision_lane text check (decision_lane in ('NOTFALL', 'AUFFAELLIG', 'ROUTINE'));
