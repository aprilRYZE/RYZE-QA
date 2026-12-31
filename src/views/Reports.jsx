import React, { useEffect, useMemo, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, LineChart, Line, Cell } from 'recharts';
import { supabase } from '../supabase.js';
import { CATEGORIES } from '../../shared/rubric.js';
import { AuditTable, AUDIT_SELECT, finalResults, finalScore, PageHeader, Empty, Loading } from '../ui.jsx';

const weekStart = (d) => {
  const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - x.getDay());
  return x.toISOString().slice(0, 10);
};
const avg = (xs) => (xs.length ? Math.round((xs.reduce((s, v) => s + v, 0) / xs.length) * 10) / 10 : null);
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

export default function Reports({ onOpen }) {
  const [days, setDays] = useState(30);
  const [team, setTeam] = useState('all');
  const [teams, setTeams] = useState([]);
  const [rows, setRows] = useState([]);
  const [kb, setKb] = useState({});
  const [loading, setLoading] = useState(true);
  const [drill, setDrill] = useState(null); // {label, test}

  useEffect(() => {
    supabase.from('teams').select('*').order('name').then(({ data }) => setTeams(data || []));
    supabase.from('kb_articles').select('id,title,html_url').then(({ data }) => setKb(Object.fromEntries((data || []).map((a) => [a.id, a]))));
  }, []);

  useEffect(() => {
    setLoading(true); setDrill(null);
    const since = new Date(Date.now() - days * 864e5).toISOString();
    let q = supabase.from('audits').select(AUDIT_SELECT).eq('ai_status', 'done').or('ai_results.not.is.null,review_results.not.is.null')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(5000);
    if (team !== 'all') q = q.eq('team_id', team);
    q.then(({ data }) => { setRows(data || []); setLoading(false); });
  }, [days, team]);

  const m = useMemo(() => {
    const n = rows.length;
    const scores = rows.map(finalScore).filter((s) => s != null);
    const crit = rows.filter((a) => a.critical_fail);

    const cat = CATEGORIES.map((c) => {
      let pass = 0, fail = 0;
      for (const a of rows) {
        const r = finalResults(a)[c.key]?.result;
        if (r === 'pass') pass++; else if (r === 'fail') fail++;
      }
      return { key: c.key, name: c.label, fails: fail, rate: pct(fail, pass + fail) };
    });

    const weeks = {};
    for (const a of rows) {
      const s = finalScore(a); if (s == null) continue;
      (weeks[weekStart(a.tickets?.solved_at || a.created_at)] ||= []).push(s);
    }
    const trend = Object.keys(weeks).sort().map((w) => ({ week: w.slice(5), score: avg(weeks[w]), n: weeks[w].length }));

    const agents = {};
    for (const a of rows) {
      const id = a.agent_id || 'x';
      const g = (agents[id] ||= { id, name: a.agents?.name || 'Unknown', n: 0, scores: [], fails: {}, crit: 0 });
      g.n++; const s = finalScore(a); if (s != null) g.scores.push(s);
      if (a.critical_fail) g.crit++;
      for (const c of CATEGORIES) if (finalResults(a)[c.key]?.result === 'fail') g.fails[c.key] = (g.fails[c.key] || 0) + 1;
    }
    const agentRows = Object.values(agents).map((g) => ({ ...g, avg: avg(g.scores) })).sort((x, y) => (x.avg ?? 101) - (y.avg ?? 101));

    const tags = {};
    for (const a of rows) for (const t of a.issue_tags || []) {
      const g = (tags[t] ||= { tag: t, n: 0, scores: [] }); g.n++; const s = finalScore(a); if (s != null) g.scores.push(s);
    }
    const tagRows = Object.values(tags).map((g) => ({ ...g, avg: avg(g.scores) })).sort((x, y) => y.n - x.n).slice(0, 12);

    const gaps = {};
    for (const a of rows) if (a.kb_gap) {
      const k = (a.kb_gap_note || 'Unspecified topic').trim().toLowerCase().slice(0, 90);
      (gaps[k] ||= { note: a.kb_gap_note || 'Unspecified topic', n: 0, key: k }).n++;
    }
    const gapRows = Object.values(gaps).sort((x, y) => y.n - x.n).slice(0, 8);

    const art = {};
    for (const a of rows) {
      const bad = CATEGORIES.some((c) => finalResults(a)[c.key]?.result === 'fail');
      if (bad) for (const id of a.kb_articles_used || []) art[id] = (art[id] || 0) + 1;
    }
    const artRows = Object.entries(art).map(([id, c]) => ({ id: Number(id), n: c })).sort((x, y) => y.n - x.n).slice(0, 8);

    const reviewed = rows.filter((a) => a.review_status === 'completed' && a.review_results && a.ai_results);
    let agree = 0, tot = 0;
    for (const a of reviewed) for (const c of CATEGORIES) {
      const ai = a.ai_results[c.key]?.result, qa = a.review_results[c.key]?.result;
      if (ai && qa) { tot++; if (ai === qa) agree++; }
    }

    return {
      n, avg: avg(scores), critRate: pct(crit.length, n),
      manualRate: pct(rows.filter((a) => a.needs_manual).length, n),
      reviewed: reviewed.length, agreement: tot ? pct(agree, tot) : null,
      cat, trend, agentRows, tagRows, gapRows, artRows,
    };
  }, [rows]);

  const drillRows = useMemo(() => (drill ? rows.filter(drill.test) : []), [drill, rows]);
  const go = (label, test) => { setDrill({ label, test }); setTimeout(() => document.getElementById('drill')?.scrollIntoView({ behavior: 'smooth' }), 50); };

  return (
    <section>
      <PageHeader
        title="Reports"
        sub="See where quality is slipping and why. Click any bar, theme or agent to open the tickets behind it."
        actions={<>
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
            <option value="all">All teams</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <div className="seg">{[7, 30, 90].map((d) => <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>Last {d} days</button>)}</div>
        </>}
      />
      {loading ? <Loading /> : !m.n ? <div className="card"><Empty title="No audited tickets in this period">Try a longer date range, or run the pipeline from Settings.</Empty></div> : (
        <>
          <div className="kpis">
            <div className="kpi"><span>Audited</span><b>{m.n}</b></div>
            <div className="kpi"><span>Avg score</span><b>{m.avg ?? '–'}</b></div>
            <div className="kpi click" onClick={() => go('Critical fails', (a) => a.critical_fail)}><span>Critical fail rate</span><b>{m.critRate}%</b></div>
            <div className="kpi click" onClick={() => go('Flagged for manual review', (a) => a.needs_manual)}><span>Flagged for QA</span><b>{m.manualRate}%</b></div>
            <div className="kpi"><span>AI and QA agree</span><b>{m.agreement == null ? '–' : `${m.agreement}%`}</b><small>{m.reviewed} reviewed</small></div>
          </div>

          <div className="grid2">
            <div className="card">
              <h3>Where we’re failing <span className="muted small">share of tickets that failed each category</span></h3>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={m.cat} layout="vertical" margin={{ left: 0, right: 16 }}>
                  <CartesianGrid horizontal={false} stroke="#eeccba" strokeOpacity={0.5} />
                  <XAxis type="number" unit="%" domain={[0, 100]} />
                  <YAxis type="category" dataKey="name" width={175} tick={{ fontSize: 13 }} />
                  <Tooltip formatter={(v, _n, p) => [`${v}% (${p.payload.fails} tickets)`, 'Fail rate']} />
                  <Bar dataKey="rate" cursor="pointer" onClick={(d) => go(`Failed: ${d.name}`, (a) => finalResults(a)[d.key]?.result === 'fail')}>
                    {m.cat.map((c) => <Cell key={c.key} fill={c.rate > 25 ? '#c0362c' : c.rate > 10 ? '#d9930d' : '#16803c'} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="card">
              <h3>Weekly average score</h3>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={m.trend}>
                  <CartesianGrid stroke="#eeccba" strokeOpacity={0.5} /><XAxis dataKey="week" /><YAxis domain={[0, 100]} />
                  <Tooltip formatter={(v, _n, p) => [`${v} (${p.payload.n} tickets)`, 'Avg score']} />
                  <Line type="monotone" dataKey="score" stroke="#ca5839" strokeWidth={2} dot />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid2">
            <div className="card">
              <h3>Recurring issues <span className="muted small">AI-tagged themes</span></h3>
              {m.tagRows.length === 0 ? <p className="muted">No issue tags yet.</p> : (
                <table className="tbl"><thead><tr><th>Theme</th><th>Tickets</th><th>Avg score</th></tr></thead><tbody>
                  {m.tagRows.map((t) => (
                    <tr key={t.tag} className="click" onClick={() => go(`Issue: ${t.tag}`, (a) => a.issue_tags?.includes(t.tag))}>
                      <td>{t.tag.replace(/_/g, ' ')}</td><td>{t.n}</td><td>{t.avg ?? '–'}</td></tr>))}
                </tbody></table>
              )}
            </div>
            <div className="card">
              <h3>Help Center opportunities</h3>
              <p className="small muted">Topics customers raised that no article covers:</p>
              {m.gapRows.length === 0 ? <p className="muted">None detected.</p> : (
                <table className="tbl"><tbody>
                  {m.gapRows.map((g) => (
                    <tr key={g.key} className="click" onClick={() => go(`KB gap: ${g.note}`, (a) => a.kb_gap && (a.kb_gap_note || 'Unspecified topic').trim().toLowerCase().slice(0, 90) === g.key)}>
                      <td>{g.note}</td><td>{g.n}</td></tr>))}
                </tbody></table>
              )}
              <p className="small muted" style={{ marginTop: 12 }}>Articles most often involved in failed tickets (may be unclear or misapplied):</p>
              {m.artRows.length === 0 ? <p className="muted">None.</p> : (
                <table className="tbl"><tbody>
                  {m.artRows.map((r) => (
                    <tr key={r.id} className="click" onClick={() => go(`Article: ${kb[r.id]?.title || r.id}`, (a) => a.kb_articles_used?.includes(r.id) && CATEGORIES.some((c) => finalResults(a)[c.key]?.result === 'fail'))}>
                      <td>{kb[r.id]?.title || `Article ${r.id}`}</td><td>{r.n}</td></tr>))}
                </tbody></table>
              )}
            </div>
          </div>

          <div className="card flush">
            <h3 className="pad">Agent breakdown <span className="muted small">lowest scores first · click a row</span></h3>
            <table className="tbl"><thead><tr>
              <th>Agent</th><th>Tickets</th><th>Avg</th><th>Crit.</th>
              {CATEGORIES.map((c) => <th key={c.key} title={c.label}>{c.label.split(' ')[0]}</th>)}
            </tr></thead><tbody>
              {m.agentRows.map((g) => (
                <tr key={g.id} className="click" onClick={() => go(`Agent: ${g.name}`, (a) => (a.agent_id || 'x') === g.id)}>
                  <td><b>{g.name}</b></td><td>{g.n}</td><td>{g.avg ?? '–'}</td><td>{g.crit || ''}</td>
                  {CATEGORIES.map((c) => {
                    const f = g.fails[c.key] || 0; const r = pct(f, g.n);
                    return <td key={c.key} className={r >= 30 ? 'heat3' : r >= 15 ? 'heat2' : f ? 'heat1' : ''}>{f || ''}</td>;
                  })}
                </tr>))}
            </tbody></table>
          </div>

          {drill && (
            <div className="card flush" id="drill">
              <div className="row between pad">
                <h3>Deep dive — {drill.label} <span className="muted small">{drillRows.length} tickets</span></h3>
                <button className="link" onClick={() => setDrill(null)}>Close</button>
              </div>
              <AuditTable rows={[...drillRows].sort((a, b) => (finalScore(a) ?? 101) - (finalScore(b) ?? 101))} onOpen={onOpen} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
