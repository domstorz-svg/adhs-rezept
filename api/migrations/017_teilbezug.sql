-- Teilbezug: Ein Rezept über 3 Monate gibt die Apotheke in der Regel Monat für Monat ab (Monatsbedarf pro Abgabe).
-- Der Vorrat wächst deshalb pro Bezug nur um die wirklich erhaltene Menge, die restlichen Bezüge bleiben offen.
create table dispense (
  id bigserial primary key,
  patient_id uuid not null references patient(id) on delete cascade,
  order_id uuid not null references rx_order(id),
  months int not null check (months between 1 and 3),
  at timestamptz not null default now()
);
create index on dispense (patient_id, at);
create index on dispense (order_id);
alter table rx_order add column refills_left int not null default 0 check (refills_left between 0 and 2);
-- Bisher galt jede Abholung als voller Bezug.
insert into dispense (patient_id, order_id, months, at)
  select patient_id, id, coalesce(approved_months, months), picked_up_at from rx_order where status = 'ABGEGEBEN' and picked_up_at is not null;
