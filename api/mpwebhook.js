// Aviso do Mercado Pago (webhook): pagamento avulso, assinatura ou cobrança da assinatura.
// Confere a assinatura do aviso (se configurada) e busca tudo na API com a nossa chave; nunca confia no corpo.
import { json, safe } from './_lib/auth.js';
import { audit } from './_lib/audit.js';
import { confirmPaymentId, confirmSubNotice, mpReady, signatureOk } from './_lib/access.js';

const TYPES = ['payment', 'subscription_preapproval', 'subscription_authorized_payment'];

const recent = new Map(); // id → hora: o mesmo aviso repetido em 60 s não consulta a API de novo
let windowStart = 0, count = 0;
async function postHandler(req) {
  if (!mpReady()) return json({ ok: false }, 503);
  const url = new URL(req.url);
  let b = {}; try { b = await req.json(); } catch { /* aviso sem corpo: usa a URL */ }
  const type = b.type || url.searchParams.get('type') || url.searchParams.get('topic');
  const id = String((b.data && b.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
  if (!TYPES.includes(type) || !id || id.length > 64) return json({ ok: true, ignored: true });
  if (!signatureOk(req.headers.get('x-signature'), req.headers.get('x-request-id'), id)) { await audit(req, 'seguranca', 'aviso_pagamento_assinatura_invalida', { severity: 'alta', status: 401 }); return json({ ok: false }, 401); }
  const now = Date.now();
  if (now - windowStart > 60e3) { windowStart = now; count = 0; }
  if (++count > 120) return json({ ok: false }, 429); // o Mercado Pago tenta de novo depois
  const key = type + ':' + id;
  if (now - (recent.get(key) || 0) < 60e3) return json({ ok: true, repeated: true });

  try { if (type === 'payment') await confirmPaymentId(id); else await confirmSubNotice(type, id); recent.set(key, now); if (recent.size > 2000) recent.clear(); }
  catch (e) { console.error('mpwebhook', e?.message); return json({ ok: false }, 500); } // o Mercado Pago tenta de novo
  return json({ ok: true });
}

export const POST = safe(postHandler);
