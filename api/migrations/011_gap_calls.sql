-- «Droht Lücke» (Stufe 5 der Erinnerungs-Leiter): Anrufe der MPA mit Ergebnis.
create table gap_call (
  id bigserial primary key,
  patient_id uuid not null references patient(id) on delete cascade,
  staff_id uuid not null references staff_user(id),
  outcome text not null check (outcome in ('ERREICHT', 'NICHT_ERREICHT', 'NACHRICHT')),
  at timestamptz not null default now()
);
create index on gap_call (patient_id, at);
