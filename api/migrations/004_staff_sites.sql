-- Personal mit mehreren Standorten (z. B. Springer-MPA). Ersetzt staff_user.site_id.
-- Sichtbarkeit: Ärztin/MPA nur an den hier eingetragenen Standorten (ohne Eintrag: keine fremden Patienten, fail-safe);
-- Praxisleitung und Admin sehen standortübergreifend im Rahmen ihrer Rolle.
create table staff_user_site (
  user_id uuid not null references staff_user(id) on delete cascade,
  site_id uuid not null references site(id),
  primary key (user_id, site_id)
);
insert into staff_user_site (user_id, site_id) select id, site_id from staff_user where site_id is not null;
alter table staff_user drop column site_id;
