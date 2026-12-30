-- QA groups: a group of QAs covers several agent teams (e.g. a QA lead's group covers 7 teams).
-- A QA can still be tied to one team via team_id; qa_group adds coverage of every team with the same group name.
alter table teams    add column if not exists qa_group text;
alter table profiles add column if not exists qa_group text;
