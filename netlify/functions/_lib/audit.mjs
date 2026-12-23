import Anthropic from '@anthropic-ai/sdk';
import { CATEGORIES, CATEGORY_KEYS, RISK_FLAGS } from '../../../shared/rubric.js';

const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

const SYSTEM = `You are a meticulous Quality Assurance auditor for RYZE (a consumer superfoods brand) customer support.
You pre-audit a solved Zendesk ticket BEFORE a human QA sees it. Judge ONLY the agent's (staff) replies and actions, never the customer's.

Rules:
- Rate each category "pass", "fail", or "na" (only when truly not applicable, e.g. no backend procedure was needed for Procedure Compliance).
- Ground every judgement in the ticket text and the provided Help Center articles. The Help Center articles are the source of truth for policy and procedure. If the agent's answer contradicts an article, that is a failure and you must cite the article id.
- INTERNAL notes (public=false) show backend steps the agent took (Recharge notes, CAF, tags, cancellation reasons, problem tickets). Use them to judge Procedure Compliance and Business Impact. If a backend step was clearly required but no evidence exists, fail it, but lower your confidence.
- Quote short evidence (max 25 words) from the ticket for every fail.
- Grammar & Spelling, Clarity & Structure and Tone are auto-QA categories: judge them from the agent's public replies only.
- Be strict but fair. Do not fail for trivial typos in an otherwise clean reply; fail Grammar only for obvious mistakes that hurt professionalism.
- confidence is 0-1: how sure you are that a human reviewer would agree with your ratings. Lower it when evidence is missing, the ticket is ambiguous, or no relevant Help Center article was supplied.
- If the Help Center has no article covering the issue the customer raised, set kb_gap=true and describe the missing topic in kb_gap_note.
- issue_tags: 1-4 short lowercase snake_case tags describing recurring problem themes (e.g. "missed_refund_policy", "wrong_cancel_reason", "generic_macro", "asked_unneeded_info"). Empty when nothing is wrong.
- risk_flags: only flags from the allowed list that clearly apply.`;

const categorySchema = {
  type: 'object',
  properties: {
    result: { type: 'string', enum: ['pass', 'fail', 'na'] },
    reason: { type: 'string', description: 'One or two sentences explaining the rating.' },
    evidence: { type: 'string', description: 'Short quote from the ticket supporting a fail; empty otherwise.' },
  },
  required: ['result', 'reason'],
};

const TOOL = {
  name: 'submit_audit',
  description: 'Submit the completed QA pre-audit for this ticket.',
  input_schema: {
    type: 'object',
    properties: {
      categories: {
        type: 'object',
        properties: Object.fromEntries(CATEGORY_KEYS.map((k) => [k, categorySchema])),
        required: CATEGORY_KEYS,
      },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      summary: { type: 'string', description: '2-3 sentence overview of the interaction and its quality.' },
      coaching: { type: 'string', description: 'One concrete coaching tip for the agent, or empty if none.' },
      risk_flags: { type: 'array', items: { type: 'string', enum: Object.keys(RISK_FLAGS) } },
      issue_tags: { type: 'array', items: { type: 'string' } },
      kb_articles_used: { type: 'array', items: { type: 'integer' }, description: 'Ids of Help Center articles you relied on.' },
      kb_gap: { type: 'boolean' },
      kb_gap_note: { type: 'string' },
    },
    required: ['categories', 'confidence', 'summary', 'risk_flags', 'issue_tags', 'kb_gap'],
  },
};

export function formatTicket(ticket) {
  const lines = (ticket.comments || []).map((c) => {
    const who = c.author_role === 'end-user' ? 'CUSTOMER' : c.public ? 'AGENT (public reply)' : 'AGENT (internal note)';
    return `[${c.created_at}] ${who} - ${c.author_name}:\n${c.body}`;
  });
  return [
    `Ticket #${ticket.id} | Subject: ${ticket.subject || '(none)'} | Channel: ${ticket.channel || 'n/a'}`,
    `Tags: ${(ticket.tags || []).join(', ') || 'none'}`,
    `CSAT: ${ticket.csat || 'not rated'}${ticket.csat_comment ? ` - "${ticket.csat_comment}"` : ''}`,
    '',
    lines.join('\n\n---\n\n'),
  ].join('\n');
}

