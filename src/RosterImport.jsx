import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { supabase, callFn } from './supabase.js';

const norm = (s) => String(s ?? '').trim();
const nn = (s) => norm(s).replace(/\[.*?\]|\(.*?\)/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
const pick = (row, ...names) => {
  const key = Object.keys(row).find((k) => names.includes(k.trim().toLowerCase()));
  return key ? norm(row[key]) : '';
};

/** Excel / CSV roster import. Columns: Name, Email, Role (Agent | QA), Team, QA Group.
 *  QA Group on an agent row = the QA group that reviews that team; on a QA row = the group the QA belongs to. */
export default function RosterImport({ teams, agents, people, onDone }) {
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const fileRef = useRef();
  const teamName = (id) => teams.find((t) => t.id === id)?.name || '— none —';

  const exportCurrent = () => {
    const rows = [
      ...agents.map((a) => ({ Name: a.name, Email: a.email, Role: 'Agent', Team: teams.find((t) => t.id === a.team_id)?.name || '', 'QA Group': teams.find((t) => t.id === a.team_id)?.qa_group || '' })),
      ...people.filter((p) => p.role === 'qa').map((p) => ({ Name: p.full_name, Email: p.email, Role: 'QA', Team: teams.find((t) => t.id === p.team_id)?.name || '', 'QA Group': p.qa_group || '' })),
    ];
    if (!rows.length) rows.push({ Name: 'Jane Doe', Email: 'jane@ryzesuperfoods.com', Role: 'Agent', Team: 'Tier 1' });
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 26 }, { wch: 34 }, { wch: 10 }, { wch: 24 }, { wch: 22 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Roster');
    XLSX.writeFile(wb, 'ryze-qa-roster.xlsx');
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult('');
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    const items = [];
    for (const r of rows) {
      const name = pick(r, 'name', 'full name', 'agent');
      const email = pick(r, 'email', 'e-mail').toLowerCase();
      const roleRaw = pick(r, 'role', 'type').toLowerCase();
      const role = roleRaw.startsWith('qa') || roleRaw.includes('quality') ? 'qa' : 'agent';
      const team = pick(r, 'team');
      const qaGroup = pick(r, 'qa group', 'qa_group');
      if (!name && !email) continue;

      const match = role === 'qa'
        ? people.find((p) => (email && p.email?.toLowerCase() === email) || (!email && nn(p.full_name) === nn(name)))
        : agents.find((a) => (email && a.email?.toLowerCase() === email) || (!email && nn(a.name) === nn(name)));
      const existingTeam = teams.find((t) => t.name.toLowerCase() === team.toLowerCase());

      let action, note = '';
      const groupChanged = role === 'qa' && match && qaGroup && (match.qa_group || '') !== qaGroup;
      if (role === 'qa' && !match) action = 'skip', note = 'No login yet – they must create an account, then re-import';
      else if (role === 'qa' && !team && qaGroup) action = groupChanged ? 'move' : 'same';
      else if (!team) action = 'skip', note = 'No team in file – left unchanged';
      else if (!match) action = 'create', note = 'New agent (linked to Zendesk automatically on first ticket)';
      else if (match.team_id === existingTeam?.id && !groupChanged) action = 'same';
      else action = 'move';

      items.push({ name: name || match?.full_name || match?.name, email, role, team, qaGroup, match, action, note, from: match ? teamName(match.team_id) : '' });
    }
    setPlan(items);
    fileRef.current.value = '';
  };

  const apply = async () => {
    setBusy(true);
    const stats = { created: 0, moved: 0, teams: 0 };
    try {
      // 1. create any new teams named in the file
      const names = [...new Set(plan.filter((p) => ['move', 'create'].includes(p.action) && p.team).map((p) => p.team))];
      const known = Object.fromEntries(teams.map((t) => [t.name.toLowerCase(), t.id]));
      for (const n of names) {
        if (known[n.toLowerCase()]) continue;
        const { data, error } = await supabase.from('teams').insert({ name: n }).select('id').single();
        if (error) throw error;
        known[n.toLowerCase()] = data.id; stats.teams++;
      }
      // 1b. teams take the QA group named on their agent rows
      const groupByTeam = {};
      for (const p of plan) if (p.role === 'agent' && p.team && p.qaGroup) groupByTeam[p.team.toLowerCase()] = p.qaGroup;
      for (const [k, g] of Object.entries(groupByTeam)) {
        const cur = teams.find((t) => t.name.toLowerCase() === k);
        if (cur?.qa_group === g) continue;
        const { error } = await supabase.from('teams').update({ qa_group: g }).eq('id', known[k]);
        if (error) throw error;
      }
      // 2. apply moves / creations (database triggers re-route unreviewed audits)
      for (const p of plan) {
        const team_id = p.team ? known[p.team.toLowerCase()] : undefined;
        if (p.action === 'move') {
          const patch = p.role === 'qa' ? { ...(p.team ? { team_id } : {}), ...(p.qaGroup ? { qa_group: p.qaGroup } : {}) } : { team_id };
          const { error } = await supabase.from(p.role === 'qa' ? 'profiles' : 'agents').update(patch).eq('id', p.match.id);
          if (error) throw error;
          stats.moved++;
        } else if (p.action === 'create') {
          const { error } = await supabase.from('agents').insert({ name: p.name, email: p.email || null, team_id });
          if (error) throw error;
          stats.created++;
        }
      }
      // 3. draw new random reviewers for anything that came back unassigned
      const a = await callFn('assign').catch(() => ({}));
      setResult(`Done: ${stats.moved} moved, ${stats.created} added, ${stats.teams} new teams. ${a.assigned ?? 0} reviews re-assigned.`);
      setPlan(null);
      onDone();
    } catch (e) {
      setResult(`Import stopped: ${e.message}`);
    }
    setBusy(false);
  };

  const count = (a) => plan?.filter((p) => p.action === a).length || 0;

  return (
    <div className="card">
      <h3>Import team assignments from Excel</h3>
      <p className="muted small">
        Columns: <b>Name, Email</b> (optional), <b>Role</b> (Agent or QA), <b>Team</b>, <b>QA Group</b> (agents: the QA group that reviews their team; QAs: their group). Rows whose team differs from the current one are moves; unknown agents are added; new team names are created.
        You can also change anyone’s team in the tables below at any time. Unreviewed tickets follow the person to their new team; past audits and finished reviews keep the team they were under at the time.
      </p>
      <div className="row gap wrap">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={onFile} />
        <button className="btn" onClick={exportCurrent}>Download current roster / template</button>
      </div>
      {result && <p className="small" style={{ marginTop: 10 }}>{result}</p>}
      {plan && (
        <>
          <p style={{ marginTop: 12 }}>
            <b>{count('move')}</b> moves · <b>{count('create')}</b> new agents · {count('same')} unchanged · {count('skip')} skipped
          </p>
          <div className="card flush" style={{ maxHeight: 320 }}>
            <table className="tbl">
              <thead><tr><th>Name</th><th>Role</th><th>Change</th><th></th></tr></thead>
              <tbody>
                {plan.map((p, i) => (
                  <tr key={i} style={{ opacity: p.action === 'same' ? 0.5 : 1 }}>
                    <td>{p.name}<div className="muted small">{p.email}</div></td>
                    <td>{p.role === 'qa' ? 'QA' : 'Agent'}</td>
                    <td>
                      {p.action === 'move' && p.role === 'qa' && !p.team && <>QA group → <span className="pill pri-medium">{p.qaGroup}</span></>}
                      {p.action === 'move' && (p.team || p.role !== 'qa') && <><span className="pill">{p.from}</span> → <span className="pill pri-medium">{p.team}</span></>}
                      {p.action === 'create' && <>New → <span className="pill pri-low">{p.team}</span></>}
                      {p.action === 'same' && <span className="muted">No change ({p.team})</span>}
                      {p.action === 'skip' && <span className="warnText">{p.note}</span>}
                    </td>
                    <td className="muted small">{p.action === 'create' ? p.note : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row gap" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy || !(count('move') + count('create'))} onClick={apply}>Apply {count('move') + count('create')} changes</button>
            <button className="btn" onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}
