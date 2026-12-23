// Background function (15 min limit): sync tickets -> AI pre-audit -> assign QAs.
import { db, requireAdmin, json } from './_lib/supabase.mjs';
import { syncTickets, auditPending, assignPending } from './_lib/pipeline.mjs';

export default async (req) => {
  const sb = db();
  const isCron = process.env.CRON_SECRET && req.headers.get('x-cron-secret') === process.env.CRON_SECRET;
  if (!isCron && !(await requireAdmin(req, sb))) return json({ error: 'unauthorized' }, 401);

  const t0 = Date.now();
  try {
    const sync = await syncTickets(sb);
    const audit = await auditPending(sb);
    const assign = await assignPending(sb);
    console.log('pipeline ok', JSON.stringify({ sync, audit, assign, ms: Date.now() - t0 }));
  } catch (e) {
    console.error('pipeline failed', e);
  }
  return json({ ok: true });
};
