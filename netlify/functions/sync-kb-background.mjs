// Background function: refresh Help Center articles used as the audit source of truth.
import { db, requireAdmin, json } from './_lib/supabase.mjs';
import { syncKb } from './_lib/pipeline.mjs';

export default async (req) => {
  const sb = db();
  const isCron = process.env.CRON_SECRET && req.headers.get('x-cron-secret') === process.env.CRON_SECRET;
  if (!isCron && !(await requireAdmin(req, sb))) return json({ error: 'unauthorized' }, 401);
  try {
    console.log('kb sync ok', JSON.stringify(await syncKb(sb)));
  } catch (e) {
    console.error('kb sync failed', e);
  }
  return json({ ok: true });
};
