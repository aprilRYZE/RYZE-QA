const base = () => `https://${process.env.ZENDESK_SUBDOMAIN}.zendesk.com`;
import { authHeader } from './zendesk-auth.mjs';

export async function zd(path) {
  const url = path.startsWith('http') ? path : base() + path;
  let forced = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers: { authorization: await authHeader({ force: forced }), accept: 'application/json' } });
    if (res.status === 401 && !forced) { forced = true; continue; } // token may have expired early: refresh once
    if (res.status === 429) {
      const wait = Number(res.headers.get('retry-after') || 5) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`Zendesk ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error(`Zendesk rate limit persisted on ${path}`);
}

export const ticketUrl = (id) => `${base()}/agent/tickets/${id}`;

export function stripHtml(html = '') {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** All Help Center articles for a locale (paginated). */
export async function fetchArticles(locale = 'en-us') {
  const out = [];
  let next = `/api/v2/help_center/${locale}/articles.json?per_page=100&include=sections`;
  while (next) {
    const page = await zd(next);
    const sections = Object.fromEntries((page.sections || []).map((s) => [s.id, s.name]));
    for (const a of page.articles) {
      if (a.draft) continue;
      out.push({
        id: a.id,
        title: a.title,
        body_text: stripHtml(a.body),
        html_url: a.html_url,
        section: sections[a.section_id] || null,
        labels: a.label_names || [],
        updated_at: a.updated_at,
      });
    }
    next = page.next_page;
  }
  return out;
}

/**
 * Incremental ticket export (cursor based). Returns solved/closed tickets only.
 * startTime is a unix timestamp used on the first run; afterwards pass the cursor.
 */
export async function fetchSolvedTickets({ cursor, startTime, limit = 100 }) {
  const path = cursor
    ? `/api/v2/incremental/tickets/cursor.json?cursor=${encodeURIComponent(cursor)}`
    : `/api/v2/incremental/tickets/cursor.json?start_time=${startTime}`;
  const page = await zd(path);
  const tickets = (page.tickets || [])
    .filter((t) => ['solved', 'closed'].includes(t.status) && t.assignee_id)
    .slice(0, limit);
  return { tickets, cursor: page.after_cursor, endOfStream: page.end_of_stream };
}

/** Comments (public + internal) with author roles, plus requester info. */
export async function fetchComments(ticketId) {
  const data = await zd(`/api/v2/tickets/${ticketId}/comments.json?include=users`);
  const users = Object.fromEntries((data.users || []).map((u) => [u.id, u]));
  return (data.comments || []).map((c) => ({
    id: c.id,
    author_id: c.author_id,
    author_name: users[c.author_id]?.name || 'Unknown',
    author_role: users[c.author_id]?.role || 'unknown', // end-user | agent | admin
    public: c.public,
    body: (c.plain_body || stripHtml(c.html_body || c.body || '')).slice(0, 6000),
    created_at: c.created_at,
  }));
}

export async function fetchUser(id) {
  const d = await zd(`/api/v2/users/${id}.json`);
  return d.user;
}
