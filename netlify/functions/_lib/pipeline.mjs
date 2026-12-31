import { computePriority, computeTotal, criticalFail } from '../../../shared/rubric.js';
import { fetchSolvedTickets, fetchComments, fetchUser, fetchArticles, ticketUrl } from './zendesk.mjs';
import { retrieveArticles, runAudit } from './audit.mjs';
import { pickQa } from './assign.mjs';
import { getSettings, setSetting } from './supabase.mjs';

const csatOf = (t) => {
  const s = t.satisfaction_rating?.score || '';
  if (s.startsWith('good')) return 'good';
  if (s.startsWith('bad')) return 'bad';
  return null;
};

/* ------------------------------------------------------------------ */
/* 1. Pull newly solved tickets from Zendesk (metadata only)           */
/* ------------------------------------------------------------------ */
const normName = (s) => String(s || '').replace(/\[.*?\]|\(.*?\)/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

export async function syncTickets(sb, { maxPages = 5 } = {}) {
  const settings = await getSettings(sb);
  const exclude = (process.env.ZENDESK_EXCLUDE_TAGS || '').split(',').map((s) => s.trim()).filter(Boolean);
  let cursor = settings.zendesk_cursor || null;
  const startTime = Math.floor(new Date(settings.audit_since || Date.now() - 7 * 864e5).getTime() / 1000);

  const { data: existingAgents } = await sb.from('agents').select('id,zendesk_user_id,active');
  const agentMap = new Map(existingAgents.map((a) => [Number(a.zendesk_user_id), a.id]));
  const inactive = new Set(existingAgents.filter((a) => !a.active).map((a) => Number(a.zendesk_user_id)));

  let imported = 0;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchSolvedTickets({ cursor, startTime });
    const tickets = res.tickets.filter(
      (t) => !t.tags?.some((tag) => exclude.includes(tag)) && !inactive.has(Number(t.assignee_id)),
    );

    // make sure every assignee exists as an agent
    for (const t of tickets) {
      const zid = Number(t.assignee_id);
      if (agentMap.has(zid)) continue;
      let name = `Zendesk user ${zid}`, email = null;
      try { const u = await fetchUser(zid); name = u.name; email = u.email; } catch { /* keep placeholder */ }
      // An agent imported from the roster spreadsheet has no Zendesk id yet: link by email.
      let linked = null;
      if (email) {
        const { data: pre } = await sb.from('agents').select('id').is('zendesk_user_id', null).ilike('email', email).limit(1);
        if (pre?.length) {
          await sb.from('agents').update({ zendesk_user_id: zid, name }).eq('id', pre[0].id);
          linked = pre[0].id;
        }
      }
      // Org-chart imports have no emails: fall back to a unique, normalised name match.
      if (!linked && name) {
        const { data: cand } = await sb.from('agents').select('id,name').is('zendesk_user_id', null);
        const hits = (cand || []).filter((c) => normName(c.name) === normName(name));
        if (hits.length === 1) {
          await sb.from('agents').update({ zendesk_user_id: zid, email: email || undefined }).eq('id', hits[0].id);
          linked = hits[0].id;
        }
      }
      if (!linked) {
        const { data } = await sb.from('agents')
          .upsert({ zendesk_user_id: zid, name, email }, { onConflict: 'zendesk_user_id' })
          .select('id').single();
        linked = data.id;
      }
      agentMap.set(zid, linked);
    }

    if (tickets.length) {
      const rows = tickets.map((t) => ({
        id: t.id,
        subject: t.subject,
        status: t.status,
        channel: t.via?.channel || null,
        tags: t.tags || [],
        agent_id: agentMap.get(Number(t.assignee_id)),
        assignee_zendesk_id: t.assignee_id,
        csat: csatOf(t),
        csat_comment: t.satisfaction_rating?.comment || null,
        zendesk_url: ticketUrl(t.id),
        solved_at: t.updated_at,
        synced_at: new Date().toISOString(),
      }));
      const { error } = await sb.from('tickets').upsert(rows, { onConflict: 'id' });
      if (error) throw error;

      const { data: agents } = await sb.from('agents').select('id,team_id');
      const teamOf = Object.fromEntries(agents.map((a) => [a.id, a.team_id]));
      const auditRows = rows.map((r) => ({ ticket_id: r.id, agent_id: r.agent_id, team_id: teamOf[r.agent_id] || null }));
      // ignoreDuplicates: a ticket that is re-solved later keeps its existing audit
      const { error: e2 } = await sb.from('audits').upsert(auditRows, { onConflict: 'ticket_id', ignoreDuplicates: true });
      if (e2) throw e2;
      imported += rows.length;
    }

    cursor = res.cursor;
    await setSetting(sb, 'zendesk_cursor', cursor);
    if (res.endOfStream) break;
  }
  return { imported };
}

