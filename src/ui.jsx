import React from 'react';
import { CATEGORIES, CATEGORY_BY_KEY } from '../shared/rubric.js';

export const Priority = ({ p }) =>
  p ? <span className={`pill pri-${p}`}>{p}</span> : <span className="pill">–</span>;

export const initials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
export const Avatar = ({ name }) => <span className="avatar" title={name}>{initials(name)}</span>;

export function Score({ value, big }) {
  const cls = value == null ? 'none' : value >= 85 ? 'good' : value >= 70 ? 'mid' : 'low';
  return <span className={`score ${cls} ${big ? 'big' : ''}`}>{value ?? '–'}</span>;
}

export const ResultDot = ({ r }) => (
  <span className={`dot ${r || ''}`} title={r || 'n/a'}>{r === 'pass' ? '✓' : r === 'fail' ? '✕' : '–'}</span>
);

export const statusKey = (a) => (a.ai_status === 'pending' ? 'ai_pending' : a.ai_status === 'error' ? 'error' : a.review_status);
export const statusLabel = (a) => ({
  ai_pending: 'Awaiting AI', error: 'AI error', not_required: 'Clean – no review needed',
  unassigned: 'Unassigned', pending: 'To review', completed: 'Reviewed',
}[statusKey(a)]);

/** Final per-category results: QA review wins over the AI pre-audit. */
export const finalResults = (a) => a.review_results || a.ai_results || {};
export const finalScore = (a) => a.review_total ?? a.ai_total;

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

export function CategoryStrip({ results }) {
  return (
    <span className="strip">
      {CATEGORIES.map((c) => (
        <span key={c.key} title={`${c.label}: ${results?.[c.key]?.result || 'n/a'}`}><ResultDot r={results?.[c.key]?.result} /></span>
      ))}
    </span>
  );
}

export const catLabel = (k) => CATEGORY_BY_KEY[k]?.label || k;

export function PageHeader({ title, sub, actions }) {
  return (
    <div className="page-head">
      <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
      {actions && <div className="row gap">{actions}</div>}
    </div>
  );
}

export const Empty = ({ title, children }) => (
  <div className="empty"><b>{title}</b>{children}</div>
);

export const Loading = () => (<div><div className="skeleton" /><div className="skeleton" style={{ width: '80%' }} /><div className="skeleton" style={{ width: '60%' }} /></div>);

export function AuditTable({ rows, onOpen, empty }) {
  if (!rows.length) return empty || <Empty title="Nothing here yet" />;
  return (
    <table className="tbl">
      <thead>
        <tr><th>Ticket</th><th>Agent</th><th>Priority</th><th>Categories</th><th>Score</th><th>Status</th><th>QA</th><th>Date</th></tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id} onClick={() => onOpen(a.id)} className="click" tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && onOpen(a.id)}>
            <td><div className="tk">#{a.ticket_id}</div><div className="sub">{a.tickets?.subject}</div></td>
            <td>{a.agents?.name}</td>
            <td><Priority p={a.priority} /></td>
            <td><CategoryStrip results={finalResults(a)} /></td>
            <td><Score value={finalScore(a)} /></td>
            <td><span className={`status ${statusKey(a)}`}>{statusLabel(a)}</span>{a.sampled && <span className="pill sample">sample</span>}</td>
            <td>{a.qa?.full_name || <span className="muted">—</span>}</td>
            <td className="muted">{fmtDate(a.tickets?.solved_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const AUDIT_SELECT =
  '*, tickets(id,subject,solved_at,csat,tags), agents(id,name,email,team_id), qa:profiles!audits_assigned_qa_fkey(id,full_name), teams(name)';

const I = (d) => (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{d}</svg>
);
export const Icons = {
  inbox: I(<><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5h13l3.5 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z" /></>),
  list: I(<><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></>),
  chart: I(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>),
  gear: I(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
};
