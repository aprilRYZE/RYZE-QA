// Synchronous: (re)run random QA assignment, e.g. after editing the roster.
import { db, requireAdmin, json } from './_lib/supabase.mjs';
import { assignPending } from './_lib/pipeline.mjs';

export default async (req) => {
  const sb = db();
  if (!(await requireAdmin(req, sb))) return json({ error: 'unauthorized' }, 401);
  return json(await assignPending(sb));
};
