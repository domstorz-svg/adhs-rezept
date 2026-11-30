-- Gesundheitsdaten vollständig verschlüsseln: Medikament und Jahrgang bekommen verschlüsselte Spalten.
-- Die Daten füllt die Code-Migration 014b (braucht den Schlüssel), 015 entfernt danach die Klartext-Spalten.
alter table patient add column birth_year_enc text;
alter table medication add column name_enc text;
alter table rx_order add column medication_name_enc text;
alter table patient alter column birth_year drop not null;
alter table medication alter column name drop not null;
alter table rx_order alter column medication_name drop not null;

-- warning_event bleibt nur-anhängen. Einzige Ausnahme: Schlüsselwechsel (app.rekey) darf reason_enc neu schreiben, sonst nichts.
create function warning_event_append_or_rekey() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.rekey', true) = 'on'
     and (to_jsonb(new) - 'reason_enc') = (to_jsonb(old) - 'reason_enc') then
    return new;
  end if;
  raise exception 'Protokoll ist nur zum Anhängen';
end $$;
drop trigger warning_event_no_update on warning_event;
create trigger warning_event_no_update before update or delete on warning_event
  for each row execute function warning_event_append_or_rekey();
