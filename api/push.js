// Notificações no celular (web push): inscrição do aparelho e dias do lembrete de treino.
import { userId, sql, json, safe } from './_lib/auth.js';
import { vapidPublic, sendPush } from './_lib/notify.js';
import { audit } from './_lib/audit.js';

// Serviços de push dos navegadores (Chrome/Android, Firefox, Safari/iPhone, Edge/Windows).
const PUSH_HOST = /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\//i;
const okDays = d => Array.isArray(d) ? [...new Set(d.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : null;

/** GET: chave pública, dias escolhidos e quantos aparelhos recebem. */
async function getHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ key: await vapidPublic() });
  const [[r], [c]] = await Promise.all([
    sql`SELECT days, enabled FROM ft_reminders WHERE user_id = ${uid}`,
    sql`SELECT count(*)::int AS n FROM ft_push WHERE user_id = ${uid}`,
  ]);
  return json({ key: await vapidPublic(), days: r ? r.days : null, enabled: r ? r.enabled : false, devices: c.n });
}

/** POST { action: 'subscribe', sub, days } | 'prefs' { days, enabled } | 'unsubscribe' { endpoint } | 'test'. */
async function postHandler(req) {
  const uid = await userId(req);
  if (!uid) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action === 'subscribe') {
    const s = b.sub || {}, k = s.keys || {};
    if (typeof s.endpoint !== 'string' || !PUSH_HOST.test(s.endpoint) || s.endpoint.length > 1000 || typeof k.p256dh !== 'string' || typeof k.auth !== 'string' || k.p256dh.length > 200 || k.auth.length > 100) { await audit(req, 'seguranca', 'push_endereco_recusado', { severity: 'aviso', userId: uid, status: 400, detail: { host: (() => { try { return new URL(s.endpoint).host; } catch { return String(s.endpoint).slice(0, 60); } })() } }); return json({ error: 'bad_request' }, 400); }
    await sql`INSERT INTO ft_push (endpoint, user_id, p256dh, auth) VALUES (${s.endpoint}, ${uid}, ${k.p256dh}, ${k.auth})
      ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, fails = 0`;
    // Máximo de 10 aparelhos por conta: remove os mais antigos.
    await sql`DELETE FROM ft_push WHERE user_id = ${uid} AND endpoint NOT IN (SELECT endpoint FROM ft_push WHERE user_id = ${uid} ORDER BY created_at DESC LIMIT 10)`;
  }
  if (b.action === 'subscribe' || b.action === 'prefs') {
    const days = okDays(b.days);
    if (days) await sql`INSERT INTO ft_reminders (user_id, days, enabled) VALUES (${uid}, ${days}, ${b.enabled !== false})
      ON CONFLICT (user_id) DO UPDATE SET days = EXCLUDED.days, enabled = EXCLUDED.enabled, updated_at = now()`;
    return json({ ok: true });
  }
  if (b.action === 'unsubscribe') {
    if (typeof b.endpoint === 'string') await sql`DELETE FROM ft_push WHERE endpoint = ${b.endpoint} AND user_id = ${uid}`;
    await sql`UPDATE ft_reminders SET enabled = false, updated_at = now() WHERE user_id = ${uid}`;
    return json({ ok: true });
  }
  if (b.action === 'test') {
    const n = await sendPush(uid, { title: 'Notificações ligadas ✅', body: 'É assim que o GymGuia vai te lembrar dos treinos.', url: '/#hoje', tag: 'teste' });
    return json({ ok: n > 0, sent: n });
  }
  return json({ error: 'bad_action' }, 400);
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
