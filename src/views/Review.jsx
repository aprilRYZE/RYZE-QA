import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { CATEGORIES, RISK_FLAGS, computeTotal, criticalFail } from '../../shared/rubric.js';
import { Priority, Score, Avatar, Loading, statusLabel, statusKey } from '../ui.jsx';

export default function Review({ id, profile, onBack, onOpen }) {
  const [a, setA] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [articles, setArticles] = useState([]);
  const [qas, setQas] = useState([]);
  const [form, setForm] = useState({});
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const load = async () => {
    const { data: au } = await supabase.from('audits')
      .select('*, agents(name,email), teams(name), qa:profiles!audits_assigned_qa_fkey(id,full_name)').eq('id', id).single();
    const { data: t } = await supabase.from('tickets').select('*').eq('id', au.ticket_id).single();
    setA(au); setTicket(t);
    setForm(au.review_results || au.ai_results || {});
    setNotes(au.review_notes || '');
    if (au.kb_articles_used?.length) {
      const { data } = await supabase.from('kb_articles').select('id,title,html_url').in('id', au.kb_articles_used);
      setArticles(data || []);
    }
    if (profile.role === 'admin') {
      const { data } = await supabase.from('profiles').select('id,full_name,teams:team_id(name)').eq('role', 'qa').eq('active', true);
      setQas(data || []);
    }
  };
  useEffect(() => { window.scrollTo(0, 0); setA(null); load(); }, [id]);

  if (!a || !ticket) return <Loading />;

  const canEdit = profile.role === 'admin' || a.assigned_qa === profile.id;
  const setRes = (k, result) => setForm({ ...form, [k]: { ...form[k], result } });
  const setNote = (k, note) => setForm({ ...form, [k]: { ...form[k], note } });
  const total = computeTotal(form);
  const changed = CATEGORIES.filter((c) => a.ai_results?.[c.key]?.result !== form[c.key]?.result);
  const hasAi = !!a.ai_results;

  const submit = async () => {
    setSaving(true); setMsg('');
    const { error } = await supabase.from('audits').update({
      review_results: form, review_total: total, review_notes: notes, review_status: 'completed',
      critical_fail: criticalFail(form), reviewed_by: profile.id, reviewed_at: new Date().toISOString(),
    }).eq('id', a.id);
    if (error) { setSaving(false); return setMsg(error.message); }
    // go straight to the next ticket in this QA's queue (highest priority first)
    const { data: next } = await supabase.from('audits').select('id')
      .eq('assigned_qa', profile.id).eq('review_status', 'pending').neq('id', a.id)
      .order('priority_score', { ascending: false }).limit(1);
    setSaving(false);
    next?.[0] ? onOpen(next[0].id) : onBack();
  };

  const reassign = async (qaId) => {
    await supabase.from('audits').update({ assigned_qa: qaId || null, assigned_at: new Date().toISOString(), review_status: qaId ? 'pending' : 'unassigned' }).eq('id', a.id);
    load();
  };
  const requeueAi = async () => { await supabase.from('audits').update({ ai_status: 'pending', ai_error: null }).eq('id', a.id); load(); };

  return (
    <section>
      <button className="back" onClick={onBack}>← Back to list</button>
      <div className="page-head">
        <div>
          <h2>Ticket #{ticket.id}</h2>
          <p style={{ color: 'var(--text)', fontWeight: 600 }}>{ticket.subject}</p>
          <p className="small">
            Agent <b>{a.agents?.name}</b> · {a.teams?.name || 'No team'} · Customer rating: <b>{ticket.csat === 'bad' ? 'Unhappy' : ticket.csat === 'good' ? 'Happy' : 'None'}</b>
            {ticket.csat_comment ? ` – “${ticket.csat_comment}”` : ''} · Reviewer: {a.qa?.full_name || 'unassigned'}
          </p>
        </div>
        <div className="row gap">
          <Priority p={a.priority} /><span className={`status ${statusKey(a)}`}>{statusLabel(a)}</span>
          {a.sampled && <span className="pill sample">random sample</span>}
          {ticket.zendesk_url && <a className="btn" href={ticket.zendesk_url} target="_blank" rel="noreferrer">Open in Zendesk ↗</a>}
        </div>
      </div>

      {a.ai_status === 'error' && (
        <div className="card warn"><b>The AI pre-audit failed.</b> {a.ai_error} {profile.role === 'admin' && <button className="btn" onClick={requeueAi}>Retry</button>}</div>
      )}
      {a.priority_reasons?.length > 0 && (
        <div className="card warn"><b>Why this needs a human</b>
          <ul>{a.priority_reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {a.risk_flags?.length > 0 && <div style={{ marginTop: 8 }}>{a.risk_flags.map((f) => <span key={f} className="pill flag">{RISK_FLAGS[f]}</span>)}</div>}
        </div>
      )}

      <div className="split">
        <div className="card convo">
          <h3>Conversation</h3>
          {(ticket.comments || []).map((c) => (
            <div key={c.id} className={`msg ${c.author_role === 'end-user' ? '' : c.public ? 'agent' : 'note'}`}>
              <div className="row between small muted">
                <span className="row" style={{ gap: 8 }}><Avatar name={c.author_name} />
                  <b style={{ color: 'var(--text)' }}>{c.author_role === 'end-user' ? 'Customer' : c.public ? 'Agent' : 'Internal note'}</b> {c.author_name}</span>
                <span>{new Date(c.created_at).toLocaleString()}</span>
              </div>
              <div className="body">{c.body}</div>
            </div>
          ))}
          {!ticket.comments?.length && <p className="muted">The conversation hasn’t been fetched yet.</p>}
        </div>

        <div className="sticky">
          {a.ai_summary && (
            <div className="card">
              <div className="scorebox"><h3 style={{ margin: 0 }}>AI pre-audit</h3><span className="muted small">confidence {Math.round((a.ai_confidence || 0) * 100)}%</span></div>
              <p style={{ margin: '8px 0' }}>{a.ai_summary}</p>
              {a.ai_coaching && <div className="callout"><b>Coaching tip:</b> {a.ai_coaching}</div>}
              {articles.length > 0 && <p className="small"><b>Help Center articles used:</b><br />{articles.map((x) => <a key={x.id} href={x.html_url} target="_blank" rel="noreferrer" className="pill">{x.title}</a>)}</p>}
              {a.kb_gap && <p className="small warnText">No Help Center article covers this topic. {a.kb_gap_note}</p>}
            </div>
          )}

          <div className="card">
            <div className="scorebox"><h3 style={{ margin: 0 }}>Scorecard</h3><Score value={total} big /></div>
            {canEdit && hasAi && (
              <button className="btn subtle" style={{ marginBottom: 6 }} onClick={() => setForm({ ...a.ai_results })}>Reset to AI scores</button>
            )}
            {CATEGORIES.map((c) => {
              const ai = a.ai_results?.[c.key];
              const cur = form[c.key] || {};
              return (
                <div key={c.key} className={`cat ${cur.result || ''}`}>
                  <div className="row between">
                    <b>{c.label} <span className="muted small" style={{ fontWeight: 400 }}>{c.weight} pts{c.critical ? ' · critical' : ''}{c.auto ? ' · auto' : ''}</span></b>
                    <div className="seg" role="group" aria-label={c.label}>
                      {['pass', 'fail', 'na'].map((r) => (
                        <button key={r} disabled={!canEdit} className={`${cur.result === r ? 'on' : ''} ${r}`} onClick={() => setRes(c.key, r)}>{r === 'na' ? 'N/A' : r}</button>
                      ))}
                    </div>
                  </div>
                  {ai && (ai.result === 'fail' || ai.reason) && (
                    <p className="small"><span className="muted">AI says {ai.result}:</span> {ai.reason}
                      {ai.evidence && <em className="quote"> “{ai.evidence}”</em>}</p>
                  )}
                  {canEdit && <input className="small" placeholder="Add a note (optional)" value={cur.note || ''} onChange={(e) => setNote(c.key, e.target.value)} />}
                </div>
              );
            })}
            {canEdit ? (
              <>
                <textarea rows={3} placeholder="Overall feedback or coaching for the agent (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
                <div className="row between">
                  <span className="muted small">{changed.length ? `You changed: ${changed.map((c) => c.label).join(', ')}` : hasAi ? 'Matches the AI pre-audit' : ''}</span>
                  <button className="btn primary" disabled={saving} onClick={submit}>{a.review_status === 'completed' ? 'Update review' : 'Submit & next'}</button>
                </div>
                {msg && <p className="err">{msg}</p>}
              </>
            ) : <p className="muted small">Only the assigned reviewer or an admin can change this scorecard.</p>}
            {a.review_status === 'completed' && <p className="muted small">Reviewed {new Date(a.reviewed_at).toLocaleString()}</p>}
          </div>

          {profile.role === 'admin' && (
            <div className="card">
              <h3>Reassign reviewer</h3>
              <select value={a.assigned_qa || ''} onChange={(e) => reassign(e.target.value)} style={{ width: '100%' }}>
                <option value="">Unassigned</option>
                {qas.map((q) => <option key={q.id} value={q.id}>{q.full_name} {q.teams?.name ? `(${q.teams.name})` : ''}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
