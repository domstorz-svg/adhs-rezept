-- Nach 014b: Klartext-Spalten mit Gesundheitsdaten entfernen.
alter table patient alter column birth_year_enc set not null;
alter table medication alter column name_enc set not null;
alter table rx_order alter column medication_name_enc set not null;
alter table patient drop column birth_year;
alter table medication drop column name;
alter table rx_order drop column medication_name;
