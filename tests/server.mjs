// Testes das funções do servidor (api/*.js) contra uma cópia do banco SEM DADOS REAIS
// (ramificação Neon "ci-testes", criada só com a estrutura). Precisa do segredo CI_DATABASE_URL
// (usuário ft_ci, que só existe nessa cópia). Sem o segredo, os testes são pulados.
import http from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { neon } from '@neondatabase/serverless';

const DB = process.env.CI_DATABASE_URL;
if (!DB) { console.log('CI_DATABASE_URL não definido: testes do servidor pulados.'); process.exit(0); }
if (!/ep-crimson-darkness/.test(DB)) { console.error('Por segurança, estes testes só rodam na cópia ci-testes.'); process.exit(1); }

const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001', USER = 'aaaaaaaa-0000-4000-8000-000000000002', TEMP = 'aaaaaaaa-0000-4000-8000-000000000003';
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails++; };

// JWKS local: tokens assinados aqui, verificados pela API como se viessem do Neon Auth
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const jwk = { ...(await exportJWK(publicKey)), kid: 'ci', alg: 'EdDSA' };
const srv = http.createServer((req, res) => {
  if (req.url === '/jwks.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ keys: [jwk] })); }
  if (req.url.startsWith('/auth/sign-in/email')) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"code":"INVALID_EMAIL_OR_PASSWORD"}'); }
  res.writeHead(404); res.end();
}).listen(8790);
process.env.DATABASE_URL = DB;
process.env.NEON_AUTH_JWKS_URL = 'http://localhost:8790/jwks.json';
process.env.NEON_AUTH_BASE_URL = 'http://localhost:8790/auth';

const tok = (sub) => new SignJWT({}).setProtectedHeader({ alg: 'EdDSA', kid: 'ci' }).setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(privateKey);
const req = (path, { method = 'GET', token, body, ip } = {}) => new Request('https://ci.test' + path, {
  method, body: body ? JSON.stringify(body) : undefined,
  headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(ip ? { 'x-forwarded-for': ip } : {}) },
});
const J = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });

const sync = await import('../api/sync.js'), admin = await import('../api/admin.js'), contact = await import('../api/contact.js'), account = await import('../api/account.js'), proxy = await import('../api/authproxy.js');
const sql = neon(DB);
await sql`SELECT public.ft_ci_reset()`;
const tA = await tok(ADMIN), tU = await tok(USER), tT = await tok(TEMP);

try {
  console.log('Sincronização (/api/sync)');
  ok((await sync.GET(req('/api/sync'))).status === 401, 'sem token: 401');
  ok((await sync.GET(req('/api/sync', { token: 'aaa.bbb.ccc' }))).status === 401, 'token inválido: 401');
  let r = await J(await sync.POST(req('/api/sync', { method: 'POST', token: tU, body: { state: { perfil: { obj: 'hip' } }, stateUpdatedAt: 1000, logs: [{ id: 'L1', date: '2026-12-01', ex: [], dur: 30 }] } })));
  ok(r.status === 200, 'grava estado e treino');
  r = await J(await sync.GET(req('/api/sync', { token: tU })));
  ok(r.body.state?.perfil?.obj === 'hip' && r.body.logs.length === 1 && r.body.isAdmin === false, 'lê o próprio estado e treino; não é admin');
  await sync.POST(req('/api/sync', { method: 'POST', token: tU, body: { logs: [{ id: 'L1', date: '2026-12-01', ex: [], dur: 55, u: 2000 }] } }));
  await sync.POST(req('/api/sync', { method: 'POST', token: tU, body: { logs: [{ id: 'L1', date: '2026-12-01', ex: [], dur: 10, u: 1 }] } }));
  r = await J(await sync.GET(req('/api/sync', { token: tU })));
  ok(r.body.logs[0].dur === 55, 'edição mais nova vence; versão antiga é ignorada');
  await sync.POST(req('/api/sync', { method: 'POST', token: tU, body: { state: { perfil: { obj: 'for' } }, stateUpdatedAt: 500 } }));
  r = await J(await sync.GET(req('/api/sync', { token: tU })));
  ok(r.body.state.perfil.obj === 'hip', 'estado mais antigo não sobrescreve o mais novo');
  r = await J(await sync.GET(req('/api/sync', { token: tA })));
  ok(r.body.logs.length === 0 && r.body.state === null && r.body.isAdmin === true, 'outro usuário não vê dados alheios; admin reconhecido');
  await sync.POST(req('/api/sync', { method: 'POST', token: tU, body: { deleted: ['L1'] } }));
  r = await J(await sync.GET(req('/api/sync', { token: tU })));
  ok(r.body.logs.length === 0 && r.body.deleted.includes('L1'), 'exclusão de treino propaga');

  console.log('Painel admin (/api/admin)');
  ok((await admin.GET(req('/api/admin', { token: tU }))).status === 403, 'usuário comum: 403');
  r = await J(await admin.GET(req('/api/admin', { token: tA })));
  ok(r.status === 200 && r.body.users.length >= 3, 'admin lista usuários');
  r = await J(await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'admin' } })));
  ok(r.status === 200 && (await J(await sync.GET(req('/api/sync', { token: tU })))).body.isAdmin === true, 'promove a admin');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: USER, role: 'user' } }));
  ok((await J(await sync.GET(req('/api/sync', { token: tU })))).body.isAdmin === false, 'remove admin');
  ok((await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'role', id: ADMIN, role: 'user' } }))).status === 400, 'admin não remove o próprio acesso');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'signup', open: false } }));
  r = await J(await proxy.POST(req('/api/authproxy?__p=sign-up/email', { method: 'POST', body: { email: 'novo@ci.test', password: 'x' } })));
  ok(r.status === 403 && r.body.code === 'SIGNUP_CLOSED', 'cadastros fechados bloqueiam sign-up');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'signup', open: true } }));

  console.log('Fale com a equipe (/api/contact)');
  ok((await contact.POST(req('/api/contact', { method: 'POST', body: { name: 'A', email: 'x', body: 'curto' } }))).status === 400, 'dados inválidos: 400');
  r = await J(await contact.POST(req('/api/contact', { method: 'POST', ip: '10.0.0.9', body: { name: 'Visitante', email: 'v@ci.test', subject: 'Dúvida', body: 'Mensagem de teste automático.' } })));
  ok(r.status === 200, 'mensagem válida é gravada');
  r = await J(await admin.GET(req('/api/admin', { token: tA })));
  const msg = r.body.messages.find(m => m.email === 'v@ci.test');
  ok(!!msg && msg.read === false, 'mensagem aparece no painel admin');
  await admin.POST(req('/api/admin', { method: 'POST', token: tA, body: { action: 'msgread', id: msg.id, read: true } }));
  ok((await J(await admin.GET(req('/api/admin', { token: tA })))).body.messages.find(m => m.id === msg.id).read === true, 'marcar como lida');

  console.log('Limite de tentativas (/api/auth)');
  let last;
  for (let i = 0; i < 9; i++) last = await proxy.POST(req('/api/authproxy?__p=sign-in/email', { method: 'POST', ip: '10.0.0.7', body: { email: 'alvo@ci.test', password: 'errada' } }));
  ok(last.status === 429, 'após 8 senhas erradas para o mesmo e-mail: 429');

  console.log('Excluir conta (/api/account)');
  await sync.POST(req('/api/sync', { method: 'POST', token: tT, body: { state: { perfil: {} }, stateUpdatedAt: 1, logs: [{ id: 'T1', date: '2026-12-01', ex: [] }] } }));
  ok((await account.POST(req('/api/account', { method: 'POST', token: tT, body: { action: 'delete', confirm: 'errado' } }))).status === 400, 'sem confirmação: 400');
  ok((await account.POST(req('/api/account', { method: 'POST', token: tT, body: { action: 'delete', confirm: 'EXCLUIR' } }))).status === 200, 'exclui a conta');
  const [left] = await sql`SELECT (SELECT count(*) FROM neon_auth."user" WHERE id::text = ${TEMP})::int AS u, (SELECT count(*) FROM ft_logs WHERE user_id = ${TEMP})::int AS l, (SELECT count(*) FROM ft_state WHERE user_id = ${TEMP})::int AS s`;
  ok(left.u === 0 && left.l === 0 && left.s === 0, 'usuário, treinos e estado apagados');
  r = await J(await account.POST(req('/api/account', { method: 'POST', token: tA, body: { action: 'delete', confirm: 'EXCLUIR' } })));
  ok(r.status === 400 && r.body.error === 'last_admin', 'último admin não pode se excluir');
} catch (e) { console.error(e); fails++; }

await sql`SELECT public.ft_ci_reset()`;
srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\nServidor: tudo certo');
process.exit(fails ? 1 : 0);
