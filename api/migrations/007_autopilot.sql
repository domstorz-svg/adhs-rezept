-- Autopilot-Nachbestellung («Nie wieder leer», Kern 2). Standard an, Schwelle 7–14 Tage, Standard 10.
alter table patient
  add column autopilot boolean not null default true,
  add column autopilot_days int not null default 10 check (autopilot_days between 7 and 14),
  add column autopilot_chosen_at timestamptz;
-- Vom System vorbereitete Bestellung; needs_checkin = es gibt noch keinen früheren Check-in zum Übernehmen.
alter table rx_order
  add column autopilot boolean not null default false,
  add column needs_checkin boolean not null default false;
