// Tarefas diárias (Vercel Cron, ~7h30 de Brasília): confere assinaturas no Mercado Pago,
// avisa sobre mensalidade perto de vencer/vencida e manda o lembrete de treino do dia.
import { sql, json, safe } from './_lib/auth.js';
import { accessOf, mpReady, syncSub } from './_lib/access.js';
import { notify } from './_lib/notify.js';

const TZ = 'America/Sao_Paulo';
/** Data de hoje em Brasília (AAAA-MM-DD) e dia da semana (0 = domingo). */
function hoje() {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return { ymd, dow: new Date(ymd + 'T12:00:00Z').getUTCDay() };
}
const dmy = d => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(new Date(d));

/** Confere assinaturas ativas, pausadas e pendentes recentes (pega cobranças sem depender do webhook). */
async function assinaturas() {
  if (!mpReady()) return 0;
  const subs = await sql`SELECT * FROM ft_subs WHERE status IN ('ativa', 'pausada') OR (status = 'pendente' AND created_at > now() - interval '3 days')`;
  for (const s of subs) { try { await syncSub(s); } catch (e) { console.error('cron_assinatura', e?.message); } }
  return subs.length;
}

/** Avisos de vencimento (3 dias antes e no dia em que venceu), para quem não tem assinatura ativa. */
async function vencimentos() {
  const rows = await sql`SELECT a.user_id, a.expires_at,
      (a.expires_at > now()) AS antes
    FROM ft_access a
    WHERE a.kind = 'pago' AND a.expires_at IS NOT NULL
      AND (a.expires_at BETWEEN now() + interval '2 days' AND now() + interval '3 days 12 hours'
           OR a.expires_at BETWEEN now() - interval '1 day' AND now())
      AND NOT EXISTS (SELECT 1 FROM ft_subs s WHERE s.user_id = a.user_id AND s.status = 'ativa')`;
  let n = 0;
  for (const r of rows) {
    const ref = new Date(r.expires_at).toISOString().slice(0, 10);
    const msg = r.antes
      ? { title: `Sua mensalidade vence em ${dmy(r.expires_at)}`, body: 'Renove para continuar com a sua ficha, as cargas sugeridas e o acompanhamento. Os dias que faltam são somados aos próximos 30.', url: '/#hoje', button: 'Renovar acesso' }
      : { title: 'Sua mensalidade venceu', body: 'Seus treinos, fichas e avaliações continuam guardados. Renove para voltar a usar o app de onde parou.', url: '/#hoje', button: 'Renovar acesso' };
    try { if (await notify(r.user_id, r.antes ? 'vence3' : 'venceu', ref, msg, { email: true })) n++; } catch (e) { console.error('cron_vencimento', e?.message); }
  }
  return n;
}

/** Lembrete de treino: dia escolhido, aparelho inscrito, acesso ativo e ainda não treinou hoje. */
async function lembretes() {
  const { ymd, dow } = hoje();
  const rows = await sql`SELECT r.user_id FROM ft_reminders r
    WHERE r.enabled AND ${dow} = ANY (r.days)
      AND EXISTS (SELECT 1 FROM ft_push p WHERE p.user_id = r.user_id)
      AND NOT EXISTS (SELECT 1 FROM ft_logs l WHERE l.user_id = r.user_id AND NOT l.deleted AND l.body->>'date' = ${ymd})`;
  let n = 0;
  for (const r of rows) {
    try {
      if (!(await accessOf(r.user_id)).has) continue;
      if (await notify(r.user_id, 'treino', ymd, { title: 'Hoje é dia de treino 💪', body: 'Sua ficha de hoje está pronta, com as cargas sugeridas. Bora?', url: '/#hoje' })) n++;
    } catch (e) { console.error('cron_lembrete', e?.message); }
  }
  return n;
}

async function getHandler(req) {
  const secret = process.env.CRON_SECRET;
  if (secret) { if (req.headers.get('authorization') !== 'Bearer ' + secret) return json({ error: 'unauthorized' }, 401); }
  else {
    // Sem CRON_SECRET na Vercel: aceita no máximo uma execução a cada 20 horas (chamar antes só adianta o dia).
    const run = await sql`INSERT INTO ft_settings (key, value) VALUES ('cron_last', to_jsonb(now()::text)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      WHERE ft_settings.updated_at < now() - interval '20 hours' RETURNING 1`;
    if (!run.length) return json({ ok: true, skipped: true });
  }
  const out = {};
  for (const [k, f] of [['assinaturas', assinaturas], ['vencimentos', vencimentos], ['lembretes', lembretes]]) {
    try { out[k] = await f(); } catch (e) { console.error('cron_' + k, e?.message); out[k] = 'erro'; }
  }
  return json(out);
}

export const GET = safe(getHandler);