export function formatArticles(articles) {
  if (!articles.length) return 'NO MATCHING HELP CENTER ARTICLES WERE FOUND FOR THIS TICKET.';
  return articles
    .map((a) => `### Article ${a.id}: ${a.title}\n${a.html_url || ''}\n${a.body_text.slice(0, 3500)}`)
    .join('\n\n');
}

export function rubricText() {
  return CATEGORIES.map((c) => `- ${c.key} (${c.label}, weight ${c.weight}${c.auto ? ', auto-QA' : ''}): ${c.definition}`).join('\n');
}

/** Find the most relevant KB articles for a ticket via Postgres full-text search. */
export async function retrieveArticles(sb, ticket, n = 5) {
  const firstCustomer = (ticket.comments || []).find((c) => c.author_role === 'end-user')?.body || '';
  const q = `${ticket.subject || ''} ${firstCustomer}`.replace(/[^\w\s'-]/g, ' ').split(/\s+/).slice(0, 40).join(' ');
  if (!q.trim()) return [];
  // websearch_to_tsquery ANDs terms; use OR-style fallback so long queries still match.
  let { data } = await sb.rpc('match_articles', { q, n });
  if (!data?.length) {
    const orQ = q.split(/\s+/).filter((w) => w.length > 3).slice(0, 12).join(' or ');
    ({ data } = await sb.rpc('match_articles', { q: orQ, n }));
  }
  return data || [];
}

export async function runAudit(ticket, articles) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const userContent =
    `AUDIT CATEGORIES:\n${rubricText()}\n\n` +
    `ALLOWED RISK FLAGS: ${Object.entries(RISK_FLAGS).map(([k, v]) => `${k} (${v})`).join('; ')}\n\n` +
    `HELP CENTER ARTICLES (source of truth):\n${formatArticles(articles)}\n\n` +
    `TICKET:\n${formatTicket(ticket)}`;

  const res = await client.messages.create({
    model: MODEL(),
    max_tokens: 3000,
    system: SYSTEM,
    tools: [TOOL],
    tool_choice: { type: 'tool', name: 'submit_audit' },
    messages: [{ role: 'user', content: userContent }],
  });
  const block = res.content.find((b) => b.type === 'tool_use');
  if (!block) throw new Error('Model did not return an audit');
  return normalise(block.input, articles);
}

/** Defensive cleanup so bad model output can never break scoring. */
export function normalise(raw, articles = []) {
  const validIds = new Set(articles.map((a) => Number(a.id)));
  const results = {};
  for (const k of CATEGORY_KEYS) {
    const c = raw.categories?.[k] || {};
    results[k] = {
      result: ['pass', 'fail', 'na'].includes(c.result) ? c.result : 'na',
      reason: String(c.reason || ''),
      evidence: String(c.evidence || ''),
    };
  }
  return {
    results,
    confidence: Math.min(1, Math.max(0, Number(raw.confidence ?? 0.5))),
    summary: String(raw.summary || ''),
    coaching: String(raw.coaching || ''),
    flags: (raw.risk_flags || []).filter((f) => f in RISK_FLAGS),
    issue_tags: (raw.issue_tags || []).map((t) => String(t).toLowerCase().replace(/[^a-z0-9_]+/g, '_')).slice(0, 4),
    kb_articles_used: (raw.kb_articles_used || []).map(Number).filter((id) => validIds.has(id)),
    kb_gap: !!raw.kb_gap || articles.length === 0,
    kb_gap_note: String(raw.kb_gap_note || ''),
  };
}
