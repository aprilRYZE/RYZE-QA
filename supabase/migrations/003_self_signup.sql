-- Run once in the Supabase SQL editor if you already ran schema.sql before self-signup was added.
insert into settings (key, value) values ('auto_approve_domain', '""') on conflict (key) do nothing;

drop policy if exists profiles_self_read on profiles;
create policy profiles_self_read on profiles for select using (id = auth.uid());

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

