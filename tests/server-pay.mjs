// Testes do servidor: assinatura no cartão, indicação, avisos e lembretes (Mercado Pago e Resend simulados).
// Roda só na cópia ci-testes do banco (sem dados reais), como tests/server.mjs.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { neon } from '@neondatabase/serverless';

const DB = process.env.CI_DATABASE_URL;
if (!DB) { console.log('CI_DATABASE_URL não definido: testes de pagamento do servidor pulados.'); process.exit(0); }
if (!/ep-crimson-darkness/.test(DB)) { console.error('Por segurança, estes testes só rodam na cópia ci-testes.'); process.exit(1); }

const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001', USER = 'aaaaaaaa-0000-4000-8000-000000000002', TEMP = 'aaaaaaaa-0000-4000-8000-000000000003';
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails++; };

const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const jwk = { ...(await exportJWK(publicKey)), kid: 'ci', alg: 'EdDSA' };
const srv = http.createServer((req, res) => {
  if (req.url === '/jwks.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ keys: [jwk] })); }
  res.writeHead(404); res.end();
}).listen(8791);
Object.assign(process.env, {
  DATABASE_URL: DB, NEON_AUTH_JWKS_URL: 'http://localhost:8791/jwks.json', NEON_AUTH_BASE_URL: 'http://localhost:8791/auth',
  MERCADOPAGO_ACCESS_TOKEN: 'TEST-token', RESEND_API_KEY: 're_teste', EMAIL_FROM: 'GymGuia <avisos@teste.dev>', CRON_SECRET: 'segredo-cron',
});
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; delete process.env.MERCADOPAGO_WEBHOOK_SECRET;

// ── Mercado Pago e Resend falsos ──
const IA = []; IA.reply = 'Olá!'; IA.status = 0;
const MP = { pre: null, preStatus: 'pending', payments: [], puts: [], posts: [] }, EMAILS = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url), m = (init.method || 'GET').toUpperCase();
  const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  if (u.host === 'api.resend.com') { EMAILS.push(JSON.parse(init.body)); return j({ id: 'em' + EMAILS.length }); }
  if (u.host === 'ai-gateway.vercel.sh') { const bd = JSON.parse(init.body); IA.push({ auth: (init.headers || {}).authorization, body: bd }); return IA.status ? j({ error: 'x' }, IA.status) : j({ choices: [{ message: { content: IA.reply } }] }); }
  if (u.host !== 'api.mercadopago.com') return realFetch(url, init);
  const body = init.body ? JSON.parse(init.body) : null;
  if (m === 'POST' && u.pathname === '/preapproval') { MP.posts.push(body); MP.pre = body; return j({ id: 'pre-' + MP.posts.length, init_point: 'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=pre-' + MP.posts.length }); }
  if (u.pathname.startsWith('/preapproval/')) { if (m === 'PUT') { MP.puts.push({ id: u.pathname.split('/')[2], ...body }); return j({}); } return j({ id: u.pathname.split('/')[2], status: MP.preStatus, next_payment_date: new Date(Date.now() + 30 * 864e5).toISOString() }); }
  if (u.pathname === '/v1/payments/search') return j({ results: MP.payments.filter(p => p.external_reference === u.searchParams.get('external_reference')) });
  if (u.pathname === '/authorized_payments/search') return j({ results: [] });
  if (u.pathname.startsWith('/v1/payments/')) { const p = MP.payments.find(x => String(x.id) === u.pathname.split('/')[3]); return p ? j(p) : j({}, 404); }
  return j({ message: 'not mocked ' + u.pathname }, 404);
};

const tok = (sub) => new SignJWT({}).setProtectedHeader({ alg: 'EdDSA', kid: 'ci' }).setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(privateKey);
const req = (path, { method = 'GET', token, body, headers = {} } = {}) => new Request('https://ci.test' + path, {
  method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
});
const J = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });

const contact = await import('../api/contact.js'), rank = await import('../api/sync.js'), logs = await import('../api/logs.js'), admin = await import('../api/admin.js'), pay = await import('../api/pay.js'), ref = await import('../api/ref.js'), push = await import('../api/push.js'), cron = await import('../api/cron.js'), hook = await import('../api/mpwebhook.js'), account = await import('../api/account.js');
const sql = neon(DB);
await sql`SELECT public.ft_ci_reset()`;
await sql`INSERT INTO ft_settings (key, value) VALUES ('paywall', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'`;
await sql`INSERT INTO ft_settings (key, value) VALUES ('trial_days', '0') ON CONFLICT (key) DO UPDATE SET value = '0'`; // fluxo sem teste primeiro
const tA = await tok(ADMIN), tU = await tok(USER), tT = await tok(TEMP);
const daysOf = async uid => { const [a] = await sql`SELECT extract(epoch FROM expires_at - now()) / 86400 AS d FROM ft_access WHERE user_id = ${uid}`; return a ? Number(a.d) : null; };
const payment = (id, status = 'approved', amount = 9.99) => ({ id, status, currency_id: 'BRL', transaction_amount: amount, external_reference: 'sub-' + subId, payment_type_id: 'credit_card' });
let subId;

