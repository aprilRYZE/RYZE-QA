-- RYZE QA app schema. Run in Supabase SQL editor.

create extension if not exists pgcrypto;

-- ---------- Teams / people ----------
create table if not exists teams (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  created_at timestamptz default now()
);

-- App users (QAs and admins). Created automatically on first sign-in.
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  role text not null default 'qa' check (role in ('admin','qa')),
  team_id uuid references teams(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- Support agents being audited (mapped from Zendesk users).
create table if not exists agents (
  id uuid primary key default gen_random_uuid(),
  zendesk_user_id bigint unique,
  name text,
  email text,
  team_id uuid references teams(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- ---------- Help Center ----------
create table if not exists kb_articles (
  id bigint primary key,             -- Zendesk article id
  title text not null,
  body_text text not null,
  html_url text,
  section text,
  labels text[] default '{}',
  updated_at timestamptz,
  fts tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('english', coalesce(body_text,'')), 'B')
  ) stored
);
create index if not exists kb_articles_fts on kb_articles using gin (fts);

create or replace function match_articles(q text, n int default 5)
returns table (id bigint, title text, body_text text, html_url text, rank real)
language sql stable as $$
  select a.id, a.title, a.body_text, a.html_url,
         ts_rank(a.fts, websearch_to_tsquery('english', q)) as rank
  from kb_articles a
  where a.fts @@ websearch_to_tsquery('english', q)
  order by rank desc
  limit n;
$$;

-- ---------- Tickets ----------
create table if not exists tickets (
  id bigint primary key,             -- Zendesk ticket id
  subject text,
  status text,
  channel text,
  tags text[] default '{}',
  requester_name text,
  requester_email text,
  agent_id uuid references agents(id) on delete set null,
  assignee_zendesk_id bigint,
  csat text,                         -- 'good' | 'bad' | null
  csat_comment text,
  comments jsonb not null default '[]',  -- [{id, author_id, author_role, public, body, created_at}]
  zendesk_url text,
  solved_at timestamptz,
  synced_at timestamptz default now()
);
create index if not exists tickets_agent on tickets(agent_id);
create index if not exists tickets_solved on tickets(solved_at desc);

-- ---------- Audits (one per ticket) ----------
create table if not exists audits (
  id uuid primary key default gen_random_uuid(),
  ticket_id bigint unique not null references tickets(id) on delete cascade,
  agent_id uuid references agents(id) on delete set null,
  team_id uuid references teams(id) on delete set null,

  -- AI pre-audit
  ai_status text not null default 'pending' check (ai_status in ('pending','done','error')),
  ai_error text,
  ai_model text,
  ai_results jsonb,                  -- {category_key: {result, reason, evidence}}
  ai_total numeric,
  ai_confidence numeric,
  ai_summary text,
  ai_coaching text,
  risk_flags text[] default '{}',
  issue_tags text[] default '{}',
  kb_articles_used bigint[] default '{}',
  kb_gap boolean default false,
  kb_gap_note text,
  critical_fail boolean default false,
  ai_audited_at timestamptz,

  -- Triage
  priority text check (priority in ('high','medium','low')),
  priority_score int default 0,
  priority_reasons text[] default '{}',
  needs_manual boolean default false,
  sampled boolean default false,     -- random calibration sample (no problems found)

  -- Assignment
  assigned_qa uuid references profiles(id) on delete set null,
  assigned_at timestamptz,

  -- Manual QA review
  review_status text not null default 'not_required'
    check (review_status in ('not_required','unassigned','pending','completed')),
  review_results jsonb,
  review_total numeric,
  review_notes text,
  reviewed_by uuid references profiles(id) on delete set null,
  reviewed_at timestamptz,

  created_at timestamptz default now()
);
create index if not exists audits_assigned on audits(assigned_qa, review_status);
create index if not exists audits_priority on audits(priority_score desc);
create index if not exists audits_agent on audits(agent_id);

-- ---------- Settings / sync state ----------
create table if not exists settings (
  key text primary key,
  value jsonb not null
);
insert into settings (key, value) values
  ('sample_rate', '0.10'),            -- share of clean tickets sent to QA for calibration
  ('ai_audit_enabled', 'true'),       -- false = skip the Claude pre-audit; tickets go straight to QAs
  ('manual_sample_rate', '1'),        -- share of tickets sent to QAs when AI is off
  ('daily_cap_per_qa', '25'),         -- max open manual reviews per QA
  ('batch_size', '25'),               -- tickets audited per pipeline run
  ('pass_score', '85'),
  ('zendesk_cursor', 'null'),
  ('auto_approve_domain', '""'),    -- e.g. "ryzesuperfoods.com": people with that email domain are approved automatically
  ('audit_since', to_jsonb((now() - interval '7 days')::text))
on conflict (key) do nothing;

-- ---------- Auth helpers ----------
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and active);
$$;

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active);
$$;

