import React, { useEffect, useState } from 'react';
import { callFn } from './supabase.js';

export default function ZendeskConnection() {
  const [status, setStatus] = useState(null);
  const [refresh, setRefresh] = useState('');
  const [access, setAccess] = useState('');
  const [msg, setMsg] = useState('');
  const [checks, setChecks] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => callFn('zendesk-oauth', { action: 'status' }).then(setStatus).catch((e) => setMsg(e.message));
  useEffect(() => {
    load();
    const q = new URLSearchParams(window.location.search);
    if (q.get('zendesk') === 'connected') setMsg(q.get('norefresh') ? 'Connected, but Zendesk gave no refresh token, so it will stop working when the access token expires. Ask IT to enable refresh tokens for the client.' : 'Connected to Zendesk. Click “Test connection” to confirm.');
    if (q.get('zendesk') === 'error') setMsg(`Zendesk sign-in failed: ${q.get('msg') || 'unknown error'}`);
    if (q.get('zendesk')) window.history.replaceState({}, '', window.location.pathname);
  }, []);
  const connect = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await callFn('zendesk-oauth', { action: 'authorize_url', origin: window.location.origin });
      setMsg(`Redirecting to Zendesk. Sign in as the service account and click Allow. (Callback address: ${r.redirect_uri})`);
      window.location.href = r.url;
    } catch (e) { setMsg(e.message); setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setMsg('');
    try {
      await callFn('zendesk-oauth', { action: 'save', refresh_token: refresh, access_token: access });
      setRefresh(''); setAccess(''); setMsg('Saved. Run “Test connection” to confirm.'); load();
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const clear = async () => {
    if (!window.confirm('Remove the saved OAuth token? The app will fall back to the email + API token in Netlify, if set.')) return;
    setBusy(true); setMsg(''); setChecks(null);
    try { await callFn('zendesk-oauth', { action: 'clear' }); setMsg('Saved token removed.'); load(); }
    catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true); setChecks(null); setMsg('');
    try { setChecks((await callFn('zendesk-oauth', { action: 'test' })).checks); load(); }
    catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  const label = { oauth: 'OAuth (read-only token)', api_token: 'API token (email + token)', none: 'Not connected' }[status?.mode] || '…';
  return (
    <div className="card">
      <h3>Zendesk connection</h3>
      <p className="muted small">
        Site: <b>{status?.subdomain || '—'}.zendesk.com</b> · Method: <b>{label}</b>
        {status?.mode === 'api_token' && status.env?.email_value && <> · signed in as <b>{status.env.email_value}</b></>}
        {status?.expires_at && <> · Access token expires {new Date(status.expires_at).toLocaleString()} (refreshed automatically)</>}
        {status?.mode === 'oauth' && !status.client_configured && <> · <span className="warnText">ZENDESK_CLIENT_ID / ZENDESK_CLIENT_SECRET are not set in Netlify</span></>}
      </p>
      {status?.mode === 'none' && (
        <div className="card warn">
          <b>The app can’t see your Zendesk login yet.</b> In Netlify → Site configuration → Environment variables, make sure these exist:
          <ul>
            <li>{status.env?.subdomain ? '✓' : '✗'} ZENDESK_SUBDOMAIN</li>
            <li>{status.env?.email ? '✓' : '✗'} ZENDESK_EMAIL</li>
            <li>{status.env?.token ? '✓' : '✗'} ZENDESK_API_TOKEN</li>
          </ul>
          Names must match exactly, and the variable’s scope must include <b>Functions</b>. After adding them, click Deploys → Trigger deploy → Deploy site, then reload this page.
        </div>
      )}
      <div className="card" style={{ marginBottom: 12 }}>
        <b>Connect with Zendesk sign-in</b>
        <p className="muted small" style={{ margin: '4px 0 8px' }}>
          Easiest way to get a working token: sign in once as the service account and the app stores and refreshes the token itself.
          Needs ZENDESK_CLIENT_ID and ZENDESK_CLIENT_SECRET in Netlify, and IT must have added this redirect URL to the OAuth client:
          <br /><code>{window.location.origin}/.netlify/functions/zendesk-oauth-callback</code>
        </p>
        <button className="btn primary" disabled={busy} onClick={connect}>Connect to Zendesk</button>
      </div>
      <p className="muted small" style={{ margin: '0 0 6px' }}>Or paste a token IT gave you:</p>
      <div className="grid4">
        <label>OAuth refresh token
          <input type="password" autoComplete="off" value={refresh} onChange={(e) => setRefresh(e.target.value)} placeholder="paste to replace the saved one" />
        </label>
        <label>Access token (optional)
          <input type="password" autoComplete="off" value={access} onChange={(e) => setAccess(e.target.value)} placeholder="only if you were given one" />
        </label>
      </div>
      <div className="row gap" style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={busy || (!refresh && !access)} onClick={save}>Save token</button>
        <button className="btn" disabled={busy} onClick={test}>Test connection</button>
        {status?.mode === 'oauth' && <button className="btn subtle" disabled={busy} onClick={clear}>Remove saved token</button>}
      </div>
      <p className="muted small">Tokens are stored on the server only and are never shown again. Pasting a new refresh token replaces the old one.</p>
      {msg && <p className="small">{msg}</p>}
      {checks && (
        <table className="tbl"><tbody>
          {checks.map((c) => (
            <tr key={c.name}><td>{c.ok ? '✅' : '❌'} {c.name}</td><td className={c.ok ? 'muted' : 'err'}>{c.detail}</td></tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}
