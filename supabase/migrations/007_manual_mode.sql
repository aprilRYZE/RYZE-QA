-- Manual mode: skip the AI pre-audit and distribute tickets straight to QAs.
insert into settings (key, value) values ('ai_audit_enabled', 'true'), ('manual_sample_rate', '1')
on conflict (key) do nothing;
