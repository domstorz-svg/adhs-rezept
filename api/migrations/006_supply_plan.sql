-- Vorrats-Engine: Pausentage im Dosierplan (z. B. Wochenende ohne). 0 = Sonntag … 6 = Samstag.
alter table medication add column pause_weekdays int[] not null default '{}'
  check (pause_weekdays <@ array[0,1,2,3,4,5,6] and cardinality(pause_weekdays) < 7);
