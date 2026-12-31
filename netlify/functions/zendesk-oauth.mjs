// Admin-only: save / inspect / test the Zendesk OAuth connection. Tokens never go back to the browser.
import { db, requireAdmin, json } from './_lib/supabase.mjs';
import { zd } from './_lib/zendesk.mjs';

export default async (req) => {
  const sb = db();
  if (!(await requireAdmin(req, sb))) return json({ error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => ({}));

  if (body.action === 'save') {
    const refresh = String(body.refresh_token || '').trim();
    const access = String(body.access_token || '').trim();
    if (!refresh && !access) return json({ error: 'Provide a refresh token, or an access token.' }, 400);
    if (refresh && (!process.env.ZENDESK_CLIENT_ID || !process.env.ZENDESK_CLIENT_SECRET)) {
      return json({ error: 'Set ZENDESK_CLIENT_ID and ZENDESK_CLIENT_SECRET in Netlify first (needed to refresh the token).' }, 400);
    }
    const expires = Number(body.expires_in) || null;
    const { error } = await sb.from('zendesk_oauth').upsert({
      id: 1,
      access_token: access || null,
      refresh_token: refresh || null,
      // no access token supplied => expire immediately so the first call refreshes it
      expires_at: access ? (expires ? new Date(Date.now() + expires * 1000).toISOString() : null) : new Date(0).toISOString(),
      refresh_expires_at: null,
      refreshing_until: null,
      updated_at: new Date().toISOString(),
    });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === 'authorize_url') {
    if (!process.env.ZENDESK_CLIENT_ID || !process.env.ZENDESK_CLIENT_SECRET || !process.env.ZENDESK_SUBDOMAIN) {
      return json({ error: 'Set ZENDESK_SUBDOMAIN, ZENDESK_CLIENT_ID and ZENDESK_CLIENT_SECRET in Netlify and redeploy first.' }, 400);
    }
    const origin = process.env.URL || String(body.origin || '').replace(/\/$/, '');
    const state = crypto.randomUUID() + crypto.randomUUID();
    const { error } = await sb.from('zendesk_oauth').upsert({
      id: 1, oauth_state: state, oauth_state_expires: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    if (error) return json({ error: error.message + ' (did you run migration 008_oauth_connect.sql?)' }, 500);
    const redirect_uri = `${origin}/.netlify/functions/zendesk-oauth-callback`;
    const q = new URLSearchParams({
      response_type: 'code', client_id: process.env.ZENDESK_CLIENT_ID, redirect_uri, scope: 'read', state,
    });
    return json({ url: `https://${process.env.ZENDESK_SUBDOMAIN}.zendesk.com/oauth/authorizations/new?${q}`, redirect_uri });
  }

  if (body.action === 'clear') {
    const { error } = await sb.from('zendesk_oauth').delete().eq('id', 1);
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  if (body.action === 'status') {
    const { data: r } = await sb.from('zendesk_oauth').select('access_token,refresh_token,expires_at,updated_at').eq('id', 1).maybeSingle();
    const mode = r?.refresh_token || r?.access_token ? 'oauth' : process.env.ZENDESK_API_TOKEN ? 'api_token' : 'none';
    return json({
      mode, has_refresh_token: !!r?.refresh_token, expires_at: r?.expires_at || null, updated_at: r?.updated_at || null,
      env: { subdomain: !!process.env.ZENDESK_SUBDOMAIN, email: !!process.env.ZENDESK_EMAIL, token: !!process.env.ZENDESK_API_TOKEN, email_value: process.env.ZENDESK_EMAIL || null },
      client_configured: !!(process.env.ZENDESK_CLIENT_ID && process.env.ZENDESK_CLIENT_SECRET), subdomain: process.env.ZENDESK_SUBDOMAIN || null,
    });
  }

  if (body.action === 'test') {
    const checks = [];
    const run = async (name, fn) => {
      try { checks.push({ name, ok: true, detail: await fn() }); }
      catch (e) { checks.push({ name, ok: false, detail: String(e.message || e).slice(0, 300) }); }
    };
    await run('Sign in as the service account', async () => {
      const { user } = await zd('/api/v2/users/me.json');
      return `${user.name} (${user.email}) – role: ${user.role}${user.custom_role_id ? ' (custom role)' : ''}`;
    });
    await run('Incremental ticket export', async () => {
      const r = await zd(`/api/v2/incremental/tickets/cursor.json?start_time=${Math.floor(Date.now() / 1000) - 3600}`);
      return `OK (${(r.tickets || []).length} tickets in the last hour)`;
    });
    await run('Ticket comments', async () => {
      const r = await zd('/api/v2/tickets.json?per_page=1');
      const id = r.tickets?.[0]?.id;
      if (!id) return 'OK (no tickets to test with)';
      await zd(`/api/v2/tickets/${id}/comments.json`);
      return 'OK';
    });
    await run('Help Center articles', async () => {
      const r = await zd(`/api/v2/help_center/${process.env.ZENDESK_HC_LOCALE || 'en-us'}/articles.json?per_page=1`);
      return `OK (${r.count ?? '?'} articles)`;
    });
    return json({ checks });
  }

  return json({ error: 'unknown action' }, 400);
};
