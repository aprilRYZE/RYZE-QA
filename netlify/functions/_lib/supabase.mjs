import { createClient } from '@supabase/supabase-js';

export const db = () =>
  createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

export async function getSettings(sb) {
  const { data, error } = await sb.from('settings').select('key,value');
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r.key, r.value]));
}

export async function setSetting(sb, key, value) {
  const { error } = await sb.from('settings').upsert({ key, value });
  if (error) throw error;
}

/** Verify the caller's Supabase JWT and require an admin profile. */
export async function requireAdmin(req, sb) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data: u } = await sb.auth.getUser(token);
  if (!u?.user) return null;
  const { data: p } = await sb.from('profiles').select('role,active').eq('id', u.user.id).single();
  return p?.active && p.role === 'admin' ? u.user : null;
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
