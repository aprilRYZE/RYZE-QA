# RYZE QA

Pre-audits solved Zendesk tickets with Claude against your Help Center, flags the risky ones, randomly assigns them to QAs on the agent's team, and reports on what to improve.

**Flow (every 15 min, automatic):** Zendesk solved tickets → Claude pre-audit (7 categories, Help Center articles as source of truth) → priority score → random QA on the agent's team (highest priority first, per-QA cap, never your own ticket) → QA confirms/overrides → Reports.

## Setup
1. **Supabase**: create a project, run `supabase/schema.sql` in the SQL editor. In Authentication → Users, add your users (email + password). **The first user created becomes admin**; the rest are QAs.
2. **GitHub → Netlify**: push this folder to a repo, import it in Netlify (build settings come from `netlify.toml`).
3. **Netlify environment variables**: copy everything from `.env.example`. `SITE_URL` is your Netlify URL; `CRON_SECRET` is any long random string.
   - Zendesk, OAuth (preferred): set `ZENDESK_CLIENT_ID` and `ZENDESK_CLIENT_SECRET` in Netlify. The service account's **refresh token** is pasted in the app under Settings → Zendesk connection (never in an env var, because Zendesk rotates it on every refresh and the app stores each new one in Supabase). Run `supabase/migrations/005_zendesk_oauth.sql` once. Use **Test connection** to confirm the account can read tickets, run the incremental export and read Help Center articles.
   - Zendesk, fallback: an API token with `ZENDESK_EMAIL` + `ZENDESK_API_TOKEN` still works if OAuth is not set up.
4. Deploy, sign in as the admin → **Settings**:
   - Add teams, put each QA and each agent on a team (agents appear after the first sync).
   - Click **Sync Help Center**, then **Sync + audit now**.

## Scoring
| Category | Pts | Notes |
|---|---|---|
| Relevance & Resolution | 25 | |
| Procedure Compliance | 25 | critical |
| Business Impact | 20 | critical |
| Personalization | 10 | |
| Grammar & Spelling | 5 | auto-QA |
| Clarity & Structure | 10 | auto-QA |
| Tone | 5 | auto-QA |

Each category is Pass / Fail / N/A. N/A is dropped and the rest re-normalised to 100. Weights live in `shared/rubric.js`.

## What gets sent to manual QA
Priority score ≥ 30 (`computePriority` in `shared/rubric.js`): critical category failed (+50), other failures, financial-loss / rude-agent / policy flags, bad CSAT (+20), low AI confidence, Help Center gap. ≥ 60 is "high". A random share of clean tickets (default 10%, Settings → Rules) is also assigned as a calibration sample, which feeds the AI ↔ QA agreement metric on the Reports tab.

## Reports
Avg score, critical-fail rate, fail rate by category, weekly trend, recurring issue themes, Help Center gaps and articles tied to failures, per-agent heatmap. Click any chart bar / row for the ticket-level deep dive.

## Notes
- Agents with no team can't be assigned (Settings shows a warning).
- Re-running the audit on an old ticket: set its `ai_status` back to `pending`.
- Tests: `npm test`. Local dev: `npm run dev` (Netlify CLI).
