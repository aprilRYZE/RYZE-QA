# RYZE QA app: technical handoff for IT

## Goal
Automatically quality-audit solved Zendesk tickets. Each ticket is checked against Zendesk Help Center articles, scored by an AI model on 7 categories, and sent to a human QA for review. Tickets with problems are prioritised; clean tickets are sampled at random. A Reporting tab shows what to improve.

## Short version
If there is no approved AI option, the AI pre-audit can be left out. The app has a **manual mode** (Settings -> Rules -> "AI pre-audit with Claude", or automatic when `ANTHROPIC_API_KEY` is not set). In manual mode the main job is only **distributing solved tickets to the right QAs**: tickets are pulled from Zendesk, assigned at random to a QA on the agent's team or QA group, and the QA scores each one by hand. **This still needs read access to Zendesk** (OAuth refresh token, see below), because the tickets come from Zendesk.

## Data flow
1. **Sync tickets** (every 15 min, Netlify scheduled function): Zendesk incremental ticket export (cursor based, read-only) returns solved tickets. Comments are fetched per ticket when audited.
2. **Sync Help Center** (daily/manual): public Help Center articles API into Supabase (`kb_articles`, full-text index).
3. **Audit** (skipped in manual mode): for each ticket, retrieve the best-matching articles (Postgres full-text), then call the Anthropic API with a fixed JSON schema. Result: Pass/Fail per category plus a weighted total (Relevance 25, Procedure 25, Business Impact 20, Personalization 10, Grammar 5, Clarity 10, Tone 5).
4. **Priority and sampling**: tickets with a critical failure or risk flags get a priority score and go to manual review; others are sampled (default 10%).
5. **Assignment**: a random QA from the agent's team (or the QA group covering that team), per-QA open cap, never the agent's own ticket.
6. **Review and reporting**: QAs confirm or override the AI result in the web app; the Reports tab shows trends and deep-dives.

## Stack
- Frontend: Vite + React (`src/`), hosted on Netlify.
- Backend: Netlify Functions (`netlify/functions/`), Node ESM.
- Database/auth: Supabase Postgres with row-level security (`supabase/schema.sql`, `supabase/migrations/`).
- AI: Anthropic API (`ANTHROPIC_API_KEY`, model `claude-sonnet-5-5`), called only from server functions.
- Rules and scoring: `shared/rubric.js`.

## Zendesk access needed (read-only)
- Subdomain: `ryze`. Service account: `cs.admin@ryzewith.com`.
- Endpoints used: `GET /api/v2/users/me.json`, `GET /api/v2/users/{id}.json`, `GET /api/v2/tickets/{id}/comments.json`, `GET /api/v2/incremental/tickets/cursor.json`, `GET /api/v2/help_center/{locale}/articles.json` (public).
- Auth: OAuth Bearer token. Code: `netlify/functions/_lib/zendesk-auth.mjs`.
  - Needs `ZENDESK_CLIENT_ID`, `ZENDESK_CLIENT_SECRET` and a **refresh token**.
  - Access tokens expire after about 30 minutes. The code exchanges the refresh token at `https://ryze.zendesk.com/oauth/tokens` (grant_type=refresh_token), stores the rotated refresh token in the server-only table `zendesk_oauth`, and retries once on a 401.
  - Pasting access tokens alone does not work, because they expire.
- Scope needed: `read` (incremental export needs an admin-level or suitable custom role).

## Environment variables (Netlify)
`ZENDESK_SUBDOMAIN`, `ZENDESK_CLIENT_ID`, `ZENDESK_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. See `.env.example`.

## Key files
- `netlify/functions/_lib/pipeline.mjs`: ticket sync, audit loop, assignment.
- `netlify/functions/_lib/audit.mjs`: prompt and structured output schema for the AI audit.
- `netlify/functions/_lib/assign.mjs`: random QA selection.
- `netlify/functions/_lib/zendesk.mjs`, `zendesk-auth.mjs`: Zendesk client and OAuth.
- `netlify/functions/zendesk-oauth.mjs`: admin-only save/test/clear of the connection.
- `supabase/schema.sql`: tables, triggers and RLS.
- `test/`: unit tests (`npm test`).

## One-time "Connect to Zendesk" button
Settings -> Zendesk connection has a Connect button (authorization code flow). It needs this redirect URL allowed on the OAuth client: `https://ryze-qa-app.netlify.app/.netlify/functions/zendesk-oauth-callback` (scope `read`). Alternatively, provide a refresh token and paste it in the same screen.

## Options if the Anthropic Console is not available
The audit step is one function (`runAudit` in `audit.mjs`). It can use any approved LLM provider that supports structured JSON output, by replacing that call. The prompt and schema stay the same.
