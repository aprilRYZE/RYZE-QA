import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { AuditTable, AUDIT_SELECT } from '../ui.jsx';

export default function Audits({ onOpen }) {
  const [rows, setRows] = useState([]);
  const [f, setF] = useState({ status: 'all', priority: 'all', team: 'all', q: '' });
  const [teams, setTeams] = useState([]);

  useEffect(() => {
    supabase.from('teams').select('*').order('name').then(({ data }) => setTeams(data || []));
    supabase.from('audits').select(AUDIT_SELECT).order('created_at', { ascending: false }).limit(500)
      .then(({ data }) => setRows(data || []));
  }, []);

  const shown = useMemo(() => rows.filter((a) => {
    if (f.status !== 'all') {
      if (f.status === 'ai_pending' ? a.ai_status !== 'pending' : f.status === 'ai_error' ? a.ai_status !== 'error' : a.review_status !== f.status || a.ai_status !== 'done') return false;
    }
    if (f.priority !== 'all' && a.priority !== f.priority) return false;
    if (f.team !== 'all' && a.team_id !== f.team) return false;
    if (f.q && !`${a.ticket_id} ${a.agents?.name} ${a.tickets?.subject}`.toLowerCase().includes(f.q.toLowerCase())) return false;
    return true;
  }).sort((a, b) => (b.priority_score || 0) - (a.priority_score || 0)), [rows, f]);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <section>
      <h2>All audits</h2>
      <div className="row gap">
        <input placeholder="Search ticket, agent, subject…" value={f.q} onChange={set('q')} />
        <select value={f.status} onChange={set('status')}>
          <option value="all">All statuses</option>
          <option value="unassigned">Unassigned</option>
          <option value="pending">To review</option>
          <option value="completed">Reviewed</option>
          <option value="not_required">Clean (no review)</option>
          <option value="ai_pending">Awaiting AI</option>
          <option value="ai_error">AI error</option>
        </select>
        <select value={f.priority} onChange={set('priority')}>
          <option value="all">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select value={f.team} onChange={set('team')}>
          <option value="all">All teams</option>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <span className="muted">{shown.length} of {rows.length}</span>
      </div>
      <div className="card flush"><AuditTable rows={shown} onOpen={onOpen} /></div>
    </section>
  );
}
