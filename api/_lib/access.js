// Acesso pago ao app: quem pode entrar, preço e integração com o Mercado Pago (Checkout Pro).
// Regra de ouro: nada é liberado pelo que o navegador ou o aviso (webhook) dizem — o servidor
// sempre busca o pagamento na API do Mercado Pago e confere status, moeda, valor e pedido.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql, isAdmin, roleOf, getSetting } from './auth.js';
import { createHash } from 'node:crypto';

/** Hash do IP de quem fez a requisição (não guardamos o IP em si). */
export const ipHash = req => { const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim(); return ip ? createHash('sha256').update((process.env.NEON_AUTH_JWKS_URL || 'gymguia') + '|' + ip).digest('hex').slice(0, 32) : null; };

const MP = 'https://api.mercadopago.com';
export const DEFAULT_PRICE = 1500; // R$ 15,00 por mês
export const DAYS = 30;            // cada pagamento libera 30 dias (mensalidade)
export const RENEW_DAYS = 7;       // dá para renovar a partir de 7 dias antes de vencer
export const DEFAULT_PROMO = { price: 999, months: 3 }; // promoção: as 3 primeiras mensalidades a R$ 9,99
export const DEFAULT_TRIAL = 7;   // teste grátis: dias para conta nova (0 = sem teste)
export const GRACE_DAYS = 3;
// Redes de academia oferecidas na lista do app, com a cor da marca (null = cor automática pelo nome até o admin definir).
export const DEFAULT_GYMS = [['Smart Fit', '#ffb612', '#111111'], ['Bluefit', '#0057b8'], ['Gaviões', '#d7192d', '#ffffff'], ['SkyFit', '#0b4ea2', '#d7192d'],
  ['Selfit', '#f26a21', '#ffffff'], ['Panobianco', '#f47920', '#111111'], ['Bio Ritmo', '#d7192d'], ['Bodytech', null], ['Fórmula Academia', null], ['Just Fit', null],
  ['Pratique Fitness', null], ['Cia Athletica', null], ['Ironberg', null], ["Gold's Gym", null]].map(([n, c, c2]) => ({ n, c, c2: c2 || null }));
