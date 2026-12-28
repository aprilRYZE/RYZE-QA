import React, { useEffect, useState } from 'react';
import { supabase, callFn } from '../supabase.js';
import RosterImport from '../RosterImport.jsx';
import ZendeskConnection from '../ZendeskConnection.jsx';

export default function Settings() {
  const [teams, setTeams] = useState([]);
  const [people, setPeople] = useState([]);
  const [agents, setAgents] = useState([]);
  const [settings, setSettings] = useState({});
  const [counts, setCounts] = useState({});
  const [moves, setMoves] = useState([]);
  const [newTeam, setNewTeam] = useState('');
  const [msg, setMsg] = useState('');

  const load = async () => {
    const [t, p, a, s, kb] = await Promise.all([
      supabase.from('teams').select('*').order('name'),
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('agents').select('*').order('name'),
      supabase.from('settings').select('*'),
      supabase.from('kb_articles').select('id', { count: 'exact', head: true }),
    ]);
    const mv = await supabase.from('team_moves').select('*').order('moved_at', { ascending: false }).limit(15);
    setMoves(mv.data || []);
    setTeams(t.data || []); setPeople(p.data || []); setAgents(a.data || []);
    setSettings(Object.fromEntries((s.data || []).map((r) => [r.key, r.value])));
    const c = {};
    for (const [k, f] of [['pending_ai', (q) => q.eq('ai_status', 'pending')], ['error', (q) => q.eq('ai_status', 'error')], ['unassigned', (q) => q.eq('review_status', 'unassigned')]]) {
      const { count } = await f(supabase.from('audits').select('id', { count: 'exact', head: true })); c[k] = count;
    }
    c.kb = kb.count; setCounts(c);
  };
  useEffect(() => { load(); }, []);

  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(''), 5000); };
  const run = (name, label) => async () => {
    try { const r = await callFn(name); flash(r.started ? `${label} started — refresh in a minute.` : `${label}: ${JSON.stringify(r)}`); load(); }
    catch (e) { flash(`${label} failed: ${e.message}`); }
  };
  const addTeam = async () => { if (!newTeam.trim()) return; await supabase.from('teams').insert({ name: newTeam.trim() }); setNewTeam(''); load(); };
  const upd = (table) => async (id, patch) => {
    await supabase.from(table).update(patch).eq('id', id);
    if ('team_id' in patch) callFn('assign').catch(() => {}); // re-draw reviewers for tickets released by the move
    load();
  };
  const updProfile = upd('profiles'), updAgent = upd('agents');
  const saveSetting = async (key, value) => { await supabase.from('settings').upsert({ key, value }); load(); };
  const requeue = async () => { await supabase.from('audits').update({ ai_status: 'pending', ai_error: null }).eq('ai_status', 'error'); flash('Errored audits re-queued.'); load(); };

  const TeamSelect = ({ value, onChange }) => (
    <select value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— none —</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  );
  const pending = people.filter((p) => !p.active);
  const noTeamAgents = agents.filter((a) => !a.team_id && a.active).length;

  return (
    <section>
      <h2>Settings</h2>
      {msg && <div className="card warn">{msg}</div>}

      <ZendeskConnection />

      <div className="card">
        <h3>Pipeline</h3>
        <p className="muted small">Runs automatically every 15 minutes. Awaiting AI: {counts.pending_ai ?? '…'} · AI errors: {counts.error ?? '…'} · Unassigned reviews: {counts.unassigned ?? '…'} · Help Center articles: {counts.kb ?? '…'}</p>
        <div className="row gap wrap">
          <button className="btn primary" onClick={run('pipeline-background', 'Pipeline')}>Sync + audit now</button>
          <button className="btn" onClick={run('sync-kb-background', 'Help Center sync')}>Sync Help Center</button>
          <button className="btn" onClick={run('assign', 'Assignment')}>Re-run assignment</button>
          <button className="btn" onClick={requeue}>Retry AI errors</button>
        </div>
      </div>

      <div className="card">
        <h3>Rules</h3>
        <div className="grid4">
          {[['sample_rate', 'Random sample of clean tickets (0–1)'], ['daily_cap_per_qa', 'Max open reviews per QA'], ['batch_size', 'Tickets audited per run'], ['pass_score', 'Pass score threshold']].map(([k, label]) => (
            <label key={k}>{label}
              <input defaultValue={settings[k]} key={settings[k]} onBlur={(e) => saveSetting(k, Number(e.target.value))} />
            </label>
          ))}
          <label>Audit tickets solved since
            <input type="date" defaultValue={String(settings.audit_since || '').slice(0, 10)} key={settings.audit_since}
              onBlur={(e) => e.target.value && saveSetting('audit_since', new Date(e.target.value).toISOString())} />
          </label>
        </div>
        <label style={{ maxWidth: 420, marginTop: 12 }}>Auto-approve sign-ups from this email domain (leave empty to approve everyone by hand)
          <input placeholder="e.g. ryzesuperfoods.com" defaultValue={String(settings.auto_approve_domain || '')} key={String(settings.auto_approve_domain)}
            onBlur={(e) => saveSetting('auto_approve_domain', e.target.value.trim().toLowerCase().replace(/^@/, ''))} />
        </label>
        <p className="muted small">Changing the “since” date only affects the next fresh sync; to re-import from it, set zendesk_cursor to null in the settings table.</p>
      </div>

      {pending.length > 0 && (
        <div className="card warn">
          <h3>{pending.length} account{pending.length > 1 ? 's' : ''} waiting for approval</h3>
          {pending.map((p) => (
            <div key={p.id} className="row between" style={{ padding: '4px 0' }}>
              <span>{p.full_name} <span className="muted small">{p.email}</span></span>
              <span className="row gap">
                <select value={p.team_id || ''} onChange={(e) => updProfile(p.id, { team_id: e.target.value || null })}>
                  <option value="">Team…</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <button className="btn primary" onClick={() => updProfile(p.id, { active: true })}>Approve as QA</button>
              </span>
            </div>
          ))}
        </div>
      )}

      <RosterImport teams={teams} agents={agents} people={people} onDone={load} />

      <div className="card">
        <h3>Teams</h3>
        <div className="row gap">{teams.map((t) => <span key={t.id} className="pill">{t.name}</span>)}
          <input placeholder="New team name" value={newTeam} onChange={(e) => setNewTeam(e.target.value)} />
          <button className="btn" onClick={addTeam}>Add</button></div>
      </div>

      <div className="card flush">
        <h3 className="pad">QAs & admins <span className="muted small">people create their own account on the sign-in page; approve them above</span></h3>
        <table className="tbl"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Team</th><th>Active</th></tr></thead><tbody>
          {people.map((p) => (
            <tr key={p.id}><td>{p.full_name}</td><td>{p.email}</td>
              <td><select value={p.role} onChange={(e) => updProfile(p.id, { role: e.target.value })}><option value="qa">QA</option><option value="admin">Admin</option></select></td>
              <td><TeamSelect value={p.team_id} onChange={(v) => updProfile(p.id, { team_id: v })} /></td>
              <td><input type="checkbox" checked={p.active} onChange={(e) => updProfile(p.id, { active: e.target.checked })} /></td></tr>))}
        </tbody></table>
      </div>

      <div className="card flush">
        <h3 className="pad">Agents {noTeamAgents > 0 && <span className="pill pri-high">{noTeamAgents} without a team — their tickets can’t be assigned</span>}</h3>
        <table className="tbl"><thead><tr><th>Name</th><th>Email</th><th>Team</th><th>Audit</th></tr></thead><tbody>
          {agents.map((a) => (
            <tr key={a.id}><td>{a.name}</td><td>{a.email}</td>
              <td><TeamSelect value={a.team_id} onChange={(v) => updAgent(a.id, { team_id: v })} /></td>
              <td><input type="checkbox" checked={a.active} onChange={(e) => updAgent(a.id, { active: e.target.checked })} /></td></tr>))}
        </tbody></table>
      </div>
      {moves.length > 0 && (
        <div className="card flush">
          <h3 className="pad">Recent team moves</h3>
          <table className="tbl"><thead><tr><th>When</th><th>Who</th><th>From</th><th>To</th></tr></thead><tbody>
            {moves.map((m) => (
              <tr key={m.id}><td className="muted">{new Date(m.moved_at).toLocaleDateString()}</td>
                <td>{m.subject_name} <span className="muted small">({m.subject_type === 'qa' ? 'QA' : 'agent'})</span></td>
                <td>{teams.find((t) => t.id === m.from_team)?.name || '—'}</td><td>{teams.find((t) => t.id === m.to_team)?.name || '—'}</td></tr>))}
          </tbody></table>
        </div>
      )}
    </section>
  );
}
