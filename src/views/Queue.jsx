import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase.js';
import { AuditTable, AUDIT_SELECT, PageHeader, Empty, Loading } from '../ui.jsx';

export default function Queue({ profile, onOpen }) {
  const [rows, setRows] = useState([]);
  const [show, setShow] = useState('pending');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    supabase.from('audits').select(AUDIT_SELECT)
      .eq('assigned_qa', profile.id).in('review_status', ['pending', 'completed'])
      .order('priority_score', { ascending: false }).limit(400)
      .then(({ data }) => { setRows(data || []); setLoading(false); });
  }, [profile.id]);

  const pending = useMemo(() => rows.filter((a) => a.review_status === 'pending'), [rows]);
  const done = useMemo(() => rows.filter((a) => a.review_status === 'completed')
    .sort((a, b) => new Date(b.reviewed_at) - new Date(a.reviewed_at)), [rows]);
  const high = pending.filter((a) => a.priority === 'high').length;
  const weekAgo = Date.now() - 7 * 864e5;
  const doneWeek = done.filter((a) => new Date(a.reviewed_at).getTime() > weekAgo).length;
  const list = show === 'pending' ? pending : done;

  return (
    <section>
      <PageHeader
        title={`Hi ${profile.full_name?.split(' ')[0] || 'there'}`}
        sub="Tickets the AI flagged, or picked as a random sample, for you to check. Start at the top: the riskiest tickets come first."
        actions={pending[0] && <button className="btn primary" onClick={() => onOpen(pending[0].id)}>Start next review</button>}
      />
      <div className="kpis">
        <button className="kpi" onClick={() => setShow('pending')}><span>To review</span><b>{pending.length}</b></button>
        <button className={`kpi ${high ? 'alert' : ''}`} onClick={() => setShow('pending')}><span>High priority</span><b>{high}</b></button>
        <button className="kpi" onClick={() => setShow('completed')}><span>Completed this week</span><b>{doneWeek}</b></button>
      </div>
      <div className="tabs">
        <button className={show === 'pending' ? 'on' : ''} onClick={() => setShow('pending')}>To review ({pending.length})</button>
        <button className={show === 'completed' ? 'on' : ''} onClick={() => setShow('completed')}>Completed ({done.length})</button>
      </div>
      <div className="card flush">
        {loading ? <Loading /> : (
          <AuditTable rows={list} onOpen={onOpen} empty={
            show === 'pending'
              ? <Empty title="You're all caught up">New tickets are audited every 15 minutes. Anything that needs a person will appear here.</Empty>
              : <Empty title="No completed reviews yet">Reviews you submit will be listed here.</Empty>
          } />
        )}
      </div>
    </section>
  );
}
