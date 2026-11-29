-- Schutz vor Wiederverwendung eines TOTP-Codes: zuletzt akzeptiertes 30-Sekunden-Fenster.
alter table staff_user add column totp_last_counter bigint;
