import { db } from './supabase.mjs';

/**
 * Zendesk authentication.
 *  1. OAuth (preferred): tokens live in the `zendesk_oauth` table (server-side only). Access tokens are
 *     refreshed automatically; Zendesk rotates the refresh token on every use, so each new one is saved
 *     BEFORE it is used. A short "claim" stops two functions refreshing at the same moment.
 *  2. Fallback: classic email/API-token basic auth from env vars (ZENDESK_EMAIL / ZENDESK_API_TOKEN).
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usable = (row) =>
  row?.access_token && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now() + 60_000);

export async function authHeader({ force = false, sb = db() } = {}) {
  const { data: row } = await sb.from('zendesk_oauth').select('*').eq('id', 1).maybeSingle();

  if (!row?.access_token && !row?.refresh_token) {
    if (process.env.ZENDESK_API_TOKEN && process.env.ZENDESK_EMAIL) {
      return 'Basic ' + Buffer.from(`${process.env.ZENDESK_EMAIL}/token:${process.env.ZENDESK_API_TOKEN}`).toString('base64');
    }
    throw new Error('Zendesk is not connected. Add the OAuth token under Settings → Zendesk connection.');
  }
  // Non-expiring access token with no refresh token: nothing to refresh.
  if (!row.refresh_token) return 'Bearer ' + row.access_token;
  if (usable(row) && !force) return 'Bearer ' + row.access_token;
  return 'Bearer ' + (await refresh(sb, row));
}

async function refresh(sb, row) {
  const now = new Date();
  const { data: claimed } = await sb
    .from('zendesk_oauth')
    .update({ refreshing_until: new Date(Date.now() + 30_000).toISOString() })
    .eq('id', 1)
    .or(`refreshing_until.is.null,refreshing_until.lt.${now.toISOString()}`)
    .select()
    .maybeSingle();

  if (!claimed) {
    // Another invocation is refreshing right now: wait for its result.
    for (let i = 0; i < 10; i++) {
      await sleep(1500);
      const { data: r } = await sb.from('zendesk_oauth').select('*').eq('id', 1).single();
      if (usable(r) && r.access_token !== row.access_token) return r.access_token;
    }
    throw new Error('Timed out waiting for another process to refresh the Zendesk token.');
  }

  try {
    const res = await fetch(`https://${process.env.ZENDESK_SUBDOMAIN}.zendesk.com/oauth/tokens`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: claimed.refresh_token,
        client_id: process.env.ZENDESK_CLIENT_ID,
        client_secret: process.env.ZENDESK_CLIENT_SECRET,
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) {
      throw new Error(`Zendesk token refresh failed (${res.status}): ${j.error_description || j.error || 'unknown error'}`);
    }
    const stamp = (s) => (s ? new Date(Date.now() + s * 1000).toISOString() : null);
    const { error } = await sb.from('zendesk_oauth').update({
      access_token: j.access_token,
      refresh_token: j.refresh_token || claimed.refresh_token,
      expires_at: stamp(j.expires_in),
      refresh_expires_at: stamp(j.refresh_token_expires_in),
      refreshing_until: null,
      updated_at: new Date().toISOString(),
    }).eq('id', 1);
    if (error) throw new Error(`Zendesk issued new tokens but saving them failed: ${error.message}. Re-enter the refresh token in Settings.`);
    return j.access_token;
  } catch (e) {
    await sb.from('zendesk_oauth').update({ refreshing_until: null }).eq('id', 1);
    throw e;
  }
}