/* ------------------------------------------------------------------ */
/* 2. Pre-audit pending tickets with Claude                            */
/* ------------------------------------------------------------------ */
export async function auditPending(sb, { concurrency = 3 } = {}) {
  const settings = await getSettings(sb);
  const batch = Number(settings.batch_size || 25);
  const sampleRate = Number(settings.sample_rate ?? 0.1);
  const passScore = Number(settings.pass_score ?? 85);
  // Manual mode: no AI. Switched off in Settings, or automatically when there is no ANTHROPIC_API_KEY.
  const manualMode = settings.ai_audit_enabled === false || settings.ai_audit_enabled === 'false' || !process.env.ANTHROPIC_API_KEY;
  const manualRate = Number(settings.manual_sample_rate ?? 1);

  const { data: pending, error } = await sb
    .from('audits')
    .select('id, ticket_id, tickets(*)')
    .eq('ai_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(batch);
  if (error) throw error;

  const queue = [...pending];
  const stats = { audited: 0, errors: 0, skipped: 0 };

  async function worker() {
    while (queue.length) {
      const row = queue.shift();
      try {
        await auditOne(sb, row, { sampleRate, passScore, manualMode, manualRate }, stats);
      } catch (e) {
        stats.errors++;
        await sb.from('audits').update({ ai_status: 'error', ai_error: String(e.message || e).slice(0, 500) }).eq('id', row.id);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return stats;
}

async function auditOne(sb, row, { sampleRate, passScore, manualMode, manualRate }, stats) {
  const ticket = row.tickets;
  if (!ticket.comments?.length) {
    ticket.comments = await fetchComments(ticket.id);
    await sb.from('tickets').update({ comments: ticket.comments }).eq('id', ticket.id);
  }

  const hasAgentReply = ticket.comments.some((c) => c.author_role !== 'end-user' && c.public);
  if (!hasAgentReply) {
    stats.skipped++;
    await sb.from('audits').update({
      ai_status: 'done', ai_summary: 'No public agent reply to audit.', review_status: 'not_required',
      ai_audited_at: new Date().toISOString(),
    }).eq('id', row.id);
    return;
  }

  if (manualMode) {
    // No AI pre-audit: send a share of solved tickets straight to the team's QAs for a full manual review.
    const picked = Math.random() < manualRate;
    const { error: e2 } = await sb.from('audits').update({
      ai_status: 'done', ai_error: null, ai_model: 'manual', priority: 'low', priority_score: 0,
      needs_manual: false, sampled: picked, review_status: picked ? 'unassigned' : 'not_required',
      ai_audited_at: new Date().toISOString(),
    }).eq('id', row.id);
    if (e2) throw e2;
    stats.audited++;
    return;
  }

  const articles = await retrieveArticles(sb, ticket);
  const a = await runAudit(ticket, articles);
  const pri = computePriority(
    { results: a.results, confidence: a.confidence, flags: a.flags, csat: ticket.csat, kbGap: a.kb_gap },
    { passScore },
  );
  const sampled = !pri.needs_manual && Math.random() < sampleRate;

  const { error } = await sb.from('audits').update({
    ai_status: 'done',
    ai_error: null,
    ai_model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    ai_results: a.results,
    ai_total: computeTotal(a.results),
    ai_confidence: a.confidence,
    ai_summary: a.summary,
    ai_coaching: a.coaching,
    risk_flags: a.flags,
    issue_tags: a.issue_tags,
    kb_articles_used: a.kb_articles_used,
    kb_gap: a.kb_gap,
    kb_gap_note: a.kb_gap_note,
    critical_fail: criticalFail(a.results),
    priority: pri.priority,
    priority_score: pri.priority_score,
    priority_reasons: pri.reasons,
    needs_manual: pri.needs_manual,
    sampled,
    review_status: pri.needs_manual || sampled ? 'unassigned' : 'not_required',
    ai_audited_at: new Date().toISOString(),
  }).eq('id', row.id);
  if (error) throw error;
  stats.audited++;
}

/* ------------------------------------------------------------------ */
/* 3. Randomly assign unassigned reviews to QAs on the agent's team    */
/* ------------------------------------------------------------------ */
export async function assignPending(sb) {
  const settings = await getSettings(sb);
  const cap = Number(settings.daily_cap_per_qa || 25);

  const { data: qas } = await sb.from('profiles').select('id,email,team_id,qa_group').eq('role', 'qa').eq('active', true);
  const { data: open } = await sb.from('audits').select('assigned_qa').eq('review_status', 'pending');
  const loads = new Map();
  for (const o of open || []) if (o.assigned_qa) loads.set(o.assigned_qa, (loads.get(o.assigned_qa) || 0) + 1);

  const { data: teamRows } = await sb.from('teams').select('id,qa_group');
  const groupOf = Object.fromEntries((teamRows || []).map((t) => [t.id, t.qa_group || null]));
  const { data: agents } = await sb.from('agents').select('id,team_id,email');
  const agentById = Object.fromEntries(agents.map((a) => [a.id, a]));

  // highest priority first, so problem tickets get capacity before random samples
  const { data: todo } = await sb
    .from('audits').select('id, agent_id')
    .eq('review_status', 'unassigned')
    .order('priority_score', { ascending: false })
    .order('created_at', { ascending: true });

  let assigned = 0, noTeam = 0, noCapacity = 0;
  for (const a of todo || []) {
    const agent = agentById[a.agent_id];
    if (!agent?.team_id) { noTeam++; continue; }
    const qa = pickQa({ qas, loads, cap, teamId: agent.team_id, teamGroup: groupOf[agent.team_id], agentEmail: agent.email });
    if (!qa) { noCapacity++; continue; }
    const { error } = await sb.from('audits').update({
      assigned_qa: qa.id, assigned_at: new Date().toISOString(), review_status: 'pending', team_id: agent.team_id,
    }).eq('id', a.id);
    if (!error) { loads.set(qa.id, (loads.get(qa.id) || 0) + 1); assigned++; }
  }
  return { assigned, noTeam, noCapacity };
}

/* ------------------------------------------------------------------ */
/* Help Center sync                                                    */
/* ------------------------------------------------------------------ */
export async function syncKb(sb) {
  const articles = await fetchArticles(process.env.ZENDESK_HC_LOCALE || 'en-us');
  for (let i = 0; i < articles.length; i += 100) {
    const { error } = await sb.from('kb_articles').upsert(articles.slice(i, i + 100), { onConflict: 'id' });
    if (error) throw error;
  }
  return { articles: articles.length };
}
