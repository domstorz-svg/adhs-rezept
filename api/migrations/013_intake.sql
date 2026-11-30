-- Tägliche Einnahme-Erinnerung (Zusatz PR 11). Standard aus; Uhrzeit wählbar (Standard 07:30), optional zweite Dosis.
alter table patient
  add column intake_enabled boolean not null default false,
  add column intake_time1 time not null default '07:30' check (intake_time1 between '07:00' and '20:30'),
  add column intake_time2 time check (intake_time2 between '07:00' and '20:30');

-- Was die Person notiert hat: genommen oder bewusst ausgelassen. Nichts notiert = kein Vorwurf, kein Eintrag.
create table intake_log (
  patient_id uuid not null references patient(id) on delete cascade,
  day date not null,
  dose int not null check (dose in (1, 2)),
  taken boolean not null,
  at timestamptz not null default now(),
  primary key (patient_id, day, dose)
);

alter table notification drop constraint notification_kind_check;
alter table notification add constraint notification_kind_check check (kind in ('LADDER', 'SNOOZE', 'STATUS', 'INTAKE'));
create unique index notification_intake_once on notification (patient_id, stage, cycle) where kind = 'INTAKE' and cancelled_at is null;