try {
  console.log('Assinatura no cartão');
  let r = await J(await pay.GET(req('/api/pay', { token: tU })));
  ok(r.body.has === false && r.body.canSubscribe === true && r.body.price === 999, 'conta nova sem acesso pode assinar (preço promocional)');
  r = await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'subscribe', email: 'MP@Teste.com' } })));
  const [s] = await sql`SELECT * FROM ft_subs WHERE user_id = ${USER}`; subId = s && s.id;
  ok(r.status === 200 && /preapproval_id=/.test(r.body.url), 'assinar devolve o link do Mercado Pago');
  ok(s && s.status === 'pendente' && s.amount_cents === 999 && s.payer_email === 'mp@teste.com' && MP.pre.external_reference === 'sub-' + s.id && MP.pre.auto_recurring.transaction_amount === 9.99 && MP.pre.auto_recurring.frequency_type === 'months', 'assinatura guardada como pendente, R$ 9,99 por mês, com referência e e-mail do Mercado Pago');

  console.log('Indique um amigo');
  r = await J(await ref.GET(req('/api/ref', { token: tA })));
  const code = r.body.code;
  ok(/^[A-Z2-9]{6}$/.test(code) && r.body.link.endsWith('?ref=' + code), 'cada conta tem um código e link de indicação');
  ok((await J(await ref.GET(req('/api/ref', { token: tA })))).body.code === code, 'o código não muda');
  r = await J(await ref.POST(req('/api/ref', { method: 'POST', token: tU, body: { code } })));
  ok(r.status === 200 && r.body.new === true, 'conta nova registra quem indicou');
  r = await J(await ref.POST(req('/api/ref', { method: 'POST', token: tA, body: { code } })));
  ok(r.status === 400 && r.body.error === 'self', 'não dá para indicar a si mesmo');
  r = await J(await ref.POST(req('/api/ref', { method: 'POST', token: tT, body: { code: 'ZZZZZZ' } })));
  ok(r.status === 404, 'código inexistente é recusado');

  console.log('Cobranças da assinatura');
  MP.preStatus = 'authorized'; MP.payments.push(payment(1001));
  r = await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check', order: subId } })));
  ok(r.body.has === true && r.body.kind === 'pago' && r.body.sub.status === 'ativa' && r.body.days >= 29 && r.body.days <= 31, '1ª cobrança aprovada libera 30 dias e a assinatura fica ativa');
  ok(r.body.canRenew === false && r.body.canSubscribe === false, 'com assinatura ativa não oferece renovar nem assinar de novo');
  const [rf0] = await sql`SELECT status FROM ft_referrals WHERE referred = ${USER}`;
  ok(rf0.status === 'aguardando' && (await daysOf(ADMIN)) === null, 'indicação confirmada no 1º pagamento, mas os 30 dias só saem depois do prazo de 7 dias');
  await sql`UPDATE ft_orders SET paid_at = now() - interval '8 days' WHERE mp_payment_id = '1001'`;
  const cr = await J(await cron.GET(req('/api/cron', { headers: { authorization: 'Bearer segredo-cron' } })));
  const ad = await daysOf(ADMIN);
  ok(cr.body.indicacoes === 1 && ad > 29 && ad < 31, 'passados 7 dias sem estorno, a tarefa diária libera 30 dias para quem indicou');
  ok(EMAILS.some(e => e.to[0] === 'admin@ci.test' && /30 dias/.test(e.subject)), 'quem indicou recebe e-mail avisando');
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check' } })));
  let [c] = await sql`SELECT count(*)::int AS n FROM ft_orders WHERE user_id = ${USER} AND status = 'pago' AND sub_id IS NOT NULL`;
  ok(c.n === 1, 'conferir de novo não soma dias duas vezes');
  MP.payments.push(payment(1002), payment(1003));
  await J(await hook.POST(req('/api/mpwebhook', { method: 'POST', body: { type: 'subscription_preapproval', data: { id: s.mp_preapproval_id } } })));
  [c] = await sql`SELECT count(*)::int AS n FROM ft_orders WHERE user_id = ${USER} AND status = 'pago'`;
  const ud = await daysOf(USER);
  ok(c.n === 3 && ud > 89 && ud < 91, 'aviso do Mercado Pago (webhook) confere as cobranças: 3 meses = 90 dias');
  const [s2] = await sql`SELECT amount_cents FROM ft_subs WHERE id = ${subId}`;
  ok(MP.puts.some(p => p.auto_recurring && p.auto_recurring.transaction_amount === 15) && s2.amount_cents === 1500, 'depois das 3 mensalidades promocionais a assinatura passa para R$ 15,00');
  MP.payments.push(payment(1004, 'approved', 1.00));
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check' } })));
  [c] = await sql`SELECT count(*)::int AS n FROM ft_orders WHERE user_id = ${USER} AND status = 'pago'`;
  ok(c.n === 3, 'cobrança com valor diferente do combinado não libera acesso');
  MP.payments[0].status = 'refunded';
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check' } })));
  const ud2 = await daysOf(USER), ad2 = await daysOf(ADMIN);
  const [rr] = await sql`SELECT rewarded_at, status FROM ft_referrals WHERE referred = ${USER}`;
  ok(ud2 > 59 && ud2 < 61, 'estorno de uma cobrança tira os 30 dias dela');
  ok(ad2 < 1 && rr.rewarded_at === null && rr.status === 'cancelada', 'estorno do 1º pagamento do amigo cancela a indicação e desfaz os 30 dias');

  console.log('Tolerância e cancelamento');
  await sql`UPDATE ft_access SET expires_at = now() - interval '1 day' WHERE user_id = ${USER}`;
  r = await J(await pay.GET(req('/api/pay', { token: tU })));
  ok(r.body.has === true, 'assinatura ativa: 1 dia depois do vencimento ainda entra (cobrança em processamento)');
  await sql`UPDATE ft_access SET expires_at = now() - interval '4 days' WHERE user_id = ${USER}`;
  r = await J(await pay.GET(req('/api/pay', { token: tU })));
  ok(r.body.has === false, 'passada a tolerância de 3 dias, bloqueia');
  await sql`UPDATE ft_access SET expires_at = now() + interval '10 days' WHERE user_id = ${USER}`;
  r = await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'cancelsub' } })));
  const [s3] = await sql`SELECT status FROM ft_subs WHERE id = ${subId}`;
  ok(r.status === 200 && s3.status === 'cancelada' && MP.puts.some(p => p.status === 'cancelled') && r.body.has === true, 'cancelar encerra a assinatura no Mercado Pago e mantém o acesso já pago');
  ok(r.body.canSubscribe === true && r.body.canRenew === false, 'depois de cancelar pode assinar de novo; renovar avulso só perto do vencimento');

  console.log('Teste grátis');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'trial', days: 7 } })));
  ok(r.status === 200, 'admin liga o teste grátis de 7 dias');
  await sql`UPDATE neon_auth."user" SET "emailVerified" = false WHERE id::text = ${TEMP}`;
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
ok(r.body.has === false && r.body.verify === true && !r.body.kind, 'sem e-mail confirmado, o teste grátis não começa (pede confirmação)');
  await sql`UPDATE neon_auth."user" SET "emailVerified" = true WHERE id::text = ${TEMP}`;
  const iph = createHash('sha256').update(process.env.NEON_AUTH_JWKS_URL + '|203.0.113.9').digest('hex').slice(0, 32);
  for (let i = 0; i < 3; i++) await sql`INSERT INTO ft_auth_attempts (kind, ip_hash, ok) VALUES ('trial', ${iph}, true)`;
  r = await J(await pay.GET(req('/api/pay', { token: tT, headers: { 'x-forwarded-for': '203.0.113.9' } })));
  ok(r.body.has === false, 'mesmo IP com 3 testes no mês não ganha outro');
  await sql`DELETE FROM ft_auth_attempts WHERE kind = 'trial'`;
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
  ok(r.body.has === true && r.body.kind === 'teste' && r.body.days === 7 && r.body.canSubscribe === true && r.body.canRenew === true, 'conta nova entra direto no teste grátis de 7 dias e pode ativar durante o teste');
  await sql`UPDATE ft_access SET expires_at = now() - interval '1 hour' WHERE user_id = ${TEMP}`;
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
  ok(r.body.has === false && r.body.kind === 'teste', 'terminado o teste, a conta fica bloqueada (não ganha outro teste)');
  r = await J(await pay.GET(req('/api/pay', { token: tA })));
  ok(r.body.kind !== 'teste', 'admin não entra em teste');
  r = await J(await admin.GET(req('/api/admin', { token: tA })));
  ok(r.status === 200 && r.body.stats && typeof r.body.stats.mes === 'number' && r.body.stats.cartao === 0 && r.body.stats.refEntraram === 1 && r.body.trial === 7 && Array.isArray(r.body.stats.meses), 'painel recebe os números de vendas, assinantes e indicações');
  ok(r.body.stats.mes === 999 * 2 && r.body.stats.meses[0].n === 2, 'recebido no mês soma as cobranças pagas (sem as estornadas)');

  console.log('Segurança (bug bounty)');
  const cross = (path, mod, body, token) => mod.POST(req(path, { method: 'POST', token, body, headers: { origin: 'https://site-malicioso.com' } }));
  r = await J(await cross('/api/pay', pay, { action: 'subscribe' }, tU));
  ok(r.status === 403, 'requisição vinda de outro site é bloqueada (CSRF)');
  r = await J(await cross('/api/admin', admin, { action: 'paywall', on: false }, tA));
  ok(r.status === 403, 'nem o admin aceita comando vindo de outro site');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tU, body: { action: 'grant', id: USER } })));
  ok(r.status === 403, 'usuário comum não consegue se dar cortesia pelo painel');
  r = await J(await admin.GET(req('/api/admin', { token: tU })));
  ok(r.status === 403, 'usuário comum não lê a lista de usuários');
  r = await J(await pay.GET(req('/api/pay', { token: 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJhYWFhYWFhYS0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDEifQ.' })));
  ok(r.body && r.body.has === undefined, 'token falsificado (sem assinatura) não identifica ninguém');
  const [ord] = await sql`INSERT INTO ft_orders (user_id, price_cents) VALUES (${ADMIN}, 1) RETURNING id`;
  MP.payments.push({ id: 7001, status: 'approved', currency_id: 'BRL', transaction_amount: 0.01, external_reference: ord.id });
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check', order: ord.id } })));
  const [o2] = await sql`SELECT status FROM ft_orders WHERE id = ${ord.id}`;
  ok(o2.status === 'aberto', 'não dá para conferir/usar pedido de outra conta (IDOR)');
  const before7 = await daysOf(USER);
  r = await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'checkout', price: 1, cents: 1, amount: 0.01 } })));
  const [o3] = await sql`SELECT price_cents FROM ft_orders WHERE user_id = ${USER} AND status = 'aberto' ORDER BY created_at DESC LIMIT 1`;
  ok(!o3 || o3.price_cents >= 999, 'preço mandado pelo navegador é ignorado (o servidor define o valor)');
  MP.payments.push({ id: 7002, status: 'approved', currency_id: 'USD', transaction_amount: 15, external_reference: 'sub-' + subId });
  MP.payments.push({ id: 7003, status: 'pending', currency_id: 'BRL', transaction_amount: 15, external_reference: 'sub-' + subId });
  await sql`UPDATE ft_subs SET status = 'ativa' WHERE id = ${subId}`;
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check' } })));
  const [o4] = await sql`SELECT count(*)::int AS n FROM ft_orders WHERE mp_payment_id IN ('7002', '7003') AND status = 'pago'`;
  ok(o4.n === 0, 'pagamento em outra moeda ou ainda pendente não libera acesso');
  await sql`UPDATE ft_subs SET status = 'cancelada' WHERE id = ${subId}`;
  r = await J(await push.POST(req('/api/push', { method: 'POST', token: tU, body: { action: 'subscribe', sub: { endpoint: 'https://169.254.169.254/latest/meta-data', keys: { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) } } } })));
  ok(r.status === 400, 'endereço de notificação fora dos serviços de push é recusado (SSRF)');
  r = await J(await hook.POST(req('/api/mpwebhook', { method: 'POST', body: { type: 'payment', data: { id: "1 OR 1=1" } } })));
  ok(r.status === 200 && MP.payments.length > 0, 'aviso com id malicioso é ignorado sem erro');

  console.log('Colaborador da equipe');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'colab' } })));
  ok(r.status === 200, 'admin torna alguém colaborador');
  r = await J(await admin.GET(req('/api/admin', { token: tU })));
  const fin = JSON.stringify(r.body);
  ok(r.status === 200 && r.body.limited === true && Array.isArray(r.body.users) && r.body.users.every(u => typeof u.situacao === 'string'), 'colaborador vê a lista com a situação de cada pessoa');
  ok(!('stats' in r.body) && !('orders' in r.body) && !('price' in r.body) && !('promo' in r.body) && !('gyms' in r.body) && !/price_cents|access_until|access_note|"mes"|total/.test(fin), 'colaborador não recebe valores, vendas, datas de pagamento nem configurações');
  for (const body of [{ action: 'grant', id: TEMP }, { action: 'revoke', id: TEMP }, { action: 'role', id: TEMP, role: 'admin' }, { action: 'role', id: USER, role: 'admin' }, { action: 'price', cents: 100 }, { action: 'promo', cents: 100, months: 1 }, { action: 'paywall', on: false }, { action: 'trial', days: 30 }, { action: 'gyms', gyms: [] }, { action: 'signup', open: false }]) {
    r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tU, body })));
    ok(r.status === 403, 'colaborador não consegue: ' + body.action + (body.role ? ' → ' + body.role : ''));
  }
  const [mm] = await sql`INSERT INTO ft_messages (name, email, subject, body) VALUES ('Ana', 'a@a.com', 'Dúvida', 'mensagem de teste') RETURNING id`;
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tU, body: { action: 'msgread', id: mm.id, read: true } })));
  ok(r.status === 200, 'colaborador pode marcar mensagens como lidas');
  r = await J(await pay.GET(req('/api/pay', { token: tU })));
  ok(r.body.has === true && r.body.kind === 'colab', 'colaborador usa o app sem pagar');
  r = await J(await admin.GET(req('/api/admin', { token: tT })));
  ok(r.status === 403, 'usuário comum continua sem acesso ao painel');
  await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'user' } })));
  r = await J(await admin.GET(req('/api/admin', { token: tU })));
  ok(r.status === 403, 'admin tira o papel de colaborador e o acesso ao painel some');

  console.log('Avisos para o admin');
  const e0 = EMAILS.length;
  MP.payments.push({ id: 9101, status: 'approved', currency_id: 'BRL', transaction_amount: 9.99, external_reference: 'x' });
  const [nord] = await sql`INSERT INTO ft_orders (user_id, price_cents) VALUES (${USER}, 999) RETURNING id`;
  MP.payments.push({ id: 9102, status: 'approved', currency_id: 'BRL', transaction_amount: 9.99, external_reference: nord.id, payment_type_id: 'bank_transfer' });
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check', order: nord.id } })));
  ok(EMAILS.slice(e0).some(e => e.to[0] === 'admin@ci.test' && /Pagamento aprovado: R\$ 9,99/.test(e.subject)), 'admin recebe e-mail quando alguém paga');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'notify', cadastro: true, pagamento: false } })));
  const e1 = EMAILS.length;
  const [nord2] = await sql`INSERT INTO ft_orders (user_id, price_cents) VALUES (${USER}, 999) RETURNING id`;
  MP.payments.push({ id: 9103, status: 'approved', currency_id: 'BRL', transaction_amount: 9.99, external_reference: nord2.id });
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'check', order: nord2.id } })));
  ok(r.status === 200 && !EMAILS.slice(e1).some(e => /Pagamento aprovado/.test(e.subject)), 'admin pode desligar o aviso de pagamento');
  r = await J(await admin.GET(req('/api/admin', { token: tA })));
  ok(r.body.adminNotify && r.body.adminNotify.pagamento === false && r.body.adminNotify.cadastro === true && r.body.emailReady === true, 'painel mostra as preferências de aviso');
  await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'notify', cadastro: true, pagamento: true } })));

  console.log('Logs de segurança');
  await sql`DELETE FROM ft_audit`;
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tU, body: { action: 'subscribe' }, headers: { origin: 'https://evil.example' } })));
  await J(await pay.POST(req('/api/pay?x=1%27%20OR%201%3D1', { method: 'POST', token: tU, body: { action: 'check', nota: '<script>alert(1)</script>' } })));
  await J(await admin.GET(req('/api/admin', { token: tT })));
  let ev = await sql`SELECT event, kind, severity, detail FROM ft_audit ORDER BY id`;
  ok(ev.some(e => e.event === 'origem_bloqueada' && e.severity === 'alta'), 'requisição de outro site fica registrada como alta');
  ok(ev.some(e => e.event === 'padrao_de_ataque' && /sql_injection/.test(JSON.stringify(e.detail)) && /xss/.test(JSON.stringify(e.detail))), 'tentativa de SQL injection e XSS é detectada e registrada');
  ok(ev.some(e => e.event === 'acesso_negado'), 'acesso negado ao painel fica registrado');
  ok(!JSON.stringify(ev).includes('203.0.113'), 'o IP nunca é guardado em texto');
  r = await J(await logs.GET(req('/api/logs?days=7', { token: tT })));
  ok(r.status === 403, 'só o admin vê os logs');
  r = await J(await logs.GET(req('/api/logs?days=7', { token: tA })));
  ok(r.status === 200 && r.body.tiles.seg >= 3 && Array.isArray(r.body.perDay) && r.body.items.length >= 3 && r.body.meta.keepDays === 90, 'admin vê resumo, gráfico por dia e lista');
  const csv = await logs.GET(req('/api/logs?format=csv&days=7', { token: tA }));
  const ct = await csv.text();
  ok(csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type')) && /attachment/.test(csv.headers.get('content-disposition')) && ct.includes('origem_bloqueada'), 'admin baixa os logs em CSV');
  r = await J(await logs.GET(req('/api/logs?format=csv', { token: tU })));
  ok(r.status === 403, 'colaborador/usuário não baixa os logs');
  await sql`INSERT INTO ft_audit (kind, event, at) VALUES ('acao', 'velho', now() - interval '120 days'), ('acao', 'recente', now() - interval '10 days')`;
  const realFetch2 = globalThis.fetch; let pwTry = null;
  globalThis.fetch = async (url, init = {}) => { const u = String(typeof url === 'string' ? url : url.url); if (u.includes('/sign-in/email')) { pwTry = JSON.parse(init.body).password; return new Response(JSON.stringify(pwTry === 'senha-certa' ? { token: 't' } : { code: 'INVALID' }), { status: pwTry === 'senha-certa' ? 200 : 401, headers: { 'content-type': 'application/json' } }); } if (u.includes('/sign-out')) return new Response('{}'); return realFetch2(url, init); };
  r = await J(await logs.POST(req('/api/logs', { method: 'POST', token: tA, body: { action: 'purge', password: 'errada' } })));
  ok(r.status === 401 && (await sql`SELECT count(*)::int AS n FROM ft_audit WHERE event = 'velho'`)[0].n === 1, 'senha errada não apaga nada (e fica registrada)');
  r = await J(await logs.POST(req('/api/logs', { method: 'POST', token: tA, body: { action: 'purge', password: 'senha-certa' } })));
  const left = await sql`SELECT event FROM ft_audit WHERE event IN ('velho', 'recente')`;
  ok(r.status === 200 && r.body.deleted === 1 && left.length === 1 && left[0].event === 'recente', 'com a senha certa apaga só os logs com mais de 90 dias');
  r = await J(await logs.POST(req('/api/logs', { method: 'POST', token: tU, body: { action: 'purge', password: 'senha-certa' } })));
  ok(r.status === 403, 'só o admin pode apagar logs');
  globalThis.fetch = realFetch2;

  console.log('Notificações e lembretes');
  r = await J(await push.POST(req('/api/push', { method: 'POST', token: tT, body: { action: 'subscribe', sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) } }, days: [1, 3, 5, 9, 'x'] } })));
  const [pr] = await sql`SELECT days, enabled FROM ft_reminders WHERE user_id = ${TEMP}`;
  ok(r.status === 200 && pr.enabled && pr.days.join() === '1,3,5', 'aparelho inscrito e dias do lembrete salvos (dias inválidos ignorados)');
  r = await J(await push.POST(req('/api/push', { method: 'POST', token: tT, body: { action: 'subscribe', sub: { endpoint: 'http://inseguro/abc', keys: { p256dh: 'k', auth: 'a' } } } })));
  ok(r.status === 400, 'endereço de notificação inválido é recusado');
  r = await J(await push.GET(req('/api/push', { token: tT })));
  ok(r.body.devices === 1 && r.body.days.join() === '1,3,5', 'situação do lembrete volta para o app');

  console.log('Tarefas diárias (cron)');
  r = await J(await cron.GET(req('/api/cron')));
  ok(r.status === 401, 'cron sem a chave é recusado');
  await sql`UPDATE ft_access SET expires_at = now() + interval '2 days 6 hours' WHERE user_id = ${TEMP}`;
  const before = EMAILS.length;
  r = await J(await cron.GET(req('/api/cron', { headers: { authorization: 'Bearer segredo-cron' } })));
  ok(r.status === 200 && r.body.vencimentos >= 1 && EMAILS.slice(before).some(e => e.to[0] === 'temp@ci.test' && /teste grátis termina/.test(e.subject)), 'avisa por e-mail quando o teste grátis está terminando');
  const n2 = EMAILS.length;
  await J(await cron.GET(req('/api/cron', { headers: { authorization: 'Bearer segredo-cron' } })));
  ok(EMAILS.length === n2, 'o mesmo aviso não é mandado duas vezes');
  ok(typeof r.body.lembretes === 'number' && typeof r.body.assinaturas === 'number', 'cron confere assinaturas e lembretes sem erro');

  console.log('Antifraude da indicação e do teste grátis');
  const { emailHash, payerHash } = await import('../api/_lib/access.js');
  ok(emailHash('Jo.Ao+promo@gmail.com') === emailHash('joao@googlemail.com') && emailHash('joao@outlook.com') !== emailHash('joao@gmail.com'), 'variações do mesmo e-mail (pontos, +apelido, googlemail) contam como a mesma pessoa');
  await sql`INSERT INTO ft_email_marks (email_hash, kind) VALUES (${emailHash('temp@ci.test')}, 'indicado') ON CONFLICT DO NOTHING`;
  const code2 = (await J(await ref.GET(req('/api/ref', { token: tA })))).body.code;
  await sql`UPDATE neon_auth."user" SET "createdAt" = now() WHERE id::text = ${TEMP}`;
  r = await J(await ref.POST(req('/api/ref', { method: 'POST', token: tT, body: { code: code2 } })));
  ok(r.status === 400 && r.body.error === 'already_referred', 'quem já foi indicado não pode ser indicado de novo (mesmo recriando a conta)');
  await sql`DELETE FROM ft_email_marks WHERE kind = 'indicado'`;
  await sql`DELETE FROM ft_orders WHERE user_id = ${TEMP}`; await sql`DELETE FROM ft_referrals WHERE referred = ${TEMP}`;
  r = await J(await ref.POST(req('/api/ref', { method: 'POST', token: tT, body: { code: code2 } })));
  ok(r.status === 200, 'conta nova é indicada normalmente');
  const payer = { identification: { type: 'CPF', number: '111.222.333-44' } };
  await sql`INSERT INTO ft_orders (user_id, status, price_cents, paid_at, payer_hash) VALUES (${ADMIN}, 'pago', 999, now(), ${payerHash({ payer })})`;
  const [tord] = await sql`INSERT INTO ft_orders (user_id, price_cents) VALUES (${TEMP}, 999) RETURNING id`;
  MP.payments.push({ id: 8001, status: 'approved', currency_id: 'BRL', transaction_amount: 9.99, external_reference: tord.id, payer });
  await J(await pay.POST(req('/api/pay', { method: 'POST', token: tT, body: { action: 'check', order: tord.id } })));
  const [fr] = await sql`SELECT status, reason FROM ft_referrals WHERE referred = ${TEMP}`;
  ok(fr.status === 'bloqueada' && fr.reason === 'mesmo_pagador', 'autoindicação (pagamento com o mesmo CPF de quem indicou) é bloqueada');
  ok((await sql`SELECT 1 FROM ft_audit WHERE event = 'indicacao_bloqueada'`).length >= 1, 'tentativa de fraude fica no log de segurança');
  await sql`UPDATE ft_orders SET paid_at = now() - interval '8 days' WHERE id = ${tord.id}`;
  const ad3 = await daysOf(ADMIN);
  await J(await cron.GET(req('/api/cron', { headers: { authorization: 'Bearer segredo-cron' } })));
  ok(Math.abs((await daysOf(ADMIN)) - ad3) < 0.01, 'indicação bloqueada não rende dias');
  await sql`DELETE FROM ft_access WHERE user_id = ${TEMP}`;
  await sql`INSERT INTO ft_email_marks (email_hash, kind) VALUES (${emailHash('temp@ci.test')}, 'teste') ON CONFLICT DO NOTHING`;
  await sql`DELETE FROM ft_orders WHERE user_id = ${TEMP}`;
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
  ok(r.body.kind !== 'teste', 'o mesmo e-mail não ganha outro teste grátis (mesmo excluindo e recriando a conta)');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'grant', id: TEMP } })));
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'revoke', id: TEMP } })));
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
  const [acc] = await sql`SELECT kind FROM ft_access WHERE user_id = ${TEMP}`;
  ok(r.body.has === false && acc.kind === 'removido', 'cortesia removida não volta sozinha (nem vira teste grátis); só o admin devolve');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'grant', id: TEMP } })));
  r = await J(await pay.GET(req('/api/pay', { token: tT })));
  ok(r.body.has === true && r.body.kind === 'cortesia', 'admin consegue dar a cortesia de novo');

  console.log('Ranking mensal');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'user' } }));
  const pm = (() => { const d = new Date(Date.now() - 3 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
  const lg = (uid, id, date, del = false) => sql`INSERT INTO ft_logs (user_id, id, body, deleted) VALUES (${uid}, ${id}, ${JSON.stringify({ id, date, ex: [] })}, ${del})`;
  for (const dd of ['01', '02', '03', '04', '05']) await lg(ADMIN, 'rka' + dd, pm + '-' + dd);
  for (const dd of ['01', '02', '03']) await lg(USER, 'rku' + dd, pm + '-' + dd);
  await lg(TEMP, 'rkt1', pm + '-01'); await lg(TEMP, 'rkt2', pm + '-01'); await lg(TEMP, 'rkt3', pm + '-02'); await lg(TEMP, 'rkt4', pm + '-09', true);
  r = await J(await rank.GET(req('/api/sync?rank=1&m=prev', { token: tT })));
  ok(r.status === 200 && r.body.mes === pm && r.body.top.length === 3 && r.body.top[1].dias === 3 && r.body.top[2].dias === 2 && r.body.top[2].eu === true && r.body.eu.pos === 3, 'ranking conta 1 ponto por dia com treino (vários no mesmo dia e treino apagado não somam)');
  ok(!JSON.stringify(r.body).match(/rka|"uid"|@|aaaaaaaa-/), 'ranking não expõe e-mail nem id de ninguém');
  ok(r.body.top[0].dias === 5 && r.body.top[0].pos === 1, 'administrador também disputa o ranking');
  r = await J(await rank.GET(req('/api/sync?rank=1&m=prev', { token: tA })));
  ok(r.body.role === 'admin' && r.body.participa === true && r.body.eu && r.body.eu.pos === 1 && r.body.top[0].eu === true, 'admin aparece na própria posição');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'colab' } }));
  r = await J(await rank.GET(req('/api/sync?rank=1&m=prev', { token: tT })));
  ok(r.body.top.length === 2 && r.body.top[1].eu === true && r.body.top[1].pos === 2, 'colaborador não entra no ranking');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'user' } }));
  await sql`INSERT INTO ft_state (user_id, body, updated_at) VALUES (${TEMP}, '{"rankOff":true}', 1) ON CONFLICT (user_id) DO UPDATE SET body = jsonb_set(ft_state.body, '{rankOff}', 'true')`;
  r = await J(await rank.GET(req('/api/sync?rank=1&m=prev', { token: tT })));
  ok(r.body.participa === false && r.body.eu === null && r.body.top.length === 2, 'quem desliga "Participar do ranking" some da lista');
  await sql`UPDATE ft_state SET body = jsonb_set(body, '{rankOff}', 'false') WHERE user_id = ${TEMP}`;
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), fut = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
  await lg(TEMP, 'rkt5', hoje); await lg(USER, 'rku9', fut);
  r = await J(await rank.GET(req('/api/sync?rank=1', { token: tT })));
  ok(r.body.prev === false && r.body.eu && r.body.eu.pos === 1 && r.body.top.length === 1, 'mês atual: treino de hoje conta; data no futuro não conta');
  r = await J(await rank.GET(req('/api/sync?rank=1')));
  ok(r.status === 401, 'ranking exige login');

  console.log('Gi: assistente de suporte com IA');
  process.env.AI_GATEWAY_API_KEY = 'chave-teste';
  const ia = (msgs, h = {}) => contact.POST(req('/api/contact', { method: 'POST', body: { action: 'ia', lang: 'pt', msgs }, headers: { 'x-forwarded-for': '9.9.9.9', ...h } }));
  IA.reply = 'A mensalidade é R$ 9,99 nas 3 primeiras. [[ir:conta]]';
  r = await J(await ia([{ r: 'u', t: 'Quanto custa?' }]));
  const sys = IA[0] && IA[0].body.messages[0].content;
  ok(r.status === 200 && r.body.texto === 'A mensalidade é R$ 9,99 nas 3 primeiras.' && r.body.ir === 'conta' && r.body.suporte === false, 'Gi responde e sugere a seção do app');
  ok(IA[0].auth === 'Bearer chave-teste' && IA[0].body.model === 'anthropic/claude-haiku-5.5' && IA[0].body.messages.slice(-1)[0].content === 'Quanto custa?' && IA[0].body.max_tokens <= 600, 'chama o AI Gateway com o modelo e a pergunta');
  ok(/R\$ 9,99\/mês nas 3 primeiras/.test(sys) && /Indique e ganhe/.test(sys) && /\[\[SUPORTE\]\]/.test(sys) && !/5511985017781/.test(sys), 'instruções com a base do site e os preços atuais (sem o telefone do suporte)');
  IA.reply = 'Não encontrei isso no site. [[SUPORTE]] [[ir:hacker]]';
  r = await J(await ia([{ r: 'u', t: 'Meu pagamento sumiu' }]));
  ok(r.body.suporte === true && r.body.ir === null && !/\[\[/.test(r.body.texto), 'sem resposta, marca para encaminhar ao suporte (e ignora seção inválida)');
  r = await J(await ia([{ r: 'a', t: 'oi' }]));
  ok(r.status === 400, 'precisa de uma pergunta');
  delete process.env.AI_GATEWAY_API_KEY;
  r = await J(await ia([{ r: 'u', t: 'oi' }], { 'x-forwarded-for': '9.9.9.8' }));
  ok(r.status === 503 && r.body.suporte === true, 'sem credencial do AI Gateway: encaminha ao suporte');
  process.env.AI_GATEWAY_API_KEY = 'chave-teste';
  IA.status = 402; r = await J(await ia([{ r: 'u', t: 'oi' }], { 'x-forwarded-for': '9.9.9.7' })); IA.status = 0;
  ok(r.status === 503 && r.body.error === 'ia_off', 'erro no gateway (ex.: sem créditos): encaminha ao suporte');
  for (let i = 0; i < 30; i++) await sql`INSERT INTO ft_auth_attempts (kind, ip_hash, ok) VALUES ('ia', (SELECT ip_hash FROM ft_auth_attempts WHERE kind = 'ia' ORDER BY created_at LIMIT 1), true)`;
  r = await J(await ia([{ r: 'u', t: 'oi' }]));
  ok(r.status === 429, 'limite de perguntas por hora');
  r = await J(await contact.POST(req('/api/contact', { method: 'POST', body: { action: 'ia', msgs: [{ r: 'u', t: 'x' }] }, headers: { origin: 'https://evil.example' } })));
  ok(r.status === 403, 'pedidos de outros sites são recusados');
  delete process.env.AI_GATEWAY_API_KEY;

  console.log('Exclusão de conta com assinatura');
  await sql`INSERT INTO ft_subs (user_id, mp_preapproval_id, status, amount_cents) VALUES (${TEMP}, 'pre-del', 'ativa', 1500)`;
  r = await J(await account.POST(req('/api/account', { method: 'POST', token: tT, body: { action: 'delete', confirm: 'EXCLUIR' } })));
  const [pu] = await sql`SELECT count(*)::int AS n FROM ft_push WHERE user_id = ${TEMP}`;
  ok(r.status === 200 && MP.puts.some(p => p.id === 'pre-del' && p.status === 'cancelled') && pu.n === 0, 'excluir conta cancela a assinatura no Mercado Pago antes e apaga as inscrições de notificação');
} catch (e) { console.error(e); fails++; }

await sql`SELECT public.ft_ci_reset()`;
srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\nPagamentos do servidor: tudo certo');
process.exit(fails ? 1 : 0);
