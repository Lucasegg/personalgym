// Acesso pago ao app: quem pode entrar, preço e integração com o Mercado Pago (Checkout Pro).
// Regra de ouro: nada é liberado pelo que o navegador ou o aviso (webhook) dizem — o servidor
// sempre busca o pagamento na API do Mercado Pago e confere status, moeda, valor e pedido.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql, isAdmin, getSetting } from './auth.js';

const MP = 'https://api.mercadopago.com';
export const DEFAULT_PRICE = 1500; // R$ 15,00

/** O Mercado Pago está configurado neste ambiente? */
export const mpReady = () => !!process.env.MERCADOPAGO_ACCESS_TOKEN;

/** Cobrança ligada? (o admin liga no painel) */
export async function paywallOn() { return (await getSetting('paywall', false)) === true; }

/** Preço atual em centavos. */
export async function priceCents() { const p = Number(await getSetting('price_cents', DEFAULT_PRICE)); return Number.isInteger(p) && p >= 100 ? p : DEFAULT_PRICE; }

/** Situação de acesso do usuário: { paywall, has, kind, price, mp }. Admin sempre tem acesso. */
export async function accessOf(uid) {
  const [on, price] = await Promise.all([paywallOn(), priceCents()]);
  const out = { paywall: on, price, mp: mpReady(), has: true, kind: null };
  if (!uid) return { ...out, has: false };
  const [a] = await sql`SELECT kind FROM ft_access WHERE user_id = ${uid}`;
  if (a) out.kind = a.kind;
  if (!on || a) return out;
  if (await isAdmin(uid)) { out.kind = 'admin'; return out; }
  return { ...out, has: false };
}

/** Chamada autenticada à API do Mercado Pago. */
async function mp(path, init = {}) {
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!token) throw new Error('mp_not_configured');
  const r = await fetch(MP + path, { ...init, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) { const t = (await r.text().catch(() => '')).slice(0, 300); throw new Error(`mp_${r.status} ${path.split('?')[0]}: ${t}`); }
  return r.json();
}

const mpDate = d => new Date(d).toISOString().replace('Z', '+00:00');

/** Cria (ou reaproveita) o pedido aberto do usuário e devolve o link do checkout. */
export async function createCheckout(uid, email, origin) {
  const price = await priceCents();
  let [o] = await sql`SELECT id FROM ft_orders WHERE user_id = ${uid} AND status = 'aberto' AND price_cents = ${price} AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 1`;
  if (!o) [o] = await sql`INSERT INTO ft_orders (user_id, price_cents) VALUES (${uid}, ${price}) RETURNING id`;
  const back = `${origin}/?pedido=${o.id}`;
  const exp = new Date(Date.now() + 2 * 3600e3);
  const pref = await mp('/checkout/preferences', {
    method: 'POST',
    headers: { 'x-idempotency-key': `pref-${o.id}-${Math.floor(Date.now() / 600e3)}` },
    body: JSON.stringify({
      items: [{ id: 'acesso', title: 'PersonalGym · acesso ao app', description: 'Acesso à sua ficha de treino personalizada', quantity: 1, currency_id: 'BRL', unit_price: price / 100 }],
      external_reference: o.id,
      payer: email ? { email } : undefined,
      back_urls: { success: back, pending: back, failure: back },
      auto_return: 'approved',
      notification_url: `${origin}/api/mpwebhook`,
      statement_descriptor: 'PERSONALGYM',
      expires: true, expiration_date_to: mpDate(exp),
      payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }], installments: 1, default_installments: 1 },
    }),
  });
  await sql`UPDATE ft_orders SET mp_pref_id = ${pref.id} WHERE id = ${o.id}`;
  return pref.init_point;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Confere um pagamento buscado na API e atualiza pedido e acesso. Devolve o status do pedido. */
export async function applyPayment(pg) {
  const ref = String(pg.external_reference || '');
  if (!UUID.test(ref)) return null;
  const [o] = await sql`SELECT id, user_id, status, price_cents FROM ft_orders WHERE id = ${ref}::uuid`;
  if (!o) return null;
  if (pg.status === 'approved') {
    if (pg.currency_id !== 'BRL' || Math.round(Number(pg.transaction_amount) * 100) !== o.price_cents) return o.status;
    await sql`UPDATE ft_orders SET status = 'pago', mp_payment_id = ${String(pg.id)}, method = ${pg.payment_type_id || null}, paid_at = coalesce(paid_at, now()) WHERE id = ${o.id} AND status <> 'estornado'`;
    await sql`INSERT INTO ft_access (user_id, kind, order_id) VALUES (${o.user_id}, 'pago', ${o.id}) ON CONFLICT (user_id) DO NOTHING`;
    return 'pago';
  }
  if (pg.status === 'refunded' || pg.status === 'charged_back') {
    await sql`UPDATE ft_orders SET status = 'estornado' WHERE id = ${o.id}`;
    await sql`DELETE FROM ft_access WHERE user_id = ${o.user_id} AND kind = 'pago' AND order_id = ${o.id}`;
    return 'estornado';
  }
  return o.status;
}

/** Busca um pagamento pelo id (vindo do aviso) e aplica. */
export async function confirmPaymentId(id) {
  if (!/^\d{1,20}$/.test(String(id))) return null;
  return applyPayment(await mp('/v1/payments/' + id));
}

/** Procura no Mercado Pago os pagamentos dos pedidos do usuário (volta do checkout ou "já paguei"). */
export async function checkOrders(uid, orderId) {
  const orders = orderId && UUID.test(orderId)
    ? await sql`SELECT id FROM ft_orders WHERE id = ${orderId}::uuid AND user_id = ${uid}`
    : await sql`SELECT id FROM ft_orders WHERE user_id = ${uid} AND status = 'aberto' ORDER BY created_at DESC LIMIT 3`;
  for (const o of orders) {
    const r = await mp(`/v1/payments/search?external_reference=${o.id}&sort=date_created&criteria=desc`);
    const list = r.results || [];
    const best = list.find(x => x.status === 'refunded' || x.status === 'charged_back') || list.find(x => x.status === 'approved');
    if (best) await applyPayment(best);
  }
}

/** Assinatura do aviso (x-signature, HMAC-SHA256 do manifesto oficial). Sem segredo configurado, aceita:
 *  mesmo assim nada é liberado sem consultar a API com a nossa chave. */
export function signatureOk(xSig, xReqId, dataId, secret = process.env.MERCADOPAGO_WEBHOOK_SECRET) {
  if (!secret) return true;
  if (!xSig) return false;
  const p = Object.fromEntries(xSig.split(',').map(s => s.trim().split('=')));
  if (!p.ts || !p.v1) return false;
  const man = `id:${String(dataId).toLowerCase()};${xReqId ? `request-id:${xReqId};` : ''}ts:${p.ts};`;
  const a = Buffer.from(createHmac('sha256', secret).update(man).digest('hex')), b = Buffer.from(p.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
