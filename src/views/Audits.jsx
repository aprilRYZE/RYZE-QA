import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { AuditTable, AUDIT_SELECT, PageHeader, Empty, Loading, statusKey } from '../ui.jsx';

const STATUSES = [
  ['all', 'All statuses'], ['unassigned', 'Unassigned'], ['pending', 'To review'], ['completed', 'Reviewed'],
  ['not_required', 'Clean (no review)'], ['ai_pending', 'Awaiting AI'], ['error', 'AI error'],
];

export default function Audits({ onOpen }) {
  const [rows, setRows] = useState([]);
  const [f, setF] = useState({ status: 'all', priority: 'all', team: 'all', q: '' });
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.from('teams').select('*').order('name').then(({ data }) => setTeams(data || []));
    supabase.from('audits').select(AUDIT_SELECT).order('created_at', { ascending: false }).limit(500)
      .then(({ data }) => { setRows(data || []); setLoading(false); });
  }, []);

  const shown = useMemo(() => rows.filter((a) => {
    if (f.status !== 'all' && statusKey(a) !== f.status) return false;
    if (f.priority !== 'all' && a.priority !== f.priority) return false;
    if (f.team !== 'all' && a.team_id !== f.team) return false;
    if (f.q && !`${a.ticket_id} ${a.agents?.name} ${a.tickets?.subject}`.toLowerCase().includes(f.q.toLowerCase())) return false;
    return true;
  }).sort((a, b) => (b.priority_score || 0) - (a.priority_score || 0)), [rows, f]);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const filtered = f.status !== 'all' || f.priority !== 'all' || f.team !== 'all' || f.q;
  return (
    <section>
      <PageHeader title="All audits" sub="Every ticket the AI has looked at, newest and riskiest first. Click a row to open it." />
      <div className="toolbar">
        <input placeholder="Search ticket number, agent or subject" value={f.q} onChange={set('q')} aria-label="Search" />
        <select value={f.status} onChange={set('status')} aria-label="Status">{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select value={f.priority} onChange={set('priority')} aria-label="Priority">
          <option value="all">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select value={f.team} onChange={set('team')} aria-label="Team">
          <option value="all">All teams</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        {filtered && <button className="btn subtle" onClick={() => setF({ status: 'all', priority: 'all', team: 'all', q: '' })}>Clear filters</button>}
        <span className="muted small">{shown.length} of {rows.length}</span>
      </div>
      <div className="card flush">
        {loading ? <Loading /> : (
          <AuditTable rows={shown} onOpen={onOpen} empty={
            rows.length ? <Empty title="No tickets match these filters">Try clearing a filter.</Empty>
              : <Empty title="No audits yet">Open Settings → Pipeline and click “Sync + audit now” to import your first tickets.</Empty>
          } />
        )}
      </div>
    </section>
  );
}
