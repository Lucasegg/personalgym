// Indique um amigo: código pessoal, registro de quem chegou pelo link e resumo das indicações.
// A recompensa (30 dias) é dada em _lib/access.js quando o amigo paga a 1ª mensalidade.
import { randomInt } from 'node:crypto';
import { userId, sql, json, safe } from './_lib/auth.js';
import { REF_DAYS, REF_MAX_YEAR, emailHash } from './_lib/access.js';
import { audit, ipHashOf } from './_lib/audit.js';

const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE = /^[A-Z2-9]{6}$/;

/** Código do usuário (cria na primeira vez). */
async function codeOf(uid) {
  const [r] = await sql`SELECT code FROM ft_refcodes WHERE user_id = ${uid}`;
  if (r) return r.code;
  for (let i = 0; i < 5; i++) {
    const code = Array.from({ length: 6 }, () => ABC[randomInt(ABC.length)]).join('');
    const ins = await sql`INSERT INTO ft_refcodes (user_id, code) VALUES (${uid}, ${code}) ON CONFLICT DO NOTHING RETURNING code`;
    if (ins.length) return ins[0].code;
    const [again] = await sql`SELECT code FROM ft_refcodes WHERE user_id = ${uid}`;
    if (again) return again.code;
  }
  throw new Error('ref_code');
}

/** GET: link, quantos amigos entraram e quantos já renderam dias. */
async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  const code = await codeOf(uid);
  const [s] = await sql`SELECT count(*)::int AS joined, count(*) FILTER (WHERE status = 'premiada')::int AS rewarded, count(*) FILTER (WHERE status = 'aguardando')::int AS waiting FROM ft_referrals WHERE referrer = ${uid}`;
  return json({ code, link: `${new URL(req.url).origin}/?ref=${code}`, joined: s.joined, rewarded: s.rewarded, waiting: s.waiting, days: REF_DAYS, max: REF_MAX_YEAR });
}

/** POST { code }: conta nova registra quem indicou (uma vez; nunca a si mesmo; só antes do 1º pagamento). */
async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const code = String(b.code || '').toUpperCase();
  if (!CODE.test(code)) return json({ error: 'bad_code' }, 400);
  const [ref] = await sql`SELECT user_id FROM ft_refcodes WHERE code = ${code}`;
  if (!ref) return json({ error: 'bad_code' }, 404);
  if (ref.user_id === uid) return json({ error: 'self' }, 400);
  const [[u], [rr]] = await Promise.all([sql`SELECT "createdAt" AS created, email FROM neon_auth."user" WHERE id::text = ${uid}`, sql`SELECT email FROM neon_auth."user" WHERE id::text = ${ref.user_id}`]);
  if (!u || Date.now() - new Date(u.created).getTime() > 7 * 864e5) return json({ error: 'old_account' }, 400);
  const [paid] = await sql`SELECT 1 FROM ft_orders WHERE user_id = ${uid} AND status IN ('pago', 'estornado') LIMIT 1`;
  if (paid) return json({ error: 'already_paid' }, 400);
  const eh = emailHash(u.email);
  if (rr && eh && emailHash(rr.email) === eh) { await audit(req, 'seguranca', 'indicacao_bloqueada', { severity: 'alta', userId: uid, detail: { motivo: 'mesmo_email' } }); return json({ error: 'self' }, 400); }
  // Cada pessoa só pode ser indicada uma vez, mesmo que exclua a conta e crie outra (marca pelo e-mail normalizado).
  if (eh) {
    const mark = await sql`INSERT INTO ft_email_marks (email_hash, kind) VALUES (${eh}, 'indicado') ON CONFLICT DO NOTHING RETURNING 1`;
    if (!mark.length) { await audit(req, 'seguranca', 'indicacao_bloqueada', { severity: 'aviso', userId: uid, detail: { motivo: 'ja_indicado' } }); return json({ error: 'already_referred' }, 400); }
  }
  const ipH = ipHashOf(req);
  const ins = await sql`INSERT INTO ft_referrals (referred, referrer, email_hash, ip_hash) VALUES (${uid}, ${ref.user_id}, ${eh}, ${ipH}) ON CONFLICT DO NOTHING RETURNING 1`;
  // Mesmo IP de quem indicou (logins recentes): não bloqueia (pode ser a mesma casa), mas fica no log para análise.
  if (ipH) { const [same] = await sql`SELECT 1 FROM ft_audit WHERE user_id = ${ref.user_id} AND ip_hash = ${ipH} AND at > now() - interval '30 days' LIMIT 1`; if (same) await audit(req, 'seguranca', 'indicacao_mesmo_ip', { severity: 'aviso', userId: uid }); }
  await audit(req, 'acao', 'indicacao_registrada', { userId: uid });
  return json({ ok: true, new: ins.length > 0 });
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
