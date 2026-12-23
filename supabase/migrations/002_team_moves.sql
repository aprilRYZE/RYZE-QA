-- ---------- Team moves (roster changes) ----------
-- Run this block on its own if you already ran the schema above.
create table if not exists team_moves (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('agent','qa')),
  subject_id uuid not null,
  subject_name text,
  from_team uuid references teams(id) on delete set null,
  to_team uuid references teams(id) on delete set null,
  moved_at timestamptz not null default now()
);
alter table team_moves enable row level security;
drop policy if exists team_moves_read on team_moves;
create policy team_moves_read on team_moves for select using (is_member());

-- When an AGENT changes team: log it, and move their not-yet-reviewed audits to the new team.
-- Reviews already assigned to a QA who is not on the new team go back to "unassigned" for re-draw.
-- Completed reviews and historical audits keep the team the agent was on at the time.
create or replace function on_agent_team_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is distinct from old.team_id then
    insert into team_moves (subject_type, subject_id, subject_name, from_team, to_team)
    values ('agent', new.id, new.name, old.team_id, new.team_id);

    update audits a set
      team_id = new.team_id,
      assigned_qa = case when a.assigned_qa is not null and exists (
        select 1 from profiles p where p.id = a.assigned_qa and p.team_id is not distinct from new.team_id and new.team_id is not null
      ) then a.assigned_qa else null end,
      review_status = case when a.assigned_qa is not null and exists (
        select 1 from profiles p where p.id = a.assigned_qa and p.team_id is not distinct from new.team_id and new.team_id is not null
      ) then a.review_status else 'unassigned' end
    where a.agent_id = new.id and a.review_status in ('pending','unassigned');
  end if;
  return new;
end $$;
drop trigger if exists agent_team_change on agents;
create trigger agent_team_change after update of team_id on agents
  for each row execute function on_agent_team_change();

-- When a QA changes team: log it, and send back pending reviews that no longer match their team.
create or replace function on_qa_team_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is distinct from old.team_id then
    insert into team_moves (subject_type, subject_id, subject_name, from_team, to_team)
    values ('qa', new.id, new.full_name, old.team_id, new.team_id);

    update audits set assigned_qa = null, assigned_at = null, review_status = 'unassigned'
    where assigned_qa = new.id and review_status = 'pending'
      and team_id is distinct from new.team_id;
  end if;
  return new;
end $$;
drop trigger if exists qa_team_change on profiles;
create trigger qa_team_change after update of team_id on profiles
  for each row execute function on_qa_team_change();
