-- Bestellkern als Zustandsmaschine («Nie wieder leer», Baustein 1).
-- Zustände: VORBEREITET → GESENDET → (KONTROLLE ↔ GESENDET) → FREIGEGEBEN → GEDRUCKT → UNTERSCHRIEBEN → VERSENDET
--           → EINGETROFFEN → ABGEGEBEN; Seitenäste ABGELEHNT, ZURUECKGEZOGEN, VERFALLEN.
-- Umbenannt: EINGEGANGEN → GESENDET, BEREIT → EINGETROFFEN, ABGEHOLT → ABGEGEBEN.

drop index one_open_order;
alter table rx_order alter column status drop default;
alter table rx_order alter column status type text;
drop type order_status;
update rx_order set status = case status
  when 'EINGEGANGEN' then 'GESENDET' when 'BEREIT' then 'EINGETROFFEN' when 'ABGEHOLT' then 'ABGEGEBEN' else status end;
create type order_status as enum (
  'VORBEREITET', 'GESENDET', 'KONTROLLE', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET',
  'EINGETROFFEN', 'ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN');
alter table rx_order alter column status type order_status using status::order_status;
alter table rx_order alter column status set default 'GESENDET';
create unique index one_open_order on rx_order (patient_id)
  where status in ('VORBEREITET', 'GESENDET', 'KONTROLLE', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN');

alter table rx_order
  add column printed_at timestamptz, add column printed_by uuid references staff_user(id),
  add column signed_at timestamptz, add column signed_by uuid references staff_user(id),
  add column closed_at timestamptz;

-- Erlaubte Übergänge als Daten. Die gleiche Tabelle steht in api/src/orderState.ts; ein Test prüft, dass beide übereinstimmen.
create table order_transition (
  from_state order_status not null,
  to_state order_status not null,
  primary key (from_state, to_state)
);
insert into order_transition (from_state, to_state) values
  ('VORBEREITET', 'GESENDET'), ('VORBEREITET', 'ZURUECKGEZOGEN'), ('VORBEREITET', 'VERFALLEN'),
  ('GESENDET', 'KONTROLLE'), ('GESENDET', 'FREIGEGEBEN'), ('GESENDET', 'ABGELEHNT'), ('GESENDET', 'ZURUECKGEZOGEN'),
  ('KONTROLLE', 'GESENDET'), ('KONTROLLE', 'ABGELEHNT'), ('KONTROLLE', 'ZURUECKGEZOGEN'), ('KONTROLLE', 'VERFALLEN'),
  ('FREIGEGEBEN', 'GEDRUCKT'),
  ('GEDRUCKT', 'UNTERSCHRIEBEN'),
  ('UNTERSCHRIEBEN', 'VERSENDET'),
  ('VERSENDET', 'EINGETROFFEN'),
  ('EINGETROFFEN', 'ABGEGEBEN');

-- Die Datenbank selbst verweigert ungültige Übergänge: unmöglich statt nur verboten.
create function rx_order_check_transition() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status
     and not exists (select 1 from order_transition where from_state = old.status and to_state = new.status) then
    raise exception 'Ungültiger Übergang % → %', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger rx_order_transition before update of status on rx_order
  for each row execute function rx_order_check_transition();

-- Neue Bestellungen starten nur als Entwurf oder gesendet (Ausnahme: Demo-Seed mit Verlauf, siehe seed.ts).
create function rx_order_check_insert() returns trigger language plpgsql as $$
begin
  if new.status not in ('VORBEREITET', 'GESENDET') and coalesce(current_setting('app.seed', true), '') <> 'on' then
    raise exception 'Neue Bestellung muss VORBEREITET oder GESENDET sein, nicht %', new.status using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger rx_order_insert before insert on rx_order
  for each row execute function rx_order_check_insert();

-- Ereignisse: jeder Übergang mit Person, Zeit und Grund. Die App-Statusleiste liest dieselben Ereignisse.
create table order_event (
  id bigserial primary key,
  order_id uuid not null references rx_order(id),
  from_state order_status,
  to_state order_status not null,
  actor_type text not null check (actor_type in ('STAFF', 'PATIENT', 'SYSTEM', 'PHARMACY')),
  actor_id uuid,
  actor_label text not null,
  reason text not null,
  at timestamptz not null default now()
);
create index on order_event (order_id, at);
create trigger order_event_no_update before update or delete on order_event
  for each row execute function audit_log_append_only();
