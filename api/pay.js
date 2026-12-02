// Pagamento do acesso: situação do usuário, abrir o checkout e conferir a volta do Mercado Pago.
import { userId, sql, json, safe } from './_lib/auth.js';
import { accessOf, createCheckout, checkOrders, mpReady } from './_lib/access.js';

/** GET: situação do usuário logado. Sem login: só { paywall, price, period } para a tela inicial. */
async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) { const a = await accessOf(null); return json({ paywall: a.paywall, price: a.price, base: a.base, promo: a.promo, period: a.period }); }
  return json(await accessOf(uid));
}

/** POST { action: 'checkout' } → { url }   |   { action: 'check', order? } → situação atualizada. */
async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action === 'checkout') {
    const a = await accessOf(uid);
    if (!a.canRenew) return json({ error: 'already' }, 409);
    if (!mpReady()) return json({ error: 'mp_off' }, 503);
    const [u] = await sql`SELECT email FROM neon_auth."user" WHERE id::text = ${uid}`;
    try { return json({ url: await createCheckout(uid, u && u.email, new URL(req.url).origin) }); }
    catch (e) { console.error('checkout', e?.message); return json({ error: 'mp_error' }, 502); }
  }
  if (b.action === 'check') {
    if (mpReady()) { try { await checkOrders(uid, typeof b.order === 'string' ? b.order : null); } catch (e) { console.error('check', e?.message); } }
    return json(await accessOf(uid));
  }
  return json({ error: 'bad_action' }, 400);
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
