// Utilitários compartilhados das funções (arquivos em _lib não viram rotas na Vercel).
import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS_URL = process.env.NEON_AUTH_JWKS_URL;
const jwks = JWKS_URL ? createRemoteJWKSet(new URL(JWKS_URL)) : null;
const AUTH_BASE = process.env.NEON_AUTH_BASE_URL;
export const sql = neon(process.env.DATABASE_URL);

export async function userId(req) {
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

export const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });


/** Papel da pessoa: 'admin', 'colab' (colaborador da equipe) ou 'user'. */
export async function roleOf(uid) {
  if (!uid) return 'user';
  const [u] = await sql`SELECT role, banned FROM neon_auth."user" WHERE id::text = ${uid}`;
  if (!u || u.banned) return 'user';
  const r = String(u.role || '').split(',').map(x => x.trim());
  return r.includes('admin') ? 'admin' : r.includes('colab') ? 'colab' : 'user';
}

export async function isAdmin(uid) {
  if (!uid) return false;
  const [u] = await sql`SELECT role, banned FROM neon_auth."user" WHERE id::text = ${uid}`;
  return !!u && !u.banned && String(u.role || '').split(',').map(x => x.trim()).includes('admin');
}

export async function getSetting(key, fallback) {
  const [r] = await sql`SELECT value FROM ft_settings WHERE key = ${key}`;
  return r ? r.value : fallback;
}

/** Escrita (POST etc.) vinda do navegador precisa ser do próprio site: o cabeçalho Origin, quando existe,
 *  tem de ser o mesmo endereço. Avisos servidor-a-servidor (Mercado Pago, cron) não mandam Origin. */
export function sameOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const o = req.headers.get('origin');
  if (!o || o === 'null') return !o;
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}

/** Envolve cada rota: bloqueia origem cruzada, procura padrões de ataque na URL e no corpo, e registra
 *  acessos negados, limites excedidos e erros no log de segurança (painel admin → Logs). */
export const safe = fn => async req => {
  const { audit, scan } = await import('./audit.js');
  if (!sameOrigin(req)) { await audit(req, 'seguranca', 'origem_bloqueada', { severity: 'alta', status: 403, detail: { origin: req.headers.get('origin') } }); return json({ error: 'forbidden_origin' }, 403); }
  let hits = scan(req.url);
  if (!['GET', 'HEAD'].includes(req.method)) { try { hits = [...new Set([...hits, ...scan(await req.clone().text())])]; } catch { /* corpo ilegível */ } }
  if (hits.length) await audit(req, 'seguranca', 'padrao_de_ataque', { severity: 'alta', detail: { tipos: hits.join(', ') } });
  try {
    const res = await fn(req);
    if (res.status === 403 || res.status === 429 || res.status >= 500)
      await audit(req, res.status >= 500 ? 'erro' : 'seguranca', res.status === 403 ? 'acesso_negado' : res.status === 429 ? 'limite_excedido' : 'erro_servidor', { severity: res.status >= 500 ? 'alta' : 'aviso', status: res.status });
    return res;
  } catch (e) {
    console.error('api_erro', e?.message || e);
    await audit(req, 'erro', 'excecao', { severity: 'alta', status: 500, detail: { msg: e?.message } });
    return json({ error: 'server' }, 500);
  }
};
