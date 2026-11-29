-- Erinnerungs-Leiter («Nie wieder leer», Kern 3 / Baustein 3).
-- Anker im Alltag statt Uhrzeit: «nach dem Aufstehen» und «wenn ich zu Hause bin» (Schweizer Ortszeit).
alter table patient
  add column anchor_wake time not null default '07:30' check (anchor_wake between '07:00' and '10:00'),
  add column anchor_home time not null default '18:30' check (anchor_home between '16:00' and '20:30');

-- Push-Token pro Gerät (Expo). Der Push enthält nie Gesundheitsdaten.
alter table patient_device add column push_token text;

-- Ausgang: geplante Mitteilungen. Der Sender verschickt fällige Einträge unter Beachtung von Ruhezeit und Tageslimit.
create table notification (
  id bigserial primary key,
  patient_id uuid not null references patient(id) on delete cascade,
  kind text not null check (kind in ('LADDER', 'SNOOZE', 'STATUS')),
  stage int,
  channel text not null check (channel in ('PUSH', 'BADGE', 'PRAXIS')),
  -- Zyklus = erster Tag ohne Vorrat; pro Zyklus jede Stufe höchstens einmal.
  cycle date,
  due_at timestamptz not null,
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz not null default now()
);
create unique index notification_ladder_once on notification (patient_id, stage, cycle) where kind = 'LADDER' and cancelled_at is null;
create index on notification (due_at) where sent_at is null and cancelled_at is null;

-- «Später» als Anker: bisherige Erinnerungen bleiben gültig.
alter table reminder add column anchor text;
