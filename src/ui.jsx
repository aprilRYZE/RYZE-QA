import React from 'react';
import { CATEGORIES, CATEGORY_BY_KEY } from '../shared/rubric.js';

export const Priority = ({ p }) =>
  p ? <span className={`pill pri-${p}`}>{p}</span> : <span className="pill">–</span>;

export const ResultDot = ({ r }) => (
  <span className={`dot res-${r || 'none'}`} title={r || 'n/a'}>{r === 'pass' ? '✓' : r === 'fail' ? '✕' : '–'}</span>
);

export const statusLabel = (a) => {
  if (a.ai_status === 'pending') return 'Awaiting AI';
  if (a.ai_status === 'error') return 'AI error';
  return { not_required: 'Clean', unassigned: 'Unassigned', pending: 'To review', completed: 'Reviewed' }[a.review_status];
};

/** Final per-category results: QA review wins over the AI pre-audit. */
export const finalResults = (a) => a.review_results || a.ai_results || {};
export const finalScore = (a) => (a.review_total ?? a.ai_total);

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

export function CategoryStrip({ results }) {
  return (
    <span className="strip">
      {CATEGORIES.map((c) => (
        <span key={c.key} title={c.label}><ResultDot r={results?.[c.key]?.result} /></span>
      ))}
    </span>
  );
}

export const catLabel = (k) => CATEGORY_BY_KEY[k]?.label || k;

export function AuditTable({ rows, onOpen, empty = 'Nothing here.' }) {
  if (!rows.length) return <p className="muted pad">{empty}</p>;
  return (
    <table className="tbl">
      <thead>
        <tr><th>Ticket</th><th>Agent</th><th>Priority</th><th>Categories</th><th>Score</th><th>Status</th><th>QA</th><th>Date</th></tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id} onClick={() => onOpen(a.id)} className="click">
            <td><b>#{a.ticket_id}</b><div className="muted small">{a.tickets?.subject?.slice(0, 50)}</div></td>
            <td>{a.agents?.name}</td>
            <td><Priority p={a.priority} /></td>
            <td><CategoryStrip results={finalResults(a)} /></td>
            <td>{finalScore(a) ?? '–'}</td>
            <td>{statusLabel(a)}{a.sampled && <span className="pill sample">sample</span>}</td>
            <td>{a.qa?.full_name || ''}</td>
            <td className="muted">{fmtDate(a.tickets?.solved_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const AUDIT_SELECT =
  '*, tickets(id,subject,solved_at,csat,tags), agents(id,name,email,team_id), qa:profiles!audits_assigned_qa_fkey(id,full_name), teams(name)';
