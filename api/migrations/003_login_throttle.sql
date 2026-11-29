-- Anmelde-Sperre unabhängig davon, ob ein Konto existiert (kein Ausspähen von E-Mails).
-- Schlüssel: 'ei:<sha256(email)>:<ip>' (harte Sperre pro E-Mail und IP) und 'e:<sha256(email)>' (global, gegen verteiltes Raten).
create table login_throttle (
  key text primary key,
  failures int not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz
);
alter table staff_user drop column failed_logins, drop column locked_until;
