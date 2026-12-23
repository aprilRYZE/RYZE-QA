import React, { useEffect, useState } from 'react';
import { supabase } from '../supabase.js';
import { CATEGORIES, RISK_FLAGS, computeTotal, criticalFail } from '../../shared/rubric.js';
import { Priority, statusLabel } from '../ui.jsx';

export default function Review({ id, profile, onBack }) {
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
  useEffect(() => { load(); }, [id]);

  if (!a || !ticket) return <p className="pad">Loading…</p>;

  const canEdit = profile.role === 'admin' || a.assigned_qa === profile.id;
  const setRes = (k, result) => setForm({ ...form, [k]: { ...form[k], result } });
  const setNote = (k, note) => setForm({ ...form, [k]: { ...form[k], note } });
  const total = computeTotal(form);
  const changed = CATEGORIES.filter((c) => a.ai_results?.[c.key]?.result !== form[c.key]?.result);

  const submit = async () => {
    setSaving(true);
    const { error } = await supabase.from('audits').update({
      review_results: form, review_total: total, review_notes: notes, review_status: 'completed',
      critical_fail: criticalFail(form), reviewed_by: profile.id, reviewed_at: new Date().toISOString(),
    }).eq('id', a.id);
    setSaving(false);
    if (error) return setMsg(error.message);
    onBack();
  };

  const reassign = async (qaId) => {
    await supabase.from('audits').update({ assigned_qa: qaId || null, assigned_at: new Date().toISOString(), review_status: qaId ? 'pending' : 'unassigned' }).eq('id', a.id);
    load();
  };

  const requeueAi = async () => {
    await supabase.from('audits').update({ ai_status: 'pending', ai_error: null }).eq('id', a.id);
    load();
  };

  return (
    <section>
      <button className="link" onClick={onBack}>← Back</button>
      <div className="row between wrap">
        <h2>Ticket #{ticket.id} <span className="muted">{ticket.subject}</span></h2>
        <div className="row gap">
          <Priority p={a.priority} /> <span className="pill">{statusLabel(a)}</span>
          {a.sampled && <span className="pill sample">random sample</span>}
          {ticket.zendesk_url && <a href={ticket.zendesk_url} target="_blank" rel="noreferrer">Open in Zendesk ↗</a>}
        </div>
      </div>
      <p className="muted">Agent: <b>{a.agents?.name}</b> · Team: {a.teams?.name || '— none —'} · CSAT: {ticket.csat || 'n/a'}
        {ticket.csat_comment ? ` ("${ticket.csat_comment}")` : ''} · Assigned QA: {a.qa?.full_name || 'unassigned'}</p>

      {a.ai_status === 'error' && (
        <div className="card warn">AI pre-audit failed: {a.ai_error} {profile.role === 'admin' && <button className="btn" onClick={requeueAi}>Retry</button>}</div>
      )}

      {a.priority_reasons?.length > 0 && (
        <div className="card warn"><b>Why this needs a human:</b>
          <ul>{a.priority_reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
          {a.risk_flags?.length > 0 && <div>{a.risk_flags.map((f) => <span key={f} className="pill flag">{RISK_FLAGS[f]}</span>)}</div>}
        </div>
      )}

      <div className="split">
        <div className="card convo">
          <h3>Conversation</h3>
          {(ticket.comments || []).map((c) => (
            <div key={c.id} className={`msg ${c.author_role === 'end-user' ? 'cust' : c.public ? 'agent' : 'note'}`}>
              <div className="small muted">
                {c.author_role === 'end-user' ? 'Customer' : c.public ? 'Agent' : 'Internal note'} · {c.author_name} · {new Date(c.created_at).toLocaleString()}
              </div>
              <div className="body">{c.body}</div>
            </div>
          ))}
          {!ticket.comments?.length && <p className="muted">Comments have not been fetched yet.</p>}
        </div>

        <div>
          {a.ai_summary && (
            <div className="card">
              <h3>AI pre-audit <span className="muted small">confidence {Math.round((a.ai_confidence || 0) * 100)}% · AI score {a.ai_total ?? '–'}</span></h3>
              <p>{a.ai_summary}</p>
              {a.ai_coaching && <p><b>Coaching:</b> {a.ai_coaching}</p>}
              {articles.length > 0 && (
                <p className="small"><b>Help Center used:</b> {articles.map((x) => (
                  <a key={x.id} href={x.html_url} target="_blank" rel="noreferrer" className="pill">{x.title}</a>))}</p>
              )}
              {a.kb_gap && <p className="small warnText">No Help Center article covers this. {a.kb_gap_note}</p>}
            </div>
          )}

          <div className="card">
            <h3>Scorecard <span className="score">{total ?? '–'}</span></h3>
            {CATEGORIES.map((c) => {
              const ai = a.ai_results?.[c.key];
              const cur = form[c.key] || {};
              return (
                <div key={c.key} className={`cat ${cur.result}`}>
                  <div className="row between">
                    <b>{c.label} <span className="muted small">{c.weight}pts{c.critical ? ' · critical' : ''}{c.auto ? ' · auto-QA' : ''}</span></b>
                    <div className="seg">
                      {['pass', 'fail', 'na'].map((r) => (
                        <button key={r} disabled={!canEdit} className={`${cur.result === r ? 'on' : ''} r-${r}`} onClick={() => setRes(c.key, r)}>
                          {r === 'na' ? 'N/A' : r}
                        </button>
                      ))}
                    </div>
                  </div>
                  {ai && (
                    <p className="small">
                      <span className="muted">AI ({ai.result}):</span> {ai.reason}
                      {ai.evidence && <em className="quote"> “{ai.evidence}”</em>}
                    </p>
                  )}
                  {canEdit && a.review_status !== 'not_required' && (
                    <input className="small" placeholder="QA note (optional)" value={cur.note || ''} onChange={(e) => setNote(c.key, e.target.value)} />
                  )}
                </div>
              );
            })}
            {canEdit && (
              <>
                <textarea rows={3} placeholder="Overall QA notes / coaching" value={notes} onChange={(e) => setNotes(e.target.value)} />
                <div className="row between">
                  <span className="muted small">{changed.length ? `Overriding AI on: ${changed.map((c) => c.label).join(', ')}` : 'Matches the AI pre-audit'}</span>
                  <button className="btn primary" disabled={saving} onClick={submit}>{a.review_status === 'completed' ? 'Update review' : 'Submit review'}</button>
                </div>
                {msg && <p className="err">{msg}</p>}
              </>
            )}
            {a.review_status === 'completed' && <p className="muted small">Reviewed {new Date(a.reviewed_at).toLocaleString()}</p>}
          </div>

          {profile.role === 'admin' && (
            <div className="card">
              <h3>Reassign</h3>
              <select value={a.assigned_qa || ''} onChange={(e) => reassign(e.target.value)}>
                <option value="">— unassigned —</option>
                {qas.map((q) => <option key={q.id} value={q.id}>{q.full_name} {q.teams?.name ? `(${q.teams.name})` : ''}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
