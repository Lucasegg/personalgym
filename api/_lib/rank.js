// Ranking mensal: quem mais treinou no mês (dias com treino registrado).
// Colaboradores ficam de fora (o admin participa, a pedido dos usuários); quem desligou "Participar do ranking" também. Só leitura: não altera dados.
// Servido por GET /api/sync?rank=1 (o plano da Vercel limita o número de funções).
import { sql, json, roleOf } from './auth.js';

const TOP = 20;

/** Data de hoje no fuso de Brasília (AAAA-MM-DD). */
function todayBR() { return new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); }

/** Mês no fuso de Brasília (AAAA-MM); off = -1 devolve o mês anterior. */
function monthBR(off = 0) { const d = new Date(Date.now() - 3 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + off); return d.toISOString().slice(0, 7); }

/** Nome público no ranking: primeiro nome + inicial do sobrenome (nunca o e-mail). */
export function pubName(n) {
  const p = String(n || '').replace(/[<>&"']/g, '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return 'Atleta';
  const f = p[0].slice(0, 20);
  return p.length > 1 ? f + ' ' + p[p.length - 1][0].toUpperCase() + '.' : f;
}

/** Monta a classificação: dias com treino (1 por dia) e, no empate, número de treinos. Empates dividem a posição. */
export async function ranking(mes, uptoDay) {
  const rows = await sql`
    WITH d AS (
      SELECT l.user_id, count(DISTINCT l.body->>'date')::int AS dias, count(*)::int AS treinos
      FROM ft_logs l
      WHERE NOT l.deleted AND left(l.body->>'date', 7) = ${mes} AND l.body->>'date' <= ${uptoDay}
      GROUP BY l.user_id)
    SELECT d.user_id, d.dias, least(d.treinos, d.dias * 3) AS treinos, u.name
    FROM d JOIN neon_auth."user" u ON u.id::text = d.user_id
    LEFT JOIN ft_state s ON s.user_id = d.user_id
    WHERE coalesce(u.banned, false) = false
      AND (string_to_array(replace(coalesce(u.role, ''), ' ', ''), ',') && ARRAY['admin']::text[]
           OR NOT (string_to_array(replace(coalesce(u.role, ''), ' ', ''), ',') && ARRAY['colab']::text[]))
      AND coalesce(s.body->>'rankOff', 'false') <> 'true'
    ORDER BY d.dias DESC, treinos DESC, d.user_id`;
  let pos = 0, prev = null;
  return rows.map((r, i) => {
    const k = r.dias + ':' + r.treinos;
    if (k !== prev) { pos = i + 1; prev = k; }
    return { uid: r.user_id, pos, nome: pubName(r.name), dias: r.dias, treinos: r.treinos };
  });
}

/** Resposta do ranking para o usuário logado (com acesso já conferido por quem chama). */
export async function rankResponse(req, uid) {
  const prev = new URL(req.url).searchParams.get('m') === 'prev';
  const mes = monthBR(prev ? -1 : 0);
  const [list, role, st] = await Promise.all([
    ranking(mes, prev ? mes + '-31' : todayBR()),
    roleOf(uid),
    sql`SELECT body->>'rankOff' AS off FROM ft_state WHERE user_id = ${uid}`,
  ]);
  const me = list.find(x => x.uid === uid) || null;
  const strip = x => ({ pos: x.pos, nome: x.nome, dias: x.dias, treinos: x.treinos, eu: x.uid === uid });
  return json({
    mes, prev, total: list.length, role,
    participa: role !== 'colab' && !(st[0] && st[0].off === 'true'),
    top: list.slice(0, TOP).map(strip),
    eu: me ? strip(me) : null,
  });
}
