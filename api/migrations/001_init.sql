-- Grundschema. Gesundheitsdaten (Check-in, Nachrichten, Ablehnungsgrund) und
-- Patientennamen liegen nur verschlüsselt (AES-256-GCM, Feld-Ebene) in der DB.

create extension if not exists pgcrypto;

create type staff_role as enum ('ARZT', 'MPA', 'LEITUNG', 'ADMIN');
create type order_status as enum ('EINGEGANGEN', 'KONTROLLE', 'FREIGEGEBEN', 'VERSENDET', 'BEREIT', 'ABGEHOLT', 'ABGELEHNT');

create table site (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table pharmacy (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text not null,
  hin_address text not null
);

create table staff_user (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null,
  role staff_role not null,
  site_id uuid references site(id),
  password_hash text not null,
  totp_secret_enc text,
  totp_enabled boolean not null default false,
  failed_logins int not null default 0,
  locked_until timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table staff_session (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references staff_user(id) on delete cascade,
  token_hash text not null unique,
  stage text not null check (stage in ('MFA', 'FULL')),
  mfa_attempts int not null default 0,
  pending_totp_secret_enc text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);

create table patient (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  name_enc text not null,
  birth_year int not null,
  site_id uuid not null references site(id),
  pharmacy_id uuid not null references pharmacy(id),
  doctor_id uuid not null references staff_user(id),
  last_control_at timestamptz,
  supply_ok_since timestamptz not null default now(),
  activation_code_hash text,
  activation_expires_at timestamptz,
  activation_attempts int not null default 0,
  activated_at timestamptz,
  created_at timestamptz not null default now()
);

create table medication (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null unique references patient(id) on delete cascade,
  name text not null,
  dose_schema text not null,
  tablets_per_day numeric not null check (tablets_per_day > 0),
  tablets_on_hand numeric not null,
  counted_at timestamptz not null default now()
);

create table patient_device (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patient(id) on delete cascade,
  name text not null,
  secret_hash text not null,
  pin_hash text not null,
  failed_pins int not null default 0,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table patient_session (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references patient_device(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create sequence order_no start 2041;

create table rx_order (
  id uuid primary key default gen_random_uuid(),
  no int not null unique default nextval('order_no'),
  patient_id uuid not null references patient(id),
  medication_id uuid not null references medication(id),
  medication_name text not null,
  dose_schema text not null,
  months int not null check (months in (1, 3)),
  approved_months int check (approved_months in (1, 3)),
  status order_status not null default 'EINGEGANGEN',
  checkin_enc text not null,
  flags jsonb not null default '[]',
  supply_days_at_order int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_by uuid references staff_user(id),
  decided_at timestamptz,
  reject_reason_enc text,
  rx_form_no text,
  shipped_by uuid references staff_user(id),
  shipped_at timestamptz,
  ready_at timestamptz,
  picked_up_at timestamptz
);
create index on rx_order (status);
create index on rx_order (patient_id);
-- Höchstens eine offene Bestellung pro Patient.
create unique index one_open_order on rx_order (patient_id)
  where status in ('EINGEGANGEN', 'KONTROLLE', 'FREIGEGEBEN', 'VERSENDET', 'BEREIT');

create table appointment_slot (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references staff_user(id),
  starts_at timestamptz not null,
  minutes int not null default 15,
  kind text not null default 'VIDEO',
  patient_id uuid references patient(id),
  booked_at timestamptz
);
create index on appointment_slot (starts_at);

create table message (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patient(id) on delete cascade,
  from_patient boolean not null,
  staff_id uuid references staff_user(id),
  body_enc text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create table reminder (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references patient(id) on delete cascade,
  remind_at timestamptz not null,
  kind text not null,
  created_at timestamptz not null default now(),
  done boolean not null default false
);

-- Protokoll: nur anhängen. Jede Zeile trägt den Hash der vorherigen (Hash-Kette),
-- Änderungen oder Löschungen blockiert die Datenbank selbst.
create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('STAFF', 'PATIENT', 'SYSTEM', 'PHARMACY')),
  actor_id uuid,
  actor_label text not null,
  action text not null,
  entity text,
  entity_id text,
  details jsonb not null default '{}',
  ip text,
  prev_hash text not null,
  hash text not null
);

create function audit_log_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log ist unveränderlich (nur anhängen)';
end $$;

create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_append_only();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function audit_log_append_only();


