-- Austritt und Löschung nach Frist (docs/recht/LOESCHKONZEPT.md).
alter table patient add column left_at timestamptz;
create index on patient (left_at) where left_at is not null;

-- Nur-Anhängen-Tabellen mit Bezug zu einer Person: Löschen ist einzig dem Lösch-Job erlaubt (app.purge, gilt nur in seiner Transaktion).
-- Das Protokoll (audit_log) bleibt davon unberührt und unveränderlich.
create function order_event_append_or_purge() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('app.purge', true) = 'on' then return old; end if;
  raise exception 'Verlauf ist unveränderlich (nur anhängen)';
end $$;
drop trigger order_event_no_update on order_event;
create trigger order_event_no_update before update or delete on order_event
  for each row execute function order_event_append_or_purge();

create or replace function warning_event_append_or_rekey() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('app.purge', true) = 'on' then return old; end if;
  if tg_op = 'UPDATE' and current_setting('app.rekey', true) = 'on'
     and (to_jsonb(new) - 'reason_enc') = (to_jsonb(old) - 'reason_enc') then
    return new;
  end if;
  raise exception 'Protokoll ist nur zum Anhängen';
end $$;
