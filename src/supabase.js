import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
);

/** Call a Netlify function as the signed-in user (functions verify the admin JWT). */
export async function callFn(name) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`/.netlify/functions/${name}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${data.session?.access_token}` },
  });
  if (!res.ok && res.status !== 202) throw new Error(`${name}: ${res.status}`);
  return res.status === 202 ? { started: true } : res.json();
}
