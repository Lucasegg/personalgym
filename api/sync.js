// API de sincronização: confere o JWT do Neon Auth e lê/grava os dados do próprio usuário.
import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS_URL = process.env.NEON_AUTH_JWKS_URL;
const jwks = JWKS_URL ? createRemoteJWKSet(new URL(JWKS_URL)) : null;
const AUTH_BASE = process.env.NEON_AUTH_BASE_URL;
const sql = neon(process.env.DATABASE_URL);
const MAX_BODY = 200 * 1024;

async function userId(req) {
  const h = req.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  // 1) JWT do Neon Auth (assinatura conferida com as chaves públicas do projeto)
  if (token && jwks && token.split('.').length === 3) {
    try {
      const { payload } = await jwtVerify(token, jwks);
      if (typeof payload.sub === 'string') return payload.sub;
    } catch (e) { console.warn('jwt_invalido', e?.code || e?.message); }
  }
  // 2) Cookie de sessão (mesmo domínio, via proxy /api/auth): confirma a sessão no Neon Auth
  const cookie = req.headers.get('cookie');
  if ((cookie || token) && AUTH_BASE) {
    try {
      const headers = { accept: 'application/json', origin: new URL(req.url).origin };
      if (cookie) headers.cookie = cookie;
      if (token) headers.authorization = 'Bearer ' + token;
      const r = await fetch(AUTH_BASE + '/get-session', { headers });
      if (r.ok) {
        const d = await r.json();
        const id = d?.user?.id || d?.session?.userId;
        if (typeof id === 'string') return id;
      } else console.warn('get_session_status', r.status);
    } catch (e) { console.error('get_session_falhou', e?.message); }
  }
  return null;
}

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  const [st] = await sql`SELECT body, updated_at FROM ft_state WHERE user_id = ${uid}`;
  const logs = await sql`SELECT id, body, deleted FROM ft_logs WHERE user_id = ${uid}`;
  return json({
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
      ON CONFLICT (user_id, id) DO NOTHING`;
  }
  for (const id of Array.isArray(b.deleted) ? b.deleted.slice(0, 200) : []) {
    if (typeof id !== 'string' || id.length > 40) continue;
    await sql`INSERT INTO ft_logs (user_id, id, body, deleted) VALUES (${uid}, ${id}, '{}', true)
      ON CONFLICT (user_id, id) DO UPDATE SET deleted = true, body = '{}', updated_at = now()`;
  }
  return json({ ok: true });
}

const safe = fn => async req => {
  try { return await fn(req); }
  catch (e) { console.error('sync_erro', e?.message || e); return json({ error: 'server' }, 500); }
};
export const GET = safe(getHandler);
export const POST = safe(postHandler);
