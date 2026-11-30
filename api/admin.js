// Painel admin: só usuários com papel "admin" no Neon Auth.
import { userId, sql, json, isAdmin, getSetting, safe } from './_lib/auth.js';

async function guard(req) {
  const uid = await userId(req);
  if (!uid) return { res: json({ error: 'unauthorized' }, 401) };
  if (!(await isAdmin(uid))) return { res: json({ error: 'forbidden' }, 403) };
  return { uid };
}

async function getHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  const users = await sql`
    SELECT u.id::text AS id, u.name, u.email, coalesce(u.role,'user') AS role, u."createdAt" AS created,
      (SELECT count(*) FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted)::int AS logs,
      (SELECT max(l.body->>'date') FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted) AS last,
      (SELECT max(s."updatedAt") FROM neon_auth.session s WHERE s."userId" = u.id) AS seen
    FROM neon_auth."user" u ORDER BY u."createdAt"`;
  const messages = await sql`SELECT id, created_at, name, email, subject, body, read FROM ft_messages ORDER BY created_at DESC LIMIT 100`;
  return json({ me: g.uid, signupOpen: await getSetting('signup_open', true), users, messages });
}

// { action: 'role', id, role: 'admin' | 'user' }  ou  { action: 'signup', open: boolean }
async function postHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action === 'role') {
    if (typeof b.id !== 'string' || !['admin', 'user'].includes(b.role)) return json({ error: 'bad_request' }, 400);
    if (b.id === g.uid && b.role !== 'admin') return json({ error: 'self_demote' }, 400);
    const r = await sql`UPDATE neon_auth."user" SET role = ${b.role}, "updatedAt" = now() WHERE id::text = ${b.id} RETURNING id`;
    if (!r.length) return json({ error: 'not_found' }, 404);
    return json({ ok: true });
  }
  if (b.action === 'signup') {
    const open = !!b.open;
    await sql`INSERT INTO ft_settings (key, value) VALUES ('signup_open', ${JSON.stringify(open)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, signupOpen: open });
  }
  if (b.action === 'msgread') {
    const id = parseInt(b.id); if (!id) return json({ error: 'bad_request' }, 400);
    await sql`UPDATE ft_messages SET read = ${!!b.read} WHERE id = ${id}`;
    return json({ ok: true });
  }
  return json({ error: 'bad_action' }, 400);
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
