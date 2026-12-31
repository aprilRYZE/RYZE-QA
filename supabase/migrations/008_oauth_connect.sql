-- One-time "Connect to Zendesk" sign-in: remembers the anti-forgery state between the redirect and the callback.
alter table zendesk_oauth add column if not exists oauth_state text;
alter table zendesk_oauth add column if not exists oauth_state_expires timestamptz;
