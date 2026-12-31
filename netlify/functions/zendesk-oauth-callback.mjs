// Zendesk redirects the browser here after the service account approves access.
// Verifies the one-time state, swaps the code for tokens, stores them server-side, then returns to the app.
import { db } from './_lib/supabase.mjs';

const back = (origin, qs) => new Response(null, { status: 302, headers: { location: `${origin}/?${qs}` } });

export default async (req) => {
  const url = new URL(req.url);
  const origin = process.env.URL || url.origin;
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const zdError = url.searchParams.get('error_description') || url.searchParams.get('error');
  if (zdError) return back(origin, `zendesk=error&msg=${encodeURIComponent(zdError)}`);
  if (!code || !state) return back(origin, 'zendesk=error&msg=' + encodeURIComponent('Missing code from Zendesk.'));

  const sb = db();
  const { data: row } = await sb.from('zendesk_oauth').select('oauth_state,oauth_state_expires').eq('id', 1).maybeSingle();
  if (!row?.oauth_state || row.oauth_state !== state || new Date(row.oauth_state_expires) < new Date()) {
    return back(origin, 'zendesk=error&msg=' + encodeURIComponent('This sign-in link expired or was not started from the app. Click Connect again.'));
  }
  await sb.from('zendesk_oauth').update({ oauth_state: null, oauth_state_expires: null }).eq('id', 1);

  const redirect_uri = `${origin}/.netlify/functions/zendesk-oauth-callback`;
  const res = await fetch(`https://${process.env.ZENDESK_SUBDOMAIN}.zendesk.com/oauth/tokens`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      client_id: process.env.ZENDESK_CLIENT_ID,
      client_secret: process.env.ZENDESK_CLIENT_SECRET,
      redirect_uri,
      scope: 'read',
      // ask for an expiring access token plus a refresh token the app can keep rotating
      expires_in: 1800,
      refresh_token_expires_in: 7776000,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    return back(origin, 'zendesk=error&msg=' + encodeURIComponent(`Zendesk refused the code (${res.status}): ${j.error_description || j.error || 'unknown error'}`));
  }
  const stamp = (s) => (s ? new Date(Date.now() + s * 1000).toISOString() : null);
  const { error } = await sb.from('zendesk_oauth').update({
    access_token: j.access_token,
    refresh_token: j.refresh_token || null,
    expires_at: stamp(j.expires_in),
    refresh_expires_at: stamp(j.refresh_token_expires_in),
    refreshing_until: null,
    updated_at: new Date().toISOString(),
  }).eq('id', 1);
  if (error) return back(origin, 'zendesk=error&msg=' + encodeURIComponent(`Could not save tokens: ${error.message}`));
  return back(origin, `zendesk=connected${j.refresh_token ? '' : '&norefresh=1'}`);
};
