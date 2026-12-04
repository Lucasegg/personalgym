// Avisos ao usuário: notificação no celular (web push) e e-mail (Resend).
// Cada aviso tem um tipo e uma referência; a tabela ft_notices impede mandar o mesmo aviso duas vezes.
import webpush from 'web-push';
import { sql } from './auth.js';

const SITE = process.env.SITE_URL || 'https://gymguia.com.br';
let keys = null;

/** Chaves VAPID das notificações: das variáveis da Vercel, se existirem; senão geradas uma vez
 *  pelo próprio servidor e guardadas no banco (ft_settings), sem passar por ninguém. */
async function vapidKeys() {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  else {
    const k = webpush.generateVAPIDKeys();
    await sql`INSERT INTO ft_settings (key, value) VALUES ('vapid', ${JSON.stringify(k)}) ON CONFLICT (key) DO NOTHING`;
    const [r] = await sql`SELECT value FROM ft_settings WHERE key = 'vapid'`;
    keys = r.value;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || SITE, keys.publicKey, keys.privateKey);
  return keys;
}

/** Chave pública para o navegador assinar as notificações. */
export const vapidPublic = async () => (await vapidKeys()).publicKey;

/** E-mail configurado? (RESEND_API_KEY e EMAIL_FROM) */
export const emailReady = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Manda notificação para todos os aparelhos do usuário. Devolve quantos receberam. */
export async function sendPush(uid, { title, body, url = '/#hoje', tag }) {
  const subs = await sql`SELECT endpoint, p256dh, auth FROM ft_push WHERE user_id = ${uid}`;
  if (!subs.length) return 0;
  await vapidKeys();
  let ok = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, url, tag }), { TTL: 12 * 3600, urgency: 'normal' });
      ok++;
      await sql`UPDATE ft_push SET fails = 0 WHERE endpoint = ${s.endpoint}`;
    } catch (e) {
      // 404/410: aparelho cancelou a inscrição; outros erros contam falhas e removem depois de 5.
      if (e.statusCode === 404 || e.statusCode === 410) await sql`DELETE FROM ft_push WHERE endpoint = ${s.endpoint}`;
      else await sql`UPDATE ft_push SET fails = fails + 1 WHERE endpoint = ${s.endpoint}`.then(() => sql`DELETE FROM ft_push WHERE endpoint = ${s.endpoint} AND fails >= 5`);
    }
  }
  return ok;
}

const escHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Manda um e-mail simples com botão. Devolve true se o Resend aceitou. */
export async function sendEmail(to, { subject, title, body, url, button }) {
  if (!emailReady() || !to) return false;
  const link = url ? SITE + url : SITE;
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#14171c">
<p style="font-size:20px;font-weight:700;margin:0 0 4px">Gym<span style="color:#d9312b">Guia</span></p>
<h1 style="font-size:22px;margin:18px 0 8px">${escHtml(title)}</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 20px">${escHtml(body)}</p>
<p style="margin:0 0 28px"><a href="${link}" style="background:#d9312b;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;display:inline-block">${escHtml(button || 'Abrir o GymGuia')}</a></p>
<p style="font-size:12px;color:#6b7280;margin:0">Você recebe este aviso porque tem uma conta no GymGuia (no máximo um por vencimento). Para não receber mais, fale com a equipe em ${SITE}/#contato ou exclua a conta em Progresso → Conta.</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject: subject || title, html, text: `${title}\n\n${body}\n\n${link}` }),
  });
  if (!r.ok) console.error('email_falhou', r.status, (await r.text().catch(() => '')).slice(0, 200));
  return r.ok;
}

/** Avisa uma vez só (por tipo + referência): notificação e, se pedido, e-mail. */
export async function notify(uid, kind, ref, msg, { email = false } = {}) {
  const ins = await sql`INSERT INTO ft_notices (user_id, kind, ref) VALUES (${uid}, ${kind}, ${ref}) ON CONFLICT DO NOTHING RETURNING 1`;
  if (!ins.length) return false;
  let sent = 0;
  try { sent += await sendPush(uid, { ...msg, tag: kind }); } catch (e) { console.error('push', e?.message); }
  if (email) {
    try {
      const [u] = await sql`SELECT email FROM neon_auth."user" WHERE id::text = ${uid}`;
      if (u && await sendEmail(u.email, msg)) sent++;
    } catch (e) { console.error('email', e?.message); }
  }
  // Nada saiu (sem aparelho inscrito e sem e-mail): libera para tentar de novo no próximo dia.
  if (!sent) await sql`DELETE FROM ft_notices WHERE user_id = ${uid} AND kind = ${kind} AND ref = ${ref}`;
  return sent > 0;
}

/** Avisos para os administradores (e-mail e notificação no celular): novos cadastros e pagamentos.
 *  Liga/desliga em Painel admin → Avisos para o admin. Nunca derruba a ação que gerou o aviso. */
export async function notifyAdmins(kind, { title, body }) {
  try {
    const [st] = await sql`SELECT value FROM ft_settings WHERE key = 'admin_notify'`;
    const cfg = { cadastro: true, pagamento: true, ...(st && st.value && typeof st.value === 'object' ? st.value : {}) };
    if (!cfg[kind]) return 0;
    const admins = await sql`SELECT id::text AS id, email FROM neon_auth."user" WHERE coalesce(role, '') LIKE '%admin%' AND coalesce(banned, false) = false`;
    let n = 0;
    for (const a of admins) {
      try { if (await sendEmail(a.email, { subject: title, title, body, url: '/#admin', button: 'Abrir o painel admin' })) n++; } catch (e) { console.error('aviso_admin_email', e?.message); }
      try { n += await sendPush(a.id, { title, body, url: '/#admin', tag: 'admin-' + kind }); } catch (e) { console.error('aviso_admin_push', e?.message); }
    }
    return n;
  } catch (e) { console.error('aviso_admin', e?.message); return 0; }
}
