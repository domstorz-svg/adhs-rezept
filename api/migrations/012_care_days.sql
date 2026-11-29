-- «Tage gut versorgt» fällt nie auf 0: Abschnitte vor einer Lücke werden aufsummiert, supply_ok_since ist der aktuelle Abschnitt.
alter table patient add column covered_days_before int not null default 0 check (covered_days_before >= 0);
