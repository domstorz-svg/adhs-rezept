-- Warnstufen: Welche Warnung lag bei welcher Entscheidung vor, und wurde sie übergangen?
-- Grundlage für den Bericht «übergangene Warnungen». Begründung bei Stopp nur verschlüsselt (kann Gesundheitsdaten enthalten).
create table warning_event (
  id bigserial primary key,
  order_id uuid not null references rx_order(id),
  rule_id text not null,
  rule_version int not null,
  ruleset_version text not null,
  level text not null check (level in ('STOPP', 'ACHTUNG', 'INFO')),
  decision text not null check (decision in ('approve', 'control', 'reject')),
  overridden boolean not null,
  reason_enc text,
  staff_id uuid not null references staff_user(id),
  at timestamptz not null default now()
);
create index on warning_event (at);
create trigger warning_event_no_update before update or delete on warning_event
  for each row execute function audit_log_append_only();
