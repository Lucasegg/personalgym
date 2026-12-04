// Painel admin: só usuários com papel "admin" no Neon Auth.
import { userId, sql, json, roleOf, getSetting, safe } from './_lib/auth.js';
import { audit } from './_lib/audit.js';
import { paywallOn, priceCents, mpReady, promoCfg, trialDays, gymList } from './_lib/access.js';
import { emailReady, sendEmail } from './_lib/notify.js';

/** Admin: tudo. Colaborador: só a lista de pessoas com a situação (pagou, não pagou, cortesia...) e as mensagens. */
async function guard(req, allowColab = false) {
  const uid = await userId(req);
  if (!uid) return { res: json({ error: 'unauthorized' }, 401) };
  const role = await roleOf(uid);
  if (role === 'admin' || (allowColab && role === 'colab')) return { uid, role };
  return { res: json({ error: 'forbidden' }, 403) };
}

/** Situação de acesso para o colaborador ver (sem valores, datas de pagamento ou pedidos). */
function situacao(u) {
  const r = String(u.role || '');
  if (r.includes('admin')) return 'admin';
  if (r.includes('colab')) return 'colaborador';
  if (u.access === 'cortesia') return 'cortesia';
  if (u.access === 'removido') return 'acesso removido';
  if (u.access === 'antigo') return 'conta antiga';
  if (u.access === 'teste') return u.access_until && new Date(u.access_until) > new Date() ? 'teste grátis' : 'teste encerrado';
  if (u.access === 'pago') return u.access_until && new Date(u.access_until) > new Date() ? 'pagou (em dia)' : 'não pagou (vencida)';
  return 'não pagou';
}

/** Números de vendas e assinantes para o painel (meses no fuso de Brasília). */
async function stats() {
  const tz = 'America/Sao_Paulo';
  const [m] = await sql`SELECT
      coalesce(sum(price_cents) FILTER (WHERE date_trunc('month', paid_at AT TIME ZONE ${tz}) = date_trunc('month', now() AT TIME ZONE ${tz})), 0)::int AS mes,
      count(*) FILTER (WHERE date_trunc('month', paid_at AT TIME ZONE ${tz}) = date_trunc('month', now() AT TIME ZONE ${tz}))::int AS mes_n,
      coalesce(sum(price_cents) FILTER (WHERE date_trunc('month', paid_at AT TIME ZONE ${tz}) = date_trunc('month', now() AT TIME ZONE ${tz}) - interval '1 month'), 0)::int AS ant,
      coalesce(sum(price_cents), 0)::int AS total
    FROM ft_orders WHERE status = 'pago'`;
  const meses = await sql`SELECT to_char(m, 'MM/YYYY') AS mes, sum(price_cents)::int AS cents, count(*)::int AS n
    FROM (SELECT date_trunc('month', paid_at AT TIME ZONE ${tz}) AS m, price_cents FROM ft_orders WHERE status = 'pago' AND paid_at > now() - interval '6 months') x
    GROUP BY m ORDER BY m DESC`;
  const [a] = await sql`SELECT
      (SELECT count(*) FROM ft_subs WHERE status = 'ativa')::int AS cartao,
      count(*) FILTER (WHERE kind = 'pago' AND expires_at > now() AND NOT EXISTS (SELECT 1 FROM ft_subs s WHERE s.user_id = ft_access.user_id AND s.status = 'ativa'))::int AS avulso,
      count(*) FILTER (WHERE kind = 'teste' AND expires_at > now())::int AS teste,
      count(*) FILTER (WHERE kind = 'cortesia')::int AS cortesia,
      count(*) FILTER (WHERE kind = 'antigo')::int AS antigo,
      count(*) FILTER (WHERE kind = 'pago' AND expires_at BETWEEN now() - interval '30 days' AND now())::int AS nao_renovou
    FROM ft_access`;
  const [t] = await sql`SELECT count(*)::int AS fim,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ft_orders o WHERE o.user_id = x.user_id AND o.status = 'pago'))::int AS pagou
    FROM (SELECT user_id FROM ft_access WHERE kind = 'teste' AND expires_at BETWEEN now() - interval '30 days' AND now()
          UNION SELECT user_id FROM ft_access WHERE note = 'teste grátis' AND kind = 'pago' AND granted_at > now() - interval '37 days') x`;
  const vencem = await sql`SELECT u.email, a.expires_at, a.kind FROM ft_access a JOIN neon_auth."user" u ON u.id::text = a.user_id
    WHERE a.kind IN ('pago', 'teste') AND a.expires_at BETWEEN now() AND now() + interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM ft_subs s WHERE s.user_id = a.user_id AND s.status = 'ativa') ORDER BY a.expires_at LIMIT 30`;
  const [r] = await sql`SELECT count(*)::int AS entraram, count(*) FILTER (WHERE status = 'premiada')::int AS pagaram, count(*) FILTER (WHERE status = 'bloqueada')::int AS bloqueadas FROM ft_referrals`;
  return { ...m, meses, ...a, testeFim: t.fim, testePagou: t.pagou, vencem, refEntraram: r.entraram, refPagaram: r.pagaram, refBloqueadas: r.bloqueadas };
}

