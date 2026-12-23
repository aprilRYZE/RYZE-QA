import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { AuditTable, AUDIT_SELECT } from '../ui.jsx';

export default function Queue({ profile, onOpen }) {
  const [rows, setRows] = useState([]);
  const [show, setShow] = useState('pending');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    supabase.from('audits').select(AUDIT_SELECT)
      .eq('assigned_qa', profile.id).eq('review_status', show)
      .order(show === 'pending' ? 'priority_score' : 'reviewed_at', { ascending: false })
      .limit(200)
      .then(({ data }) => { setRows(data || []); setLoading(false); });
  }, [profile.id, show]);

  return (
    <section>
      <div className="row between">
        <h2>My reviews</h2>
        <div className="seg">
          <button className={show === 'pending' ? 'on' : ''} onClick={() => setShow('pending')}>To review</button>
          <button className={show === 'completed' ? 'on' : ''} onClick={() => setShow('completed')}>Completed</button>
        </div>
      </div>
      <p className="muted">Highest-risk tickets are listed first. The AI pre-audit is shown on each ticket; confirm or override it.</p>
      <div className="card flush">
        {loading ? <p className="pad">Loading…</p> : (
          <AuditTable rows={rows} onOpen={onOpen} empty={show === 'pending' ? 'No reviews assigned to you right now.' : 'No completed reviews yet.'} />
        )}
      </div>
    </section>
  );
}
