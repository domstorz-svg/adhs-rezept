-- Lebenszeichen der Hintergrund-Jobs für die Überwachung (/api/health/jobs).
create table job_heartbeat (
  name text primary key,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  runs bigint not null default 0
);
