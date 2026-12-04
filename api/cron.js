// Tarefas diárias (Vercel Cron, ~7h30 de Brasília): confere assinaturas no Mercado Pago,
// avisa sobre mensalidade perto de vencer/vencida e manda o lembrete de treino do dia.
import { sql, json, safe } from './_lib/auth.js';
import { accessOf, mpReady, syncSub, processReferrals } from './_lib/access.js';
import { audit } from './_lib/audit.js';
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

/** Avisos de vencimento (mensalidade ou teste grátis): ~2–3 dias antes, no dia em que venceu
 *  e, para quem não voltou, 3 dias depois. Só para quem não tem assinatura ativa no cartão. */
async function vencimentos() {
  const rows = await sql`SELECT a.user_id, a.expires_at, a.kind,
      CASE WHEN a.expires_at > now() THEN 'antes' WHEN a.expires_at > now() - interval '1 day' THEN 'venceu' ELSE 'volta' END AS fase
    FROM ft_access a
    WHERE a.kind IN ('pago', 'teste') AND a.expires_at IS NOT NULL
      AND (a.expires_at BETWEEN now() + interval '2 days' AND now() + interval '3 days 12 hours'
           OR a.expires_at BETWEEN now() - interval '1 day' AND now()
           OR a.expires_at BETWEEN now() - interval '4 days' AND now() - interval '3 days')
      AND NOT EXISTS (SELECT 1 FROM ft_subs s WHERE s.user_id = a.user_id AND s.status = 'ativa')`;
  let n = 0;
  for (const r of rows) {
    const ref = new Date(r.expires_at).toISOString().slice(0, 10);
    const teste = r.kind === 'teste';
    const MSG = {
      antes: teste
        ? { title: `Seu teste grátis termina em ${dmy(r.expires_at)}`, body: 'Gostou da sua ficha? Ative a mensalidade para continuar sem perder nada: os dias que faltam do teste são somados.', button: 'Ativar acesso' }
        : { title: `Sua mensalidade vence em ${dmy(r.expires_at)}`, body: 'Renove para continuar com a sua ficha, as cargas sugeridas e o acompanhamento. Os dias que faltam são somados aos próximos 30.', button: 'Renovar acesso' },
      venceu: teste
        ? { title: 'Seu teste grátis terminou', body: 'Seus treinos e sua ficha continuam guardados. Ative a mensalidade para seguir de onde parou.', button: 'Ativar acesso' }
        : { title: 'Sua mensalidade venceu', body: 'Seus treinos, fichas e avaliações continuam guardados. Renove para voltar a usar o app de onde parou.', button: 'Renovar acesso' },
      volta: { title: 'Sua ficha está esperando por você', body: teste ? 'Seu treino já está montado para o seu objetivo, com as cargas sugeridas. Falta só ativar o acesso.' : 'Que tal voltar esta semana? Seus treinos estão guardados e o app ajusta a ficha se você ficou um tempo parado.', button: 'Voltar a treinar' },
    };
    const msg = { ...MSG[r.fase], url: '/#hoje' };
    const kind = (teste ? 'teste_' : '') + ({ antes: 'vence3', venceu: 'venceu', volta: 'volta' })[r.fase];
    try { if (await notify(r.user_id, kind, ref, msg, { email: true })) n++; } catch (e) { console.error('cron_vencimento', e?.message); }
  }
  return n;
}

/** Conta criada há 1–7 dias que nunca teve acesso (teste grátis desligado) nem pagou: lembra de ativar, uma vez. */
async function ativacao() {
  const rows = await sql`SELECT u.id::text AS user_id FROM neon_auth."user" u
    WHERE u."createdAt" BETWEEN now() - interval '7 days' AND now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM ft_access a WHERE a.user_id = u.id::text)
      AND NOT EXISTS (SELECT 1 FROM ft_orders o WHERE o.user_id = u.id::text AND o.status = 'pago')`;
  let n = 0;
  for (const r of rows) {
    try { if (await notify(r.user_id, 'ativar', 'cadastro', { title: 'Sua ficha já está montada', body: 'Você criou sua conta no GymGuia, mas ainda não ativou o acesso. Ative para receber sua ficha de treino e as cargas sugeridas.', url: '/#hoje', button: 'Ativar acesso' }, { email: true })) n++; }
    catch (e) { console.error('cron_ativacao', e?.message); }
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
  for (const [k, f] of [['assinaturas', assinaturas], ['indicacoes', processReferrals], ['vencimentos', vencimentos], ['ativacao', ativacao], ['lembretes', lembretes]]) {
    try { out[k] = await f(); } catch (e) { console.error('cron_' + k, e?.message); out[k] = 'erro'; }
  }
  await audit(req, 'acao', 'cron', { detail: out });
  return json(out);
}

export const GET = safe(getHandler);
