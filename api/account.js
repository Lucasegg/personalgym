// Conta do próprio usuário (LGPD, art. 18): exclusão definitiva da conta e de todos os dados.
import { userId, sql, json, isAdmin, safe } from './_lib/auth.js';

async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action !== 'delete' || b.confirm !== 'EXCLUIR') return json({ error: 'bad_request' }, 400);
  if (await isAdmin(uid)) {
    const [r] = await sql`SELECT count(*)::int AS n FROM neon_auth."user" WHERE role LIKE '%admin%' AND id::text <> ${uid}`;
    if (!r.n) return json({ error: 'last_admin' }, 400);
  }
  // função SECURITY DEFINER no banco: apaga treinos, estado, mensagens e o usuário (sessões em cascata)
  await sql`SELECT public.ft_delete_user(${uid})`;
  return json({ ok: true });
}

export const POST = safe(postHandler);
