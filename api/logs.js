// Logs (só admin): resumo com gráficos, lista filtrável, download em CSV e exclusão de registros antigos
// (mais de 90 dias), que exige a senha do admin.
import { userId, sql, json, roleOf, safe } from './_lib/auth.js';
import { audit, ipHashOf } from './_lib/audit.js';

const KEEP_DAYS = 90;

/** Só admin. */
async function guard(req) {
  const uid = await userId(req);
  if (!uid) return { res: json({ error: 'unauthorized' }, 401) };
  if ((await roleOf(uid)) !== 'admin') return { res: json({ error: 'forbidden' }, 403) };
  return { uid };
}

const csvCell = v => { const t = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };

async function getHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  const u = new URL(req.url);
  const days = Math.max(1, Math.min(365, parseInt(u.searchParams.get('days')) || 7));
  const kind = ['acao', 'seguranca', 'erro'].includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : null;
  const sev = ['info', 'aviso', 'alta'].includes(u.searchParams.get('sev')) ? u.searchParams.get('sev') : null;
  if (u.searchParams.get('format') === 'csv') {
    const rows = await sql`SELECT a.at, a.kind, a.severity, a.event, us.email, a.ip_hash, a.method, a.path, a.status, a.detail
      FROM ft_audit a LEFT JOIN neon_auth."user" us ON us.id::text = a.user_id
      WHERE a.at > now() - make_interval(days => ${days}) AND (${kind}::text IS NULL OR a.kind = ${kind}) AND (${sev}::text IS NULL OR a.severity = ${sev})
      ORDER BY a.at DESC LIMIT 50000`;
    await audit(req, 'acao', 'logs_baixados', { userId: g.uid, detail: { dias: days, linhas: rows.length } });
    const head = ['data_hora_utc', 'tipo', 'gravidade', 'evento', 'email', 'ip_hash', 'metodo', 'caminho', 'status', 'detalhe'];
    const body = rows.map(r => [new Date(r.at).toISOString(), r.kind, r.severity, r.event, r.email, r.ip_hash, r.method, r.path, r.status, r.detail].map(csvCell).join(',')).join('\n');
    return new Response('﻿' + head.join(',') + '\n' + body + '\n', { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="gymguia-logs-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
  }
  const tz = 'America/Sao_Paulo';
  const [perDay, tiles, top, ips, items, meta] = await Promise.all([
    sql`SELECT to_char(date_trunc('day', at AT TIME ZONE ${tz}), 'YYYY-MM-DD') AS d,
        count(*) FILTER (WHERE kind = 'acao')::int AS acao, count(*) FILTER (WHERE kind = 'seguranca')::int AS seguranca, count(*) FILTER (WHERE kind = 'erro')::int AS erro
      FROM ft_audit WHERE at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`,
    sql`SELECT count(*) FILTER (WHERE kind = 'seguranca')::int AS seg, count(*) FILTER (WHERE severity = 'alta')::int AS alta,
        count(*) FILTER (WHERE event = 'login_falhou' OR event = 'forca_bruta_login')::int AS login, count(*) FILTER (WHERE kind = 'erro')::int AS erros,
        count(*) FILTER (WHERE event IN ('origem_bloqueada', 'padrao_de_ataque', 'acesso_negado', 'csp_bloqueou'))::int AS bloqueios
      FROM ft_audit WHERE at > now() - interval '24 hours'`,
    sql`SELECT event, kind, count(*)::int AS n FROM ft_audit WHERE at > now() - make_interval(days => ${days}) AND kind <> 'acao' GROUP BY 1, 2 ORDER BY n DESC LIMIT 8`,
    sql`SELECT ip_hash, count(*)::int AS n, max(at) AS last FROM ft_audit WHERE at > now() - make_interval(days => ${days}) AND kind = 'seguranca' AND ip_hash IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 8`,
    sql`SELECT a.id, a.at, a.kind, a.severity, a.event, us.email, a.ip_hash, a.method, a.path, a.status, a.detail
      FROM ft_audit a LEFT JOIN neon_auth."user" us ON us.id::text = a.user_id
      WHERE a.at > now() - make_interval(days => ${days}) AND (${kind}::text IS NULL OR a.kind = ${kind}) AND (${sev}::text IS NULL OR a.severity = ${sev})
      ORDER BY a.at DESC LIMIT 300`,
    sql`SELECT min(at) AS oldest, count(*) FILTER (WHERE at < now() - make_interval(days => ${KEEP_DAYS}))::int AS old, count(*)::int AS total FROM ft_audit`,
  ]);
  return json({ days, kind, sev, perDay, tiles: tiles[0], top, ips: ips.map(x => ({ ...x, ip_hash: x.ip_hash.slice(0, 10) })), items: items.map(x => ({ ...x, ip_hash: x.ip_hash ? x.ip_hash.slice(0, 10) : null })), meta: { ...meta[0], keepDays: KEEP_DAYS } });
}

/** Confere a senha do admin no serviço de login (e encerra na hora a sessão de teste criada). */
async function passwordOk(req, email, password) {
  const base = process.env.NEON_AUTH_BASE_URL;
  if (!base || !email || typeof password !== 'string' || !password || password.length > 200) return false;
  const origin = new URL(req.url).origin;
  const r = await fetch(base + '/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ email, password, rememberMe: false }), redirect: 'manual' });
  if (!r.ok) return false;
  try {
    const cookies = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map(c => c.split(';')[0]).join('; ');
    const d = await r.json().catch(() => ({}));
    await fetch(base + '/sign-out', { method: 'POST', headers: { 'content-type': 'application/json', origin, ...(cookies ? { cookie: cookies } : {}), ...(d.token ? { authorization: 'Bearer ' + d.token } : {}) }, body: '{}' });
  } catch { /* a sessão de teste expira sozinha */ }
  return true;
}

/** POST { action: 'purge', password }: apaga só registros com mais de 90 dias. */
async function postHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action !== 'purge') return json({ error: 'bad_action' }, 400);
  const ipH = ipHashOf(req);
  const [c] = await sql`SELECT count(*)::int AS n FROM ft_auth_attempts WHERE kind = 'purge' AND NOT ok AND (ip_hash = ${ipH} OR email_hash = ${g.uid}) AND created_at > now() - interval '15 minutes'`;
  if (c.n >= 5) { await audit(req, 'seguranca', 'muitas_tentativas_apagar_logs', { severity: 'alta', userId: g.uid, status: 429 }); return json({ error: 'too_many' }, 429); }
  const [u] = await sql`SELECT email FROM neon_auth."user" WHERE id::text = ${g.uid}`;
  const ok = await passwordOk(req, u && u.email, b.password);
  await sql`INSERT INTO ft_auth_attempts (kind, ip_hash, email_hash, ok) VALUES ('purge', ${ipH}, ${g.uid}, ${ok})`;
  if (!ok) { await audit(req, 'seguranca', 'senha_incorreta_apagar_logs', { severity: 'alta', userId: g.uid, status: 401 }); return json({ error: 'wrong_password' }, 401); }
  const del = await sql`DELETE FROM ft_audit WHERE at < now() - make_interval(days => ${KEEP_DAYS}) RETURNING id`;
  await audit(req, 'acao', 'logs_antigos_apagados', { severity: 'aviso', userId: g.uid, detail: { apagados: del.length, anteriores_a_dias: KEEP_DAYS } });
  return json({ ok: true, deleted: del.length });
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
