// Relatórios da política de segurança (CSP): o navegador avisa quando bloqueou um script ou conexão
// suspeita (sinal de tentativa de XSS ou extensão maliciosa). Vira evento no log de segurança.
import { audit } from './_lib/audit.js';

let win = { t: 0, n: 0 };
/** Recebe o relatório (formato report-uri ou Reporting API), resume e registra (com limite por minuto). */
export async function POST(req) {
  const now = Date.now(); if (now - win.t > 60e3) win = { t: now, n: 0 };
  if (++win.n > 60) return new Response(null, { status: 204 });
  let b = null; try { const t = await req.text(); if (t.length < 20000) b = JSON.parse(t); } catch { /* corpo inválido */ }
  // Diagnóstico do app (iPhone: contagem do descanso parada, página pulando): só dados técnicos, sem conteúdo pessoal.
  if (b && b.diag && typeof b.diag === 'object') {
    const d = b.diag, ev = Array.isArray(d.ev) ? d.ev.slice(-40).map(x => String(x).slice(0, 120)) : [];
    await audit(req, 'acao', 'diagnostico_app', { detail: { motivo: String(d.motivo || '').slice(0, 40), ua: String(req.headers.get('user-agent') || '').slice(0, 160), pwa: !!d.pwa, estado: String(d.estado || '').slice(0, 400), ev: ev.join(' | ').slice(0, 3500) } });
    return new Response(null, { status: 204 });
  }
  const list = Array.isArray(b) ? b.map(x => x && x.body) : [b && (b['csp-report'] || b)];
  for (const r of list.slice(0, 5)) {
    if (!r) continue;
    const blocked = String(r['blocked-uri'] || r.blockedURL || '').slice(0, 200), dir = String(r['violated-directive'] || r.effectiveDirective || '').slice(0, 60);
    if (/^(chrome|moz|safari)-extension:/.test(blocked)) continue; // extensões do próprio navegador do usuário
    await audit(req, 'seguranca', 'csp_bloqueou', { severity: 'aviso', detail: { bloqueado: blocked, regra: dir, pagina: String(r['document-uri'] || r.documentURL || '').slice(0, 120) } });
  }
  return new Response(null, { status: 204 });
}
export const OPTIONS = () => new Response(null, { status: 204 });