-- First user to sign in becomes admin. Everyone else who signs up starts INACTIVE (pending approval),
-- unless their email domain matches the optional "auto_approve_domain" setting.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  is_first boolean;
  dom text;
begin
  select count(*) = 0 into is_first from profiles;
  select lower(trim(value #>> '{}')) into dom from settings where key = 'auto_approve_domain';
  insert into profiles (id, email, full_name, role, active)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
    case when is_first then 'admin' else 'qa' end,
    is_first or (coalesce(dom,'') <> '' and lower(split_part(new.email,'@',2)) = dom)
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ---------- Row level security ----------
alter table teams       enable row level security;
alter table profiles    enable row level security;
alter table agents      enable row level security;
alter table kb_articles enable row level security;
alter table tickets     enable row level security;
alter table audits      enable row level security;
alter table settings    enable row level security;

create policy teams_read on teams for select using (is_member());
create policy teams_admin on teams for all using (is_admin()) with check (is_admin());

create policy profiles_read on profiles for select using (is_member());
-- A person awaiting approval must still be able to read their own profile (to see the pending screen).
create policy profiles_self_read on profiles for select using (id = auth.uid());
create policy profiles_admin on profiles for all using (is_admin()) with check (is_admin());

create policy agents_read on agents for select using (is_member());
create policy agents_admin on agents for all using (is_admin()) with check (is_admin());

create policy kb_read on kb_articles for select using (is_member());
create policy tickets_read on tickets for select using (is_member());
create policy audits_read on audits for select using (is_member());

-- QAs may only update audits assigned to them; admins may update any.
create policy audits_update on audits for update
  using (is_admin() or assigned_qa = auth.uid())
  with check (is_admin() or assigned_qa = auth.uid());

create policy settings_read on settings for select using (is_member());
create policy settings_admin on settings for all using (is_admin()) with check (is_admin());

-- The Netlify functions use the service-role key, which bypasses RLS.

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

-- ---------- API access grants (see migrations/004_grants.sql) ----------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- ---------- Zendesk OAuth tokens (see migrations/005_zendesk_oauth.sql) ----------
create table if not exists zendesk_oauth (
  id int primary key default 1 check (id = 1),
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  refreshing_until timestamptz,
  updated_at timestamptz default now()
);
alter table zendesk_oauth enable row level security;   -- no policies = no access via the public API
revoke all on zendesk_oauth from anon, authenticated;
grant all on zendesk_oauth to service_role;

-- ---------- QA groups (see migrations/006_qa_groups.sql) ----------
alter table teams    add column if not exists qa_group text;
alter table profiles add column if not exists qa_group text;

-- ---------- "Connect to Zendesk" sign-in state (see migrations/008_oauth_connect.sql) ----------
alter table zendesk_oauth add column if not exists oauth_state text;
alter table zendesk_oauth add column if not exists oauth_state_expires timestamptz;
