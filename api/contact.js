// Fale com a equipe: guarda a mensagem no banco (lida no painel admin). Não exige login.
// Também atende a Gi, assistente de suporte com IA ({action:'ia'}), para não criar outra função (limite do plano da Vercel).
import { createHash } from 'node:crypto';
import { userId, sql, json, safe } from './_lib/auth.js';
import { responder, iaStatus } from './_lib/assist.js';

const SUBJ = ['Dúvida', 'Sugestão', 'Problema no app', 'LGPD / meus dados', 'Outro'];

async function postHandler(req) {
  const text = await req.text();
  if (text.length > 16000) return json({ error: 'too_large' }, 413);
  let b; try { b = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  if (b && b.action === 'ia') return responder(req, b);
  if (text.length > 8000) return json({ error: 'too_large' }, 413);
  if (b.site) return json({ ok: true }); // campo-isca contra robôs
  const name = String(b.name || '').trim().slice(0, 80);
  const email = String(b.email || '').trim().slice(0, 120);
  const subject = SUBJ.includes(b.subject) ? b.subject : 'Outro';
  const body = String(b.body || '').trim().slice(0, 3000);
  if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email) || body.length < 10) return json({ error: 'invalid' }, 400);
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  const ipHash = ip ? createHash('sha256').update(ip + (process.env.NEON_AUTH_JWKS_URL || '')).digest('hex').slice(0, 32) : null;
  if (ipHash) {
    const [r] = await sql`SELECT count(*)::int AS n FROM ft_messages WHERE ip_hash = ${ipHash} AND created_at > now() - interval '1 hour'`;
    if (r.n >= 5) return json({ error: 'rate_limited' }, 429);
  }
  let uid = null; try { uid = await userId(req); } catch {}
  await sql`INSERT INTO ft_messages (user_id, name, email, subject, body, ip_hash) VALUES (${uid}, ${name}, ${email}, ${subject}, ${body}, ${ipHash})`;
  return json({ ok: true });
}

export const POST = safe(postHandler);
// GET /api/contact?ia=status: diz só se a assistente está ligada (sem expor credenciais).
export const GET = safe(async req => new URL(req.url).searchParams.get('ia') === 'status' ? iaStatus(req) : json({ error: 'not_found' }, 404));
