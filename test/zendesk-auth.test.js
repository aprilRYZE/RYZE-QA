import test from 'node:test';
import assert from 'node:assert/strict';
import { authHeader } from '../netlify/functions/_lib/zendesk-auth.mjs';

// Minimal fake of the Supabase query builder for the single zendesk_oauth row.
function fakeSb(row) {
  const claimable = () => !row.refreshing_until || new Date(row.refreshing_until) < new Date();
  return {
    row,
    from() {
      let op = 'select', patch = null;
      const b = {
        select() { return b; },
        update(p) { op = 'update'; patch = p; return b; },
        eq() { return b; }, or() { return b; },
        async maybeSingle() {
          if (op === 'update') { if (!claimable()) return { data: null }; Object.assign(row, patch); }
          return { data: { ...row } };
        },
        async single() { return b.maybeSingle(); },
        then(res) { if (op === 'update') Object.assign(row, patch); res({ error: null }); },
      };
      return b;
    },
  };
}
const future = () => new Date(Date.now() + 3600_000).toISOString();
const past = () => new Date(Date.now() - 3600_000).toISOString();

test('fresh OAuth token is used without calling Zendesk', async () => {
  process.env.ZENDESK_SUBDOMAIN = 'ryze';
  const sb = fakeSb({ id: 1, access_token: 'A1', refresh_token: 'R1', expires_at: future() });
  globalThis.fetch = async () => { throw new Error('should not fetch'); };
  assert.equal(await authHeader({ sb }), 'Bearer A1');
});

test('expired token is refreshed and the rotated refresh token is saved', async () => {
  process.env.ZENDESK_SUBDOMAIN = 'ryze'; process.env.ZENDESK_CLIENT_ID = 'cid'; process.env.ZENDESK_CLIENT_SECRET = 'sec';
  const sb = fakeSb({ id: 1, access_token: 'A1', refresh_token: 'R1', expires_at: past() });
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ access_token: 'A2', refresh_token: 'R2', expires_in: 300 }) };
  };
  assert.equal(await authHeader({ sb }), 'Bearer A2');
  assert.equal(sent.url, 'https://ryze.zendesk.com/oauth/tokens');
  assert.equal(sent.body.refresh_token, 'R1'); assert.equal(sent.body.grant_type, 'refresh_token');
  assert.equal(sb.row.refresh_token, 'R2');           // rotated token persisted
  assert.equal(sb.row.refreshing_until, null);        // claim released
  assert.ok(new Date(sb.row.expires_at) > new Date());
});

test('failed refresh releases the claim and keeps the old refresh token', async () => {
  const sb = fakeSb({ id: 1, access_token: 'A1', refresh_token: 'R1', expires_at: past() });
  globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) });
  await assert.rejects(authHeader({ sb }), /refresh failed \(400\)/);
  assert.equal(sb.row.refresh_token, 'R1'); assert.equal(sb.row.refreshing_until, null);
});

test('forced refresh happens even if the token looks fresh', async () => {
  const sb = fakeSb({ id: 1, access_token: 'A1', refresh_token: 'R1', expires_at: future() });
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'A3', refresh_token: 'R3', expires_in: 300 }) });
  assert.equal(await authHeader({ sb, force: true }), 'Bearer A3');
});

test('non-expiring access token (no refresh token) is used as-is', async () => {
  const sb = fakeSb({ id: 1, access_token: 'FOREVER', refresh_token: null, expires_at: null });
  assert.equal(await authHeader({ sb, force: true }), 'Bearer FOREVER');
});

test('falls back to API token basic auth when OAuth is not configured', async () => {
  process.env.ZENDESK_EMAIL = 'a@b.com'; process.env.ZENDESK_API_TOKEN = 'tok';
  const sb = fakeSb({ id: 1 });
  assert.equal(await authHeader({ sb }), 'Basic ' + Buffer.from('a@b.com/token:tok').toString('base64'));
  delete process.env.ZENDESK_API_TOKEN;
  await assert.rejects(authHeader({ sb: fakeSb({ id: 1 }) }), /not connected/);
});
