-- Server-side storage for the Zendesk OAuth tokens. Browsers can never read this table.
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
