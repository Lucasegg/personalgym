// API de sincronização: confere o JWT do Neon Auth e lê/grava os dados do próprio usuário.
import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS_URL = process.env.NEON_AUTH_JWKS_URL;
const jwks = JWKS_URL ? createRemoteJWKSet(new URL(JWKS_URL)) : null;
const sql = neon(process.env.DATABASE_URL);
const MAX_BODY = 200 * 1024;

async function userId(req) {
  const h = req.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token || !jwks) return null;
  try {
    // Assinatura conferida com as chaves públicas do Neon Auth deste projeto.
    const { payload } = await jwtVerify(token, jwks);
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req) {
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
export async function POST(req) {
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
