// Proxy do Neon Auth no próprio domínio do app: os cookies de sessão ficam "first-party"
// (funcionam no Safari/iPhone, que bloqueia cookies de terceiros).
// Também aplica a regra do admin: cadastros novos podem ser fechados no painel.
import { getSetting } from './_lib/auth.js';
const UPSTREAM = process.env.NEON_AUTH_BASE_URL;
const FWD_REQ = ['content-type', 'cookie', 'origin', 'authorization', 'accept', 'accept-language', 'user-agent', 'referer'];
const DROP_RES = ['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection'];

async function handler(req) {
  if (!UPSTREAM) return Response.json({ error: 'auth_not_configured' }, { status: 500 });
  const url = new URL(req.url);
  // vercel.json reescreve /api/auth/<caminho> para /api/authproxy?__p=<caminho>
  const p = url.searchParams.get('__p') || '';
  url.searchParams.delete('__p');
  if (!/^[A-Za-z0-9._\-\/]*$/.test(p) || p.includes('..')) return Response.json({ error: 'bad_path' }, { status: 400 });
  const sub = p ? '/' + p.replace(/^\/+/, '') : '';
  if (sub.startsWith('/sign-up')) {
    let open = true;
    try { open = await getSetting('signup_open', true); } catch (e) { console.error('setting_erro', e?.message); }
    if (open === false) return Response.json({ code: 'SIGNUP_CLOSED', message: 'Novos cadastros estão fechados no momento.' }, { status: 403 });
  }
  const headers = new Headers();
  for (const k of FWD_REQ) { const v = req.headers.get(k); if (v) headers.set(k, v); }
  const ip = req.headers.get('x-forwarded-for');
  if (ip) headers.set('x-forwarded-for', ip);
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const res = await fetch(UPSTREAM + sub + url.search, {
    method: req.method,
    headers,
    body: hasBody ? await req.arrayBuffer() : undefined,
    redirect: 'manual',
  });
  const out = new Headers();
  res.headers.forEach((v, k) => { if (!DROP_RES.includes(k)) out.set(k, v); });
  for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    out.append('set-cookie', c.replace(/;\s*Domain=[^;]*/i, '').replace(/;\s*SameSite=None/i, '; SameSite=Lax'));
  }
  out.set('cache-control', 'no-store');
  return new Response(res.body, { status: res.status, headers: out });
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE };
