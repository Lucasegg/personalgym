// Aviso do Mercado Pago (webhook): pagamento avulso, assinatura ou cobrança da assinatura.
// Confere a assinatura do aviso (se configurada) e busca tudo na API com a nossa chave; nunca confia no corpo.
import { json, safe } from './_lib/auth.js';
import { confirmPaymentId, confirmSubNotice, mpReady, signatureOk } from './_lib/access.js';

const TYPES = ['payment', 'subscription_preapproval', 'subscription_authorized_payment'];

async function postHandler(req) {
  if (!mpReady()) return json({ ok: false }, 503);
  const url = new URL(req.url);
  let b = {}; try { b = await req.json(); } catch { /* aviso sem corpo: usa a URL */ }
  const type = b.type || url.searchParams.get('type') || url.searchParams.get('topic');
  const id = String((b.data && b.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '');
  if (!TYPES.includes(type) || !id || id.length > 64) return json({ ok: true, ignored: true });
  if (!signatureOk(req.headers.get('x-signature'), req.headers.get('x-request-id'), id)) return json({ ok: false }, 401);
  try { if (type === 'payment') await confirmPaymentId(id); else await confirmSubNotice(type, id); }
  catch (e) { console.error('mpwebhook', e?.message); return json({ ok: false }, 500); } // o Mercado Pago tenta de novo
  return json({ ok: true });
}

export const POST = safe(postHandler);
