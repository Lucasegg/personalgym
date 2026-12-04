// Pagamento do acesso: situação do usuário, checkout avulso (Pix/cartão, 30 dias),
// assinatura mensal no cartão (renova sozinha) e conferência da volta do Mercado Pago.
import { userId, sql, json, safe } from './_lib/auth.js';
import { audit } from './_lib/audit.js';
import { ipHash, gymList, accessOf, createCheckout, checkOrders, mpReady, createSubscription, cancelSubscription, syncUserSubs } from './_lib/access.js';

// Endereços antigos: quando o domínio novo estiver no ar, o app manda quem abrir por eles para o novo.
const NEW_SITE = 'https://gymguia.com.br';
const OLD_HOSTS = ['personalgym-app.vercel.app', 'personalgym-khaki.vercel.app'];
let newOk = { at: 0, ok: false };
/** O domínio novo já responde com este app? (confere a cada 10 min) */
async function newSiteUp() {
  if (Date.now() - newOk.at < 600e3) return newOk.ok;
  let ok = false;
  try {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 4000);
    const r = await fetch(NEW_SITE + '/api/pay', { signal: c.signal, redirect: 'manual' }); clearTimeout(t);
    if (r.ok) { const d = await r.json(); ok = typeof d.paywall === 'boolean' && 'trial' in d; }
  } catch { ok = false; }
  newOk = { at: Date.now(), ok };
  return ok;
}
/** Endereço novo para onde mandar quem está num endereço antigo (ou null). */
async function moveTo(req) { return OLD_HOSTS.includes(new URL(req.url).host) && await newSiteUp() ? NEW_SITE : null; }

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;

/** GET: situação do usuário logado. Sem login: só preço e promoção para a tela inicial. */
async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) { const a = await accessOf(null); return json({ paywall: a.paywall, price: a.price, base: a.base, promo: a.promo, period: a.period, trial: a.trial, gyms: await gymList(), moveTo: await moveTo(req) }); }
  if (mpReady()) { try { await syncUserSubs(uid, 600); } catch (e) { console.error('sync_assinatura', e?.message); } }
  return json({ ...(await accessOf(uid, ipHash(req))), gyms: await gymList(), moveTo: await moveTo(req) });
}

/** POST { action: 'checkout' } → { url } | 'subscribe' { email? } → { url } | 'cancelsub' | 'check' { order? }. */
async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const origin = new URL(req.url).origin;
  if (['checkout', 'subscribe', 'cancelsub'].includes(b.action)) await audit(req, 'acao', { checkout: 'abriu_pagamento', subscribe: 'abriu_assinatura', cancelsub: 'cancelou_assinatura' }[b.action], { userId: uid });
  if (b.action === 'checkout' || b.action === 'subscribe') {
    const a = await accessOf(uid);
    if (b.action === 'checkout' ? !a.canRenew : !a.canSubscribe) return json({ error: 'already' }, 409);
    if (!mpReady()) return json({ error: 'mp_off' }, 503);
    const [u] = await sql`SELECT email FROM neon_auth."user" WHERE id::text = ${uid}`;
    try {
      if (b.action === 'checkout') return json({ url: await createCheckout(uid, u && u.email, origin) });
      // E-mail da conta do Mercado Pago de quem paga (pode ser diferente do e-mail do app).
      const email = typeof b.email === 'string' && EMAIL.test(b.email.trim()) ? b.email.trim().toLowerCase() : u && u.email;
      if (!email) return json({ error: 'email' }, 400);
      return json({ url: await createSubscription(uid, email, origin) });
    } catch (e) { console.error(b.action, e?.message); return json({ error: 'mp_error' }, 502); }
  }
  if (b.action === 'cancelsub') {
    if (!mpReady()) return json({ error: 'mp_off' }, 503);
    try { await cancelSubscription(uid); } catch (e) { console.error('cancelsub', e?.message); return json({ error: 'mp_error' }, 502); }
    return json(await accessOf(uid));
  }
  if (b.action === 'check') {
    if (mpReady()) { try { await checkOrders(uid, typeof b.order === 'string' ? b.order : null); } catch (e) { console.error('check', e?.message); } }
    return json(await accessOf(uid, ipHash(req)));
  }
  return json({ error: 'bad_action' }, 400);
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
