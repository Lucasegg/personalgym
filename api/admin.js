// Painel admin: só usuários com papel "admin" no Neon Auth.
import { userId, sql, json, isAdmin, getSetting, safe } from './_lib/auth.js';
import { paywallOn, priceCents, mpReady, promoCfg } from './_lib/access.js';

async function guard(req) {
  const uid = await userId(req);
  if (!uid) return { res: json({ error: 'unauthorized' }, 401) };
  if (!(await isAdmin(uid))) return { res: json({ error: 'forbidden' }, 403) };
  return { uid };
}

async function getHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  const users = await sql`
    SELECT u.id::text AS id, u.name, u.email, coalesce(u.role,'user') AS role, u."createdAt" AS created,
      (SELECT count(*) FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted)::int AS logs,
      (SELECT max(l.body->>'date') FROM ft_logs l WHERE l.user_id = u.id::text AND NOT l.deleted) AS last,
      (SELECT max(s."updatedAt") FROM neon_auth.session s WHERE s."userId" = u.id) AS seen,
      a.kind AS access, a.granted_at AS access_at, a.note AS access_note, a.expires_at AS access_until,
      (SELECT s.status FROM ft_subs s WHERE s.user_id = u.id::text ORDER BY (s.status = 'ativa') DESC, s.created_at DESC LIMIT 1) AS sub,
      (SELECT count(*) FROM ft_referrals r WHERE r.referrer = u.id::text AND r.rewarded_at IS NOT NULL)::int AS refs
    FROM neon_auth."user" u LEFT JOIN ft_access a ON a.user_id = u.id::text ORDER BY u."createdAt"`;
  const orders = await sql`SELECT o.id, o.created_at, o.paid_at, o.status, o.price_cents, o.method, (o.sub_id IS NOT NULL) AS sub, u.email
    FROM ft_orders o LEFT JOIN neon_auth."user" u ON u.id::text = o.user_id WHERE o.status <> 'aberto' ORDER BY o.created_at DESC LIMIT 50`;
  const messages = await sql`SELECT id, created_at, name, email, subject, body, read FROM ft_messages ORDER BY created_at DESC LIMIT 100`;
  return json({ me: g.uid, signupOpen: await getSetting('signup_open', true), paywall: await paywallOn(), price: await priceCents(), promo: await promoCfg(), mp: mpReady(), users, messages, orders });
}

// { action: 'role', id, role: 'admin' | 'user' }  ou  { action: 'signup', open: boolean }
async function postHandler(req) {
  const g = await guard(req); if (g.res) return g.res;
  let b; try { b = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (b.action === 'role') {
    if (typeof b.id !== 'string' || !['admin', 'user'].includes(b.role)) return json({ error: 'bad_request' }, 400);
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
  if (b.action === 'grant' || b.action === 'revoke') {
    if (typeof b.id !== 'string' || b.id.length > 80) return json({ error: 'bad_request' }, 400);
    const [u] = await sql`SELECT 1 FROM neon_auth."user" WHERE id::text = ${b.id}`;
    if (!u) return json({ error: 'not_found' }, 404);
    if (b.action === 'grant') {
      const note = typeof b.note === 'string' ? b.note.slice(0, 120) : null;
      await sql`INSERT INTO ft_access (user_id, kind, granted_by, note) VALUES (${b.id}, 'cortesia', ${g.uid}, ${note})
        ON CONFLICT (user_id) DO UPDATE SET kind = 'cortesia', granted_by = EXCLUDED.granted_by, note = EXCLUDED.note, granted_at = now(), expires_at = NULL`;
    } else await sql`DELETE FROM ft_access WHERE user_id = ${b.id}`;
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
