// Registro de ações e de eventos de segurança (ft_audit), visto no painel admin → Logs.
// Nunca guarda senha, token, dados de cartão nem o IP em si (só um hash). Falhar ao registrar nunca derruba a requisição.
import { createHash } from 'node:crypto';
import { sql } from './auth.js';

/** Hash do IP (não guardamos o IP). */
export const ipHashOf = req => { const ip = (req && req.headers.get('x-forwarded-for') || '').split(',')[0].trim(); return ip ? createHash('sha256').update((process.env.NEON_AUTH_JWKS_URL || 'gymguia') + '|' + ip).digest('hex').slice(0, 32) : null; };

// Assinaturas de ataque comuns (inclusive tentativas que ainda não têm nome, por padrão de comportamento):
// SQL injection, XSS, path traversal, injeção de template/comando, Log4Shell, SSRF a endereços internos, protótipo.
const SIGS = [
  ['sql_injection', /(\bunion\b[\s\/*]+(all[\s\/*]+)?select\b|'\s*or\s*'?\d+'?\s*=\s*'?\d+|;\s*(drop|truncate|alter|delete)\s+\w|\bsleep\s*\(\s*\d|\bpg_sleep\b|\binformation_schema\b)/i],
  ['xss', /(<\s*script\b|javascript\s*:|\bon(error|load|mouseover|focus|click)\s*=|<\s*(iframe|svg|img|object|embed)\b[^>]*\bon\w+\s*=|document\.cookie|\beval\s*\()/i],
  ['path_traversal', /(\.\.[\/\\]|%2e%2e(%2f|%5c)|\/etc\/passwd|\\windows\\win\.ini)/i],
  ['template_injection', /(\{\{\s*[\w.]+\s*\}\}|\$\{\s*(jndi|env|sys|java)\s*:|<%=|\{\%\s*\w)/i],
  ['command_injection', /(;|\|\||&&|`|\$\()\s*(cat|curl|wget|bash|sh|nc|rm|chmod|python|powershell)\b/i],
  ['ssrf', /(169\.254\.169\.254|metadata\.google\.internal|\blocalhost\b:\d|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i],
  ['prototype_pollution', /(__proto__|constructor\s*\[\s*["']?prototype)/i],
];

/** Procura padrões de ataque num texto (URL ou corpo). Devolve a lista de tipos encontrados. */
export function scan(text) {
  if (!text) return [];
  let t = String(text).slice(0, 20000);
  try { t += ' ' + decodeURIComponent(t.replace(/\+/g, ' ')); } catch { /* texto não codificado */ }
  return SIGS.filter(([, re]) => re.test(t)).map(([k]) => k);
}

const clip = (v, n = 300) => typeof v === 'string' ? v.slice(0, n) : v;
/** Limpa o detalhe: tira campos sensíveis e corta textos longos. */
function cleanDetail(d) {
  if (!d || typeof d !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(d).slice(0, 20)) {
    if (/pass|senha|token|secret|card|cartao|cvv|authorization|cookie/i.test(k)) continue;
    out[k] = v && typeof v === 'object' ? clip(JSON.stringify(v), 300) : clip(v);
  }
  return out;
}

let burst = { t: 0, n: 0 };
/** Grava um evento. kind: acao | seguranca | erro; severity: info | aviso | alta. */
export async function audit(req, kind, event, { severity = 'info', userId = null, status = null, detail = null } = {}) {
  try {
    const now = Date.now();
    if (now - burst.t > 60e3) burst = { t: now, n: 0 };
    if (++burst.n > 300 && severity !== 'alta') return; // contra inundação de registros por instância
    let path = null, method = null;
    if (req) { try { const u = new URL(req.url); path = clip(u.pathname + (u.search ? u.search.slice(0, 200) : ''), 260); } catch { /* sem URL */ } method = req.method; }
    await sql`INSERT INTO ft_audit (kind, severity, event, user_id, ip_hash, method, path, status, detail)
      VALUES (${kind}, ${severity}, ${clip(event, 80)}, ${userId}, ${ipHashOf(req)}, ${method}, ${path}, ${status}, ${JSON.stringify(cleanDetail(detail))})`;
  } catch (e) { console.error('audit_falhou', e?.message); }
}