/** Lista de redes e cores (editável no painel admin). */
export async function gymList() {
  const g = await getSetting('gyms', null);
  return Array.isArray(g) ? g.filter(x => x && typeof x.n === 'string').map(x => ({ n: x.n.slice(0, 40), c: /^#[0-9a-f]{6}$/i.test(x.c || '') ? x.c.toLowerCase() : null, c2: /^#[0-9a-f]{6}$/i.test(x.c2 || '') ? x.c2.toLowerCase() : null })) : DEFAULT_GYMS;
}       // assinatura no cartão ativa: tolerância enquanto a cobrança do mês é processada
export const REF_DAYS = 30;        // indicação: dias ganhos por amigo que pagou a 1ª mensalidade
export const REF_MAX_YEAR = 12;    // limite de recompensas por indicação em 12 meses
export const REF_WAIT_DAYS = 7;    // a recompensa sai 7 dias depois do pagamento do amigo (prazo de arrependimento, CDC art. 49)

/** Hash do e-mail normalizado: minúsculas, sem "+apelido" e, no Gmail, sem pontos (a mesma caixa de entrada). */
export function emailHash(email) {
  const e = String(email || '').trim().toLowerCase(), at = e.lastIndexOf('@');
  if (at < 1) return null;
  let user = e.slice(0, at).split('+')[0], dom = e.slice(at + 1);
  if (dom === 'googlemail.com') dom = 'gmail.com';
  if (dom === 'gmail.com') user = user.replace(/\./g, '');
  return createHash('sha256').update('em|' + user + '@' + dom).digest('hex').slice(0, 40);
}
/** Quem pagou (CPF/CNPJ, conta do Mercado Pago, cartão, e-mail de pagamento) em códigos (hash), separados por vírgula. */
export function payerHash(pg) {
  const p = (pg && pg.payer) || {}, c = (pg && pg.card) || {};
  const doc = p.identification && p.identification.number ? 'doc:' + String(p.identification.number).replace(/\D/g, '') : null;
  const parts = [doc && doc.length > 6 ? doc : null, p.id ? 'mp:' + p.id : null,
    c.last_four_digits ? 'card:' + (c.first_six_digits || '') + c.last_four_digits + (c.expiration_month || '') + (c.expiration_year || '') : null,
    p.email ? 'em:' + emailHash(p.email) : null].filter(Boolean);
  return parts.length ? parts.map(x => createHash('sha256').update(x).digest('hex').slice(0, 24)).join(',') : null;
}
const SUB_STATUS = { pending: 'pendente', authorized: 'ativa', paused: 'pausada', cancelled: 'cancelada' };

/** O Mercado Pago está configurado neste ambiente? */
export const mpReady = () => !!process.env.MERCADOPAGO_ACCESS_TOKEN;

/** Cobrança ligada? (o admin liga no painel) */
export async function paywallOn() { return (await getSetting('paywall', false)) === true; }

/** Preço atual em centavos. */
export async function priceCents() { const p = Number(await getSetting('price_cents', DEFAULT_PRICE)); return Number.isInteger(p) && p >= 100 ? p : DEFAULT_PRICE; }

/** Promoção de entrada: { price, months } (months 0 = sem promoção). */
export async function promoCfg() {
  const p = Number(await getSetting('promo_price_cents', DEFAULT_PROMO.price)), m = Number(await getSetting('promo_months', DEFAULT_PROMO.months));
  return { price: Number.isInteger(p) && p >= 100 ? p : DEFAULT_PROMO.price, months: Number.isInteger(m) && m >= 0 && m <= 24 ? m : DEFAULT_PROMO.months };
}

/** Dias de teste grátis para contas novas (configurável no painel). */
export async function trialDays() { const d = Number(await getSetting('trial_days', DEFAULT_TRIAL)); return Number.isInteger(d) && d >= 0 && d <= 30 ? d : DEFAULT_TRIAL; }

/** Conta nova (sem acesso registrado e sem nenhum pagamento): começa o teste grátis uma única vez. */
async function startTrial(uid, ipH) {
  const days = await trialDays();
  if (!days || (await roleOf(uid)) !== 'user') return null;
  // Contra contas falsas em série: só com e-mail confirmado e no máximo 3 testes por rede (IP) em 30 dias.
  const [u] = await sql`SELECT "emailVerified" AS ok, email FROM neon_auth."user" WHERE id::text = ${uid}`;
  if (!u || !u.ok) return { verify: true };
  const eh = emailHash(u.email);
  if (eh) { const [m] = await sql`SELECT 1 FROM ft_email_marks WHERE email_hash = ${eh} AND kind = 'teste'`; if (m) return null; } // esse e-mail já usou o teste
  if (ipH) {
    const [c] = await sql`SELECT count(*)::int AS n FROM ft_auth_attempts WHERE kind = 'trial' AND ip_hash = ${ipH} AND created_at > now() - interval '30 days'`;
    if (c.n >= 3) return null;
  }
  const [o] = await sql`SELECT 1 FROM ft_orders WHERE user_id = ${uid} AND status IN ('pago', 'estornado') LIMIT 1`;
  if (o) return null;
  const [a] = await sql`INSERT INTO ft_access (user_id, kind, note, expires_at) VALUES (${uid}, 'teste', 'teste grátis', now() + make_interval(days => ${days}))
    ON CONFLICT (user_id) DO NOTHING RETURNING kind, expires_at`;
  if (a && ipH) await sql`INSERT INTO ft_auth_attempts (kind, ip_hash, ok) VALUES ('trial', ${ipH}, true)`;
  if (a && eh) await sql`INSERT INTO ft_email_marks (email_hash, kind) VALUES (${eh}, 'teste') ON CONFLICT DO NOTHING`;
  return a || null;
}

/** Preço da próxima mensalidade do usuário: promocional enquanto ele tiver menos de N pagamentos aprovados. */
export async function priceFor(uid) {
  const [base, promo] = await Promise.all([priceCents(), promoCfg()]);
  let paid = 0;
  if (uid) { const [r] = await sql`SELECT count(*)::int AS n FROM ft_orders WHERE user_id = ${uid} AND status = 'pago'`; paid = r.n; }
  const promoLeft = promo.months > 0 && promo.price < base ? Math.max(0, promo.months - paid) : 0;
  return { price: promoLeft ? promo.price : base, base, promo: promo.months > 0 && promo.price < base ? promo : null, promoLeft, paid };
}

/** Situação de acesso do usuário: { paywall, has, kind, price, mp, expires, days, canRenew }.
 *  Mensalidade: acesso "pago" vale até expires; cortesia e conta antiga não vencem; admin sempre entra. */
export async function accessOf(uid, ipH = null) {
  const [on, pf] = await Promise.all([paywallOn(), priceFor(uid)]);
  const out = { trial: await trialDays(), paywall: on, price: pf.price, base: pf.base, promo: pf.promo, promoLeft: pf.promoLeft, paidCount: pf.paid, period: DAYS, mp: mpReady(), has: true, kind: null, expires: null, days: null, canRenew: false };
  if (!uid) return { ...out, has: false };
  let [[a], sub] = await Promise.all([sql`SELECT kind, expires_at FROM ft_access WHERE user_id = ${uid}`, currentSub(uid)]);
  if (!a && on) { const t = await startTrial(uid, ipH); if (t && t.verify) out.verify = true; else a = t; }
  if (a) {
    out.kind = a.kind;
    if (a.expires_at) { out.expires = new Date(a.expires_at).toISOString(); out.days = Math.ceil((new Date(a.expires_at) - Date.now()) / 864e5); }
  }
  if (sub) out.sub = { id: sub.id, status: sub.status, amount: sub.amount_cents, next: sub.next_at ? new Date(sub.next_at).toISOString() : null, email: maskEmail(sub.payer_email) };
  const subOn = !!sub && sub.status === 'ativa';
  // Assinatura ativa: alguns dias de tolerância depois do vencimento, enquanto o cartão é cobrado.
  const limit = a && a.expires_at ? new Date(a.expires_at).getTime() + (subOn ? GRACE_DAYS * 864e5 : 0) : 0;
  const valid = !!a && (!a.expires_at || limit > Date.now());
  out.canRenew = on && !subOn && (!valid || ((a.kind === 'pago' || a.kind === 'teste') && out.days <= RENEW_DAYS));
  out.canSubscribe = on && !subOn && (!a || a.kind === 'pago' || a.kind === 'teste' || !valid);
  const role = await roleOf(uid);
  if (role !== 'user') { out.kind = role; out.has = true; out.canRenew = false; out.canSubscribe = false; return out; } // admin e colaborador da equipe entram sem pagar
  if (!on || valid) return out;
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
  const pf = await priceFor(uid), price = pf.price;
  const title = pf.promoLeft ? `GymGuia · mensalidade promocional (${pf.paid + 1}/${pf.promo.months})` : 'GymGuia · mensalidade (30 dias)';
  let [o] = await sql`SELECT id FROM ft_orders WHERE user_id = ${uid} AND status = 'aberto' AND price_cents = ${price} AND created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 1`;
  if (!o) [o] = await sql`INSERT INTO ft_orders (user_id, price_cents, days) VALUES (${uid}, ${price}, ${DAYS}) RETURNING id`;
  const back = `${origin}/?pedido=${o.id}`;
  const exp = new Date(Date.now() + 2 * 3600e3);
  const pref = await mp('/checkout/preferences', {
    method: 'POST',
    headers: { 'x-idempotency-key': `pref-${o.id}-${Math.floor(Date.now() / 600e3)}` },
    body: JSON.stringify({
      items: [{ id: pf.promoLeft ? 'mensalidade_promo' : 'mensalidade', title, description: 'Acesso de 30 dias à sua ficha de treino personalizada', quantity: 1, currency_id: 'BRL', unit_price: price / 100 }],
      external_reference: o.id,
      payer: email ? { email } : undefined,
      back_urls: { success: back, pending: back, failure: back },
      auto_return: 'approved',
      notification_url: `${origin}/api/mpwebhook`,
      statement_descriptor: 'GYMGUIA',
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
  if (ref.startsWith('sub-') && UUID.test(ref.slice(4))) {
    const [sub] = await sql`SELECT * FROM ft_subs WHERE id = ${ref.slice(4)}::uuid`;
    return sub ? applySubPayment(sub, pg) : null;
  }
  if (!UUID.test(ref)) return null;
  const [o] = await sql`SELECT id, user_id, status, price_cents FROM ft_orders WHERE id = ${ref}::uuid`;
  if (!o) return null;
  if (pg.status === 'approved') {
    if (pg.currency_id !== 'BRL' || Math.round(Number(pg.transaction_amount) * 100) !== o.price_cents) return o.status;
    // Só a primeira confirmação de cada pedido soma dias (avisos repetidos não estendem de novo).
    const done = await sql`UPDATE ft_orders SET status = 'pago', mp_payment_id = ${String(pg.id)}, method = ${pg.payment_type_id || null}, payer_hash = ${payerHash(pg)}, paid_at = now() WHERE id = ${o.id} AND status = 'aberto' RETURNING days`;
    if (done.length) await afterPaid(o.user_id, o.id, done[0].days || DAYS);
    return 'pago';
  }
  if (pg.status === 'refunded' || pg.status === 'charged_back') {
    // Estorno ou contestação: tira os dias que aquele pagamento deu.
    const undone = await sql`UPDATE ft_orders SET status = 'estornado' WHERE id = ${o.id} AND status = 'pago' RETURNING days`;
    if (undone.length) await afterRefund(o.user_id, o.id, undone[0].days || DAYS);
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
  await syncUserSubs(uid);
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

// ───────────────────────── dias de acesso, estorno e indicação ─────────────────────────

/** Soma dias ao acesso pago (antes de vencer: a partir do vencimento; vencido: a partir de hoje).
 *  Não mexe em cortesia nem conta antiga (que não vencem). */
async function addDays(uid, days, orderId = null) {
  await sql`INSERT INTO ft_access (user_id, kind, order_id, expires_at) VALUES (${uid}, 'pago', ${orderId}, now() + make_interval(days => ${days}))
    ON CONFLICT (user_id) DO UPDATE SET kind = 'pago', order_id = coalesce(EXCLUDED.order_id, ft_access.order_id), granted_at = now(),
      expires_at = greatest(coalesce(ft_access.expires_at, now()), now()) + make_interval(days => ${days})
    WHERE ft_access.kind NOT IN ('cortesia', 'antigo') OR ft_access.expires_at IS NOT NULL`;
}

/** Pagamento aprovado pela primeira vez: libera os dias e recompensa quem indicou. */
async function afterPaid(uid, orderId, days) {
  await addDays(uid, days, orderId);
  { const { audit } = await import('./audit.js'); await audit(null, 'acao', 'pagamento_aprovado', { userId: uid, detail: { pedido: String(orderId).slice(0, 8), dias: days } }); }
  try {
    const [[o], [u]] = await Promise.all([sql`SELECT price_cents, sub_id, method FROM ft_orders WHERE id = ${orderId}::uuid`, sql`SELECT name, email FROM neon_auth."user" WHERE id::text = ${uid}`]);
    const { notifyAdmins } = await import('./notify.js');
    await notifyAdmins('pagamento', { title: `Pagamento aprovado: R$ ${((o && o.price_cents || 0) / 100).toFixed(2).replace('.', ',')}`, body: `${(u && (u.name || u.email)) || 'Um usuário'} pagou ${o && o.sub_id ? 'a mensalidade (renovação automática no cartão)' : 'a mensalidade' + (o && o.method ? ' (' + o.method + ')' : '')}. Acesso liberado por ${days} dias.` });
  } catch (e) { console.error('aviso_pagamento', e?.message); }
  try { await rewardReferral(uid, orderId); } catch (e) { console.error('indicacao', e?.message); }
}

/** Estorno: tira os dias daquele pagamento e desfaz a recompensa de indicação ligada a ele. */
async function afterRefund(uid, orderId, days) {
  { const { audit } = await import('./audit.js'); await audit(null, 'seguranca', 'estorno_ou_contestacao', { severity: 'aviso', userId: uid, detail: { pedido: String(orderId).slice(0, 8) } }); }
  await sql`UPDATE ft_access SET expires_at = expires_at - make_interval(days => ${days}) WHERE user_id = ${uid} AND kind = 'pago' AND expires_at IS NOT NULL`;
  const [old] = await sql`SELECT referrer, status FROM ft_referrals WHERE order_id = ${orderId}::uuid AND status IN ('aguardando', 'premiada')`;
  if (old) {
    await sql`UPDATE ft_referrals SET status = 'cancelada', reason = 'estorno', rewarded_at = NULL WHERE order_id = ${orderId}::uuid`;
    if (old.status === 'premiada') await sql`UPDATE ft_access SET expires_at = expires_at - make_interval(days => ${REF_DAYS}) WHERE user_id = ${old.referrer} AND kind = 'pago' AND expires_at IS NOT NULL`;
  }
}

/** 1º pagamento de quem foi indicado: confere fraude e deixa a recompensa aguardando o prazo de 7 dias. */
async function rewardReferral(uid, orderId) {
  const [r] = await sql`UPDATE ft_referrals SET status = 'aguardando', order_id = ${orderId}::uuid WHERE referred = ${uid} AND status = 'pendente' RETURNING referrer, email_hash`;
  if (!r) return;
  const why = await referralFraud(r.referrer, uid, orderId, r.email_hash);
  const { audit } = await import('./audit.js');
  if (why) {
    await sql`UPDATE ft_referrals SET status = 'bloqueada', reason = ${why} WHERE referred = ${uid}`;
    await audit(null, 'seguranca', 'indicacao_bloqueada', { severity: 'alta', userId: uid, detail: { motivo: why } });
  }
}

/** Sinais de autoindicação: mesmo pagador (CPF, conta MP, cartão ou e-mail de pagamento) ou mesmo e-mail normalizado. */
async function referralFraud(referrer, referred, orderId, refEmailHash) {
  const [[mine], theirs, [ru]] = await Promise.all([
    sql`SELECT payer_hash FROM ft_orders WHERE id = ${orderId}::uuid`,
    sql`SELECT payer_hash FROM ft_orders WHERE user_id = ${referrer} AND payer_hash IS NOT NULL`,
    sql`SELECT email FROM neon_auth."user" WHERE id::text = ${referrer}`,
  ]);
  if (ru && refEmailHash && emailHash(ru.email) === refEmailHash) return 'mesmo_email';
  const a = new Set(String(mine && mine.payer_hash || '').split(',').filter(Boolean));
  if (a.size && theirs.some(o => String(o.payer_hash).split(',').some(x => a.has(x)))) return 'mesmo_pagador';
  return null;
}

/** Tarefa diária: libera 30 dias para quem indicou quando o pagamento do amigo completou 7 dias sem estorno. */
export async function processReferrals() {
  const rows = await sql`SELECT r.referred, r.referrer, r.order_id FROM ft_referrals r JOIN ft_orders o ON o.id = r.order_id
    WHERE r.status = 'aguardando' AND o.status = 'pago' AND o.paid_at < now() - make_interval(days => ${REF_WAIT_DAYS})`;
  const { audit } = await import('./audit.js'), { notify } = await import('./notify.js');
  let n = 0;
  for (const r of rows) {
    const [c] = await sql`SELECT count(*)::int AS n FROM ft_referrals WHERE referrer = ${r.referrer} AND status = 'premiada' AND rewarded_at > now() - interval '365 days'`;
    if (c.n >= REF_MAX_YEAR) { await sql`UPDATE ft_referrals SET status = 'bloqueada', reason = 'limite_anual' WHERE referred = ${r.referred}`; continue; }
    const up = await sql`UPDATE ft_referrals SET status = 'premiada', rewarded_at = now() WHERE referred = ${r.referred} AND status = 'aguardando' RETURNING 1`;
    if (!up.length) continue;
    await addDays(r.referrer, REF_DAYS); n++;
    await audit(null, 'acao', 'indicacao_premiada', { userId: r.referrer });
    await notify(r.referrer, 'indicacao', String(r.order_id), { title: 'Você ganhou 30 dias no GymGuia!', body: 'Um amigo que você indicou ativou a conta. Somamos 30 dias ao seu acesso.', url: '/#indique', button: 'Ver minhas indicações' }, { email: true });
  }
  return n;
}

// ───────────────────────── assinatura no cartão (Mercado Pago, preapproval) ─────────────────────────

const maskEmail = e => { if (!e) return null; const [u, d] = String(e).split('@'); return d ? u.slice(0, 2) + '***@' + d : null; };

/** Assinatura mais recente que ainda conta (pendente, ativa ou pausada). */
export async function currentSub(uid) {
  const [s] = await sql`SELECT * FROM ft_subs WHERE user_id = ${uid} AND status IN ('pendente', 'ativa', 'pausada')
    ORDER BY (status = 'ativa') DESC, created_at DESC LIMIT 1`;
  return s || null;
}

/** Cria a assinatura mensal no Mercado Pago e devolve o link onde a pessoa cadastra o cartão. */
export async function createSubscription(uid, payerEmail, origin) {
  const pf = await priceFor(uid);
  // Pedidos de assinatura abandonados (nunca autorizados) são encerrados.
  const old = await sql`UPDATE ft_subs SET status = 'cancelada', updated_at = now() WHERE user_id = ${uid} AND status = 'pendente' RETURNING mp_preapproval_id`;
  for (const o of old) if (o.mp_preapproval_id) mp('/preapproval/' + o.mp_preapproval_id, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) }).catch(() => {});
  const [s] = await sql`INSERT INTO ft_subs (user_id, amount_cents, payer_email) VALUES (${uid}, ${pf.price}, ${payerEmail}) RETURNING id`;
  const pre = await mp('/preapproval', {
    method: 'POST',
    headers: { 'x-idempotency-key': 'sub-' + s.id },
    body: JSON.stringify({
      reason: pf.promoLeft ? `GymGuia · mensalidade (${pf.promoLeft} ${pf.promoLeft === 1 ? 'mês' : 'meses'} a ${(pf.price / 100).toFixed(2).replace('.', ',')}, depois ${(pf.base / 100).toFixed(2).replace('.', ',')})` : 'GymGuia · mensalidade',
      external_reference: 'sub-' + s.id,
      payer_email: payerEmail,
      back_url: `${origin}/?assinatura=${s.id}`,
      auto_recurring: { frequency: 1, frequency_type: 'months', transaction_amount: pf.price / 100, currency_id: 'BRL' },
      status: 'pending',
    }),
  });
  await sql`UPDATE ft_subs SET mp_preapproval_id = ${String(pre.id)}, updated_at = now() WHERE id = ${s.id}`;
  return pre.init_point;
}

/** Cancela a assinatura (no Mercado Pago e aqui). O acesso já pago continua até o vencimento. */
export async function cancelSubscription(uid) {
  const subs = await sql`SELECT * FROM ft_subs WHERE user_id = ${uid} AND status IN ('pendente', 'ativa', 'pausada')`;
  for (const s of subs) {
    if (s.mp_preapproval_id) await mp('/preapproval/' + s.mp_preapproval_id, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) });
    await sql`UPDATE ft_subs SET status = 'cancelada', updated_at = now() WHERE id = ${s.id}`;
  }
  return subs.length;
}

/** Pagamento de uma assinatura: confere e libera 30 dias (uma vez por pagamento), ou desfaz no estorno. */
export async function applySubPayment(sub, pg) {
  const pid = String(pg.id);
  if (pg.status === 'approved') {
    const cents = Math.round(Number(pg.transaction_amount) * 100);
    const [base, promo] = await Promise.all([priceCents(), promoCfg()]);
    if (pg.currency_id !== 'BRL' || ![sub.amount_cents, base, promo.price].includes(cents)) { console.warn('assinatura_valor', pid, cents); return 'divergente'; }
    const ins = await sql`INSERT INTO ft_orders (user_id, status, price_cents, mp_pref_id, mp_payment_id, method, paid_at, days, sub_id, payer_hash)
      VALUES (${sub.user_id}, 'pago', ${cents}, ${sub.mp_preapproval_id}, ${pid}, ${pg.payment_type_id || 'credit_card'}, now(), ${DAYS}, ${sub.id}, ${payerHash(pg)})
      ON CONFLICT (mp_payment_id) WHERE mp_payment_id IS NOT NULL DO NOTHING RETURNING id`;
    if (ins.length) {
      await afterPaid(sub.user_id, ins[0].id, DAYS);
      await adjustSubAmount(sub);
    }
    return 'pago';
  }
  if (pg.status === 'refunded' || pg.status === 'charged_back') {
    const undone = await sql`UPDATE ft_orders SET status = 'estornado' WHERE mp_payment_id = ${pid} AND status = 'pago' RETURNING id, days`;
    if (undone.length) await afterRefund(sub.user_id, undone[0].id, undone[0].days || DAYS);
    return 'estornado';
  }
  return pg.status;
}

/** Fim da promoção (ou preço mudou): atualiza o valor das próximas cobranças da assinatura. */
async function adjustSubAmount(sub) {
  const pf = await priceFor(sub.user_id);
  if (pf.price === sub.amount_cents || !sub.mp_preapproval_id) return;
  try {
    await mp('/preapproval/' + sub.mp_preapproval_id, { method: 'PUT', body: JSON.stringify({ auto_recurring: { transaction_amount: pf.price / 100, currency_id: 'BRL' } }) });
    await sql`UPDATE ft_subs SET amount_cents = ${pf.price}, updated_at = now() WHERE id = ${sub.id}`;
  } catch (e) { console.error('assinatura_valor_update', e?.message); }
}

/** Confere uma assinatura no Mercado Pago: situação, próxima cobrança e pagamentos já feitos. */
export async function syncSub(sub) {
  if (!sub || !sub.mp_preapproval_id) return sub;
  const pre = await mp('/preapproval/' + sub.mp_preapproval_id);
  const status = SUB_STATUS[pre.status] || sub.status;
  const next = pre.next_payment_date ? new Date(pre.next_payment_date) : null;
  await sql`UPDATE ft_subs SET status = ${status}, next_at = ${next}, checked_at = now(), updated_at = now() WHERE id = ${sub.id}`;
  sub = { ...sub, status, next_at: next };
  // Pagamentos da assinatura: pela referência externa e pelas cobranças autorizadas.
  const seen = new Map();
  try {
    const r = await mp(`/v1/payments/search?external_reference=sub-${sub.id}&sort=date_created&criteria=desc&limit=50`);
    for (const p of r.results || []) seen.set(String(p.id), p);
  } catch (e) { console.warn('assinatura_busca', e?.message); }
  try {
    const r = await mp(`/authorized_payments/search?preapproval_id=${encodeURIComponent(sub.mp_preapproval_id)}&limit=50`);
    for (const ap of r.results || []) {
      const id = ap.payment && ap.payment.id;
      if (id && !seen.has(String(id))) seen.set(String(id), await mp('/v1/payments/' + id));
    }
  } catch (e) { console.warn('assinatura_cobrancas', e?.message); }
  for (const p of [...seen.values()].reverse()) await applySubPayment(sub, p);
  return sub;
}

/** Confere as assinaturas de um usuário (sem repetir se conferiu há menos de `minAgeSec`). */
export async function syncUserSubs(uid, minAgeSec = 0) {
  const subs = await sql`SELECT * FROM ft_subs WHERE user_id = ${uid} AND status IN ('pendente', 'ativa', 'pausada')
    AND (checked_at IS NULL OR checked_at < now() - make_interval(secs => ${minAgeSec}))`;
  for (const s of subs) { try { await syncSub(s); } catch (e) { console.error('assinatura_sync', e?.message); } }
}

/** Aviso do Mercado Pago sobre assinatura (preapproval ou cobrança autorizada). */
export async function confirmSubNotice(type, id) {
  let preId = null;
  if (type === 'subscription_preapproval') preId = String(id);
  else if (type === 'subscription_authorized_payment') { const ap = await mp('/authorized_payments/' + encodeURIComponent(id)); preId = ap.preapproval_id; }
  if (!preId) return null;
  const [sub] = await sql`SELECT * FROM ft_subs WHERE mp_preapproval_id = ${String(preId)}`;
  return sub ? syncSub(sub) : null;
}
