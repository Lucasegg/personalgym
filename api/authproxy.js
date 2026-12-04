// Proxy do Neon Auth no próprio domínio do app: os cookies de sessão ficam "first-party"
// (funcionam no Safari/iPhone, que bloqueia cookies de terceiros).
// Também aplica regras do app: cadastros podem ser fechados no painel admin e há limite de tentativas.
import { createHash } from 'node:crypto';
import { getSetting, sql } from './_lib/auth.js';
import { audit, scan } from './_lib/audit.js';
const UPSTREAM = process.env.NEON_AUTH_BASE_URL;
const FWD_REQ = ['content-type', 'cookie', 'origin', 'authorization', 'accept', 'accept-language', 'user-agent', 'referer'];
const DROP_RES = ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection'];

// Limites (janela, máximo por IP, máximo por e-mail). Login conta só tentativas que falharam.
const LIMITS = {
  login: { win: '15 minutes', ip: 20, email: 8, failsOnly: true },
  signup: { win: '1 hour', ip: 10, email: 5, failsOnly: false },
  otp: { win: '1 hour', ip: 10, email: 5, failsOnly: false },
};
const kindOf = (sub, method) => method !== 'POST' ? null
  : sub === '/sign-in/email' ? 'login'
  : sub.startsWith('/sign-up') ? 'signup'
  : /^\/(email-otp\/(send-verification-otp|request-password-reset|reset-password)|forget-password)/.test(sub) ? 'otp' : null;
const salt = process.env.NEON_AUTH_JWKS_URL || 'personalgym';
const h = (v) => v ? createHash('sha256').update(salt + '|' + v).digest('hex').slice(0, 32) : null;
const tooMany = () => Response.json({ code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts. Muitas tentativas: aguarde alguns minutos e tente de novo.' }, { status: 429, headers: { 'retry-after': '600', 'cache-control': 'no-store' } });

async function overLimit(kind, ipH, emH) {
  const L = LIMITS[kind];
  const [r] = await sql`SELECT
      count(*) FILTER (WHERE ip_hash = ${ipH} AND (NOT ${L.failsOnly} OR NOT ok))::int AS by_ip,
      count(*) FILTER (WHERE email_hash = ${emH} AND (NOT ${L.failsOnly} OR NOT ok))::int AS by_email
    FROM ft_auth_attempts WHERE kind = ${kind} AND created_at > now() - ${L.win}::interval`;
  return (ipH && r.by_ip >= L.ip) || (emH && r.by_email >= L.email);
}

async function handler(req) {
  if (!UPSTREAM) return Response.json({ error: 'auth_not_configured' }, { status: 500 });
  const url = new URL(req.url);
  // vercel.json reescreve /api/auth/<caminho> para /api/authproxy?__p=<caminho>
  const p = url.searchParams.get('__p') || '';
  url.searchParams.delete('__p');
  if (!/^[A-Za-z0-9._\-\/]*$/.test(p) || p.includes('..')) { await audit(req, 'seguranca', 'caminho_invalido_login', { severity: 'alta', status: 400, detail: { p: p.slice(0, 120) } }); return Response.json({ error: 'bad_path' }, { status: 400 }); }
  const sub = p ? '/' + p.replace(/^\/+/, '') : '';
  if (sub.startsWith('/sign-up')) {
    let open = true;
    try { open = await getSetting('signup_open', true); } catch (e) { console.error('setting_erro', e?.message); }
    if (open === false) return Response.json({ code: 'SIGNUP_CLOSED', message: 'Novos cadastros estão fechados no momento.' }, { status: 403 });
  }
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const body = hasBody ? await req.arrayBuffer() : undefined;
  const kind = kindOf(sub, req.method);
  let ipH = null, emH = null;
  if (kind) {
    ipH = h((req.headers.get('x-forwarded-for') || '').split(',')[0].trim());
    try { const j = JSON.parse(new TextDecoder().decode(body)); emH = h(String(j.email || '').trim().toLowerCase()); } catch {}
    try { if (await overLimit(kind, ipH, emH)) { await audit(req, 'seguranca', kind === 'login' ? 'forca_bruta_login' : 'muitas_tentativas_' + kind, { severity: 'alta', status: 429 }); return tooMany(); } } catch (e) { console.error('limite_erro', e?.message); }
    const hits = scan(new TextDecoder().decode(body || new Uint8Array()));
    if (hits.length) await audit(req, 'seguranca', 'padrao_de_ataque', { severity: 'alta', detail: { tipos: hits.join(', '), em: kind } });
  }
  const headers = new Headers();
  for (const k of FWD_REQ) { const v = req.headers.get(k); if (v) headers.set(k, v); }
  const ip = req.headers.get('x-forwarded-for');
  if (ip) headers.set('x-forwarded-for', ip);
  const res = await fetch(UPSTREAM + sub + url.search, { method: req.method, headers, body, redirect: 'manual' });
  if (kind) {
    try {
      await sql`INSERT INTO ft_auth_attempts (kind, ip_hash, email_hash, ok) VALUES (${kind}, ${ipH}, ${emH}, ${res.ok})`;
      if (kind === 'login') await audit(req, res.ok ? 'acao' : 'seguranca', res.ok ? 'login' : 'login_falhou', { severity: res.ok ? 'info' : 'aviso', status: res.status });
      else await audit(req, 'acao', kind === 'signup' ? (res.ok ? 'cadastro' : 'cadastro_falhou') : 'codigo_por_email', { status: res.status });
      if (kind === 'signup' && res.ok) {
        let who = {}; try { who = JSON.parse(new TextDecoder().decode(body)); } catch { /* sem corpo */ }
        const { notifyAdmins } = await import('./_lib/notify.js');
        await notifyAdmins('cadastro', { title: 'Novo cadastro no GymGuia', body: `${String(who.name || 'Alguém').slice(0, 60)} (${String(who.email || '').slice(0, 120)}) acabou de criar a conta.` });
      }
      if (Math.random() < 0.05) await sql`DELETE FROM ft_auth_attempts WHERE created_at < now() - interval '1 day'`;
    } catch (e) { console.error('registro_erro', e?.message); }
  }
  const out = new Headers();
  res.headers.forEach((v, k) => { if (!DROP_RES.includes(k)) out.set(k, v); });
  for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    out.append('set-cookie', c.replace(/;\s*Domain=[^;]*/i, '').replace(/;\s*SameSite=None/i, '; SameSite=Lax'));
  }
  out.set('cache-control', 'no-store');
  return new Response(res.body, { status: res.status, headers: out });
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
