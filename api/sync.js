// API de sincronização: identifica o usuário (JWT ou cookie de sessão) e lê/grava só os dados dele.
import { userId, sql, json, roleOf, safe } from './_lib/auth.js';
import { accessOf, ipHash } from './_lib/access.js';

const MAX_BODY = 200 * 1024;

async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  const access = await accessOf(uid, ipHash(req));
  if (new URL(req.url).searchParams.get('rank') === '1') {
    if (!access.has) return json({ error: 'payment_required' }, 402);
    const { rankResponse } = await import('./_lib/rank.js');
    return rankResponse(req, uid);
  }
  // Sem acesso (cobrança ligada e não pagou): não entrega dados; o app mostra a tela de pagamento.
  if (!access.has) return json({ isAdmin: false, role: 'user', access, state: null, stateUpdatedAt: 0, logs: [], deleted: [] });
  const [st] = await sql`SELECT body, updated_at FROM ft_state WHERE user_id = ${uid}`;
  const logs = await sql`SELECT id, body, deleted FROM ft_logs WHERE user_id = ${uid}`;
  return json({
    ...(await (async () => { const role = await roleOf(uid); return { isAdmin: role === 'admin', role }; })()),
    access,
    state: st ? st.body : null,
    stateUpdatedAt: st ? Number(st.updated_at) : 0,
    logs: logs.filter(l => !l.deleted).map(l => l.body),
    deleted: logs.filter(l => l.deleted).map(l => l.id),
  });
}

// Corpo: { state?, stateUpdatedAt?, logs?: [...], deleted?: [ids] }
async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  if (!(await accessOf(uid)).has) return json({ error: 'payment_required' }, 402);
  const text = await req.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let b;
  try { b = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.state && typeof b.state === 'object') {
    const t = Number(b.stateUpdatedAt) || Date.now();
    await sql`INSERT INTO ft_state (user_id, body, updated_at) VALUES (${uid}, ${JSON.stringify(b.state)}, ${t})
      ON CONFLICT (user_id) DO UPDATE SET body = EXCLUDED.body, updated_at = EXCLUDED.updated_at
      WHERE ft_state.updated_at <= EXCLUDED.updated_at`;
  }
  for (const l of Array.isArray(b.logs) ? b.logs.slice(0, 200) : []) {
    if (!l || typeof l.id !== 'string' || l.id.length > 40) continue;
    await sql`INSERT INTO ft_logs (user_id, id, body) VALUES (${uid}, ${l.id}, ${JSON.stringify(l)})
      ON CONFLICT (user_id, id) DO UPDATE SET body = EXCLUDED.body, updated_at = now()
      WHERE NOT ft_logs.deleted AND coalesce((EXCLUDED.body->>'u')::bigint, 0) > coalesce((ft_logs.body->>'u')::bigint, 0)`;
  }
  for (const id of Array.isArray(b.deleted) ? b.deleted.slice(0, 200) : []) {
    if (typeof id !== 'string' || id.length > 40) continue;
    await sql`INSERT INTO ft_logs (user_id, id, body, deleted) VALUES (${uid}, ${id}, '{}', true)
      ON CONFLICT (user_id, id) DO UPDATE SET deleted = true, body = '{}', updated_at = now()`;
  }
  return json({ ok: true });
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
