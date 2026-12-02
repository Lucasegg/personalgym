// Aviso de pagamento do Mercado Pago (webhook). Confere a assinatura (se configurada) e busca o
// pagamento na API com a nossa chave; nunca confia no corpo do aviso. Responde rápido com 200.
import { json, safe } from './_lib/auth.js';
import { confirmPaymentId, mpReady, signatureOk } from './_lib/access.js';

async function postHandler(req) {
  if (!mpReady()) return json({ ok: false }, 503);
  const url = new URL(req.url);
  let b = {}; try { b = await req.json(); } catch { /* aviso sem corpo: usa a URL */ }
  const type = b.type || url.searchParams.get('type') || url.searchParams.get('topic');
  const id = String((b.data && b.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
  if (type !== 'payment' || !id) return json({ ok: true, ignored: true });
  if (!signatureOk(req.headers.get('x-signature'), req.headers.get('x-request-id'), id)) return json({ ok: false }, 401);
  try { await confirmPaymentId(id); }
  catch (e) { console.error('mpwebhook', e?.message); return json({ ok: false }, 500); } // o Mercado Pago tenta de novo
  return json({ ok: true });
}

export const POST = safe(postHandler);