async function getHandler(req) {
  const g = await guard(req, true); if (g.res) return g.res;
  const users = await sql`
    SELECT u.id::text AS id, u.name, u.email, coalesce(u.role,'user') AS role, u."createdAt" AS created,
      (SELECT count(*) FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted)::int AS logs,
      (SELECT max(l.body->>'date') FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted) AS last,
      (SELECT max(s."updatedAt") FROM neon_auth.session s WHERE s."userId" = u.id) AS seen,
      a.kind AS access, a.granted_at AS access_at, a.note AS access_note, a.expires_at AS access_until,
      (SELECT s.status FROM ft_subs s WHERE s.user_id = u.id::text ORDER BY (s.status = 'ativa') DESC, s.created_at DESC LIMIT 1) AS sub,
      (SELECT count(*) FROM ft_referrals r WHERE r.referrer = u.id::text AND r.status = 'premiada')::int AS refs
    FROM neon_auth."user" u LEFT JOIN ft_access a ON a.user_id = u.id::text ORDER BY u."createdAt"`;
  if (g.role === 'colab') {
    const messages = await sql`SELECT id, created_at, name, email, subject, body, read FROM ft_messages ORDER BY created_at DESC LIMIT 100`;
    return json({ limited: true, me: g.uid, users: users.map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role, created: u.created, logs: u.logs, last: u.last, situacao: situacao(u) })), messages });
  }
  const orders = await sql`SELECT o.id, o.created_at, o.paid_at, o.status, o.price_cents, o.method, (o.sub_id IS NOT NULL) AS sub, u.email
    FROM ft_orders o LEFT JOIN neon_auth."user" u ON u.id::text = o.user_id WHERE o.status <> 'aberto' ORDER BY o.created_at DESC LIMIT 50`;
  const messages = await sql`SELECT id, created_at, name, email, subject, body, read FROM ft_messages ORDER BY created_at DESC LIMIT 100`;
  return json({ adminNotify: { cadastro: true, pagamento: true, ...((await getSetting('admin_notify', {})) || {}) }, emailReady: emailReady(), stats: await stats(), trial: await trialDays(), gyms: await gymList(), me: g.uid, signupOpen: await getSetting('signup_open', true), paywall: await paywallOn(), price: await priceCents(), promo: await promoCfg(), mp: mpReady(), users, messages, orders });
}

// { action: 'role', id, role: 'admin' | 'user' }  ou  { action: 'signup', open: boolean }
async function postHandler(req) {
  const g = await guard(req, true); if (g.res) return g.res;
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  // Colaborador só pode marcar mensagens como lidas; o resto (papéis, cortesias, preços, cobrança) é só do admin.
  if (g.role !== 'admin' && b.action !== 'msgread') { await audit(req, 'seguranca', 'colaborador_tentou_' + String(b.action || '').slice(0, 30), { severity: 'alta', userId: g.uid, status: 403 }); return json({ error: 'forbidden' }, 403); }
  await audit(req, 'acao', 'admin_' + String(b.action || '').slice(0, 30), { userId: g.uid, detail: { id: b.id, role: b.role, on: b.on, open: b.open, cents: b.cents, months: b.months, days: b.days } });
  if (b.action === 'role') {
    if (typeof b.id !== 'string' || !['admin', 'colab', 'user'].includes(b.role)) return json({ error: 'bad_request' }, 400);
    if (b.id === g.uid && b.role !== 'admin') return json({ error: 'self_demote' }, 400);
    const [r] = await sql`SELECT public.ft_set_role(${b.id}, ${b.role}) AS n`;
    if (!r.n) return json({ error: 'not_found' }, 404);
    return json({ ok: true });
  }
  if (b.action === 'signup') {
    const open = !!b.open;
    await sql`INSERT INTO ft_settings (key, value) VALUES ('signup_open', ${JSON.stringify(open)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, signupOpen: open });
  }
  if (b.action === 'paywall') {
    const on = !!b.on;
    // Ao ligar a cobrança, quem já tem conta continua entrando (acesso "antigo"): só novos cadastros pagam.
    if (on) await sql`INSERT INTO ft_access (user_id, kind, granted_by) SELECT u.id::text, 'antigo', ${g.uid} FROM neon_auth."user" u ON CONFLICT (user_id) DO NOTHING`;
    await sql`INSERT INTO ft_settings (key, value) VALUES ('paywall', ${JSON.stringify(on)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, paywall: on });
  }
  if (b.action === 'price') {
    const c = Math.round(Number(b.cents));
    if (!Number.isInteger(c) || c < 100 || c > 100000) return json({ error: 'bad_request' }, 400);
    await sql`INSERT INTO ft_settings (key, value) VALUES ('price_cents', ${JSON.stringify(c)})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, price: c });
  }
  if (b.action === 'promo') {
    const c = Math.round(Number(b.cents)), m = Math.round(Number(b.months));
    if (!Number.isInteger(c) || c < 100 || c > 100000 || !Number.isInteger(m) || m < 0 || m > 24) return json({ error: 'bad_request' }, 400);
    for (const [k, v] of [['promo_price_cents', c], ['promo_months', m]])
      await sql`INSERT INTO ft_settings (key, value) VALUES (${k}, ${JSON.stringify(v)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true });
  }
  if (b.action === 'gyms') {
    if (!Array.isArray(b.gyms) || b.gyms.length > 60) return json({ error: 'bad_request' }, 400);
    const seen = new Set(), list = [];
    for (const g of b.gyms) {
      const n = String(g && g.n || '').trim().slice(0, 40), c = String(g && g.c || ''), c2 = String(g && g.c2 || '');
      if (!n || seen.has(n.toLowerCase())) continue;
      seen.add(n.toLowerCase()); list.push({ n, c: /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null, c2: /^#[0-9a-f]{6}$/i.test(c2) ? c2.toLowerCase() : null });
    }
    await sql`INSERT INTO ft_settings (key, value) VALUES ('gyms', ${JSON.stringify(list)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, gyms: list });
  }
  if (b.action === 'testemail') {
    const [u] = await sql`SELECT email FROM neon_auth."user" WHERE id::text = ${g.uid}`;
    const ok = emailReady() && u && await sendEmail(u.email, { subject: 'Teste de e-mail do GymGuia', title: 'O e-mail do GymGuia está funcionando ✅', body: 'Este é um teste enviado pelo painel admin. Daqui em diante você recebe aqui os avisos de novos cadastros e pagamentos.', url: '/#admin', button: 'Abrir o painel admin' });
    return json({ ok: !!ok, to: u && u.email ? u.email.replace(/^(.{2}).*@/, '$1***@') : null }, ok ? 200 : 502);
  }
  if (b.action === 'notify') {
    const v = { cadastro: b.cadastro !== false, pagamento: b.pagamento !== false };
    await sql`INSERT INTO ft_settings (key, value) VALUES ('admin_notify', ${JSON.stringify(v)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, adminNotify: v });
  }
  if (b.action === 'trial') {
    const d = Math.round(Number(b.days));
    if (!Number.isInteger(d) || d < 0 || d > 30) return json({ error: 'bad_request' }, 400);
    await sql`INSERT INTO ft_settings (key, value) VALUES ('trial_days', ${JSON.stringify(d)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    return json({ ok: true, trial: d });
  }
  if (b.action === 'grant' || b.action === 'revoke') {
    if (typeof b.id !== 'string' || b.id.length > 80) return json({ error: 'bad_request' }, 400);
    const [u] = await sql`SELECT 1 FROM neon_auth."user" WHERE id::text = ${b.id}`;
    if (!u) return json({ error: 'not_found' }, 404);
    if (b.action === 'grant') {
      const note = typeof b.note === 'string' ? b.note.slice(0, 120) : null;
      await sql`INSERT INTO ft_access (user_id, kind, granted_by, note) VALUES (${b.id}, 'cortesia', ${g.uid}, ${note})
        ON CONFLICT (user_id) DO UPDATE SET kind = 'cortesia', granted_by = EXCLUDED.granted_by, note = EXCLUDED.note, granted_at = now(), expires_at = NULL`;
    } else await sql`UPDATE ft_access SET kind = 'removido', expires_at = now(), note = 'acesso removido pelo admin', granted_by = ${g.uid}, granted_at = now() WHERE user_id = ${b.id}`;
    return json({ ok: true });
  }
  if (b.action === 'msgread') {
    const id = parseInt(b.id); if (!id) return json({ error: 'bad_request' }, 400);
    await sql`UPDATE ft_messages SET read = ${!!b.read} WHERE id = ${id}`;
    return json({ ok: true });
  }
  return json({ error: 'bad_action' }, 400);
}

export const GET = safe(getHandler);
export const POST = safe(postHandler);
