// Testes de ponta a ponta (Playwright). Rodam no GitHub Actions a cada push: `npm test`.
// 1) app com servidor simulado (tests/mock-server.cjs); 2) cliente de login REAL (auth.js) com o Neon Auth simulado no navegador.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const startMock = require('./mock-server.cjs');
const ROOT = path.join(__dirname, '..');
const SEC = (JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers.find(h => h.source === '/(.*)') || { headers: [] }).headers.reduce((o, h) => (o[h.key] = h.value, o), {});
const M = 'http://localhost:8770/', R = 'http://localhost:8771/';
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails++; };
const user = (p, u = { email: 'lucas@teste.com', id: 'id-lucas', name: 'Lucas' }) => p.addInitScript(x => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify(x)); }, u);

function staticServer(port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
  return new Promise(r => { const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { ...SEC, 'content-type': types[path.extname(f)] || 'text/plain' }); fs.createReadStream(f).pipe(res);
  }).listen(port, () => r(s)); });
}

async function page(b, opts = {}) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', ...opts });
  const p = await c.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message)); p.cons = [];
  p.on('console', m => { if (m.type() !== 'log') p.cons.push(m.type() + ': ' + m.text()); });
  p.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) p.errs.push('CSP: ' + m.text()); });
  return p;
}

(async () => {
  const mock = await startMock(8770), stat = await staticServer(8771);
  const b = await chromium.launch();
  try {
    console.log('Tela inicial, cadastro, sair e isolamento entre contas');
    { const p = await page(b);
      await p.goto(M); await p.waitForTimeout(700);
      ok(await p.isVisible('#landing') && !(await p.isVisible('main')), 'sem login mostra só a tela inicial');
      ok((await p.textContent('#landing .copy')).includes('Todos os direitos reservados'), 'rodapé com copyright');
      await p.click('.hero [data-a=goauth][data-m=signup]'); await p.fill('#aname', 'Lucas'); await p.fill('#aemail', 'lucas@teste.com'); await p.fill('#apass', 'senha1234'); await p.press('#apass', 'Enter');
      const opened = await p.waitForSelector('main', { state: 'visible', timeout: 8000 }).then(() => true, () => false);
      if (!opened) console.log('    diagnóstico:', JSON.stringify({ erros: p.errs, cons: p.cons, card: (await p.textContent('#landing').catch(() => '')).slice(-200) }));
      ok(opened, 'após criar conta, o app abre');
      await p.click('.chk'); await p.click('[data-a=finish]'); await p.waitForTimeout(400);
      await p.click('.acct summary'); await p.click('.acct [data-a=logout]'); await p.waitForTimeout(400);
      ok(await p.isVisible('#landing') && (await p.evaluate(() => localStorage.getItem('ft-logs'))) === null, 'sair volta à tela inicial e apaga dados locais');
      ok(p.errs.length === 0, 'sem erros de JavaScript'); }

    console.log('Páginas institucionais sem login');
    { const p = await page(b);
      for (const [k, t] of [['faq', 'Perguntas frequentes'], ['lgpd', 'LGPD'], ['termos', 'Termos de uso'], ['privacidade', 'Política de privacidade'], ['contato', 'Fale com a equipe']]) {
        await p.goto(M + '#' + k); await p.waitForTimeout(400);
        ok((await p.textContent('#landing .doc h1')).includes(t), `#${k} abre "${t}"`);
      } }

    console.log('Treino: prancha por tempo, anilhas, cardio');
    { const p = await page(b); await user(p);
      await p.goto(M); await p.waitForTimeout(800);
      await p.click('[data-a=sess][data-i="1"]'); await p.waitForTimeout(300);
      const last = (await p.$$('.ex[data-i]')).pop();
      ok((await last.$eval('.set.hd', e => e.textContent)).includes('segundos'), 'prancha registrada em segundos, carga opcional');
      const sq = (await p.$$('.ex[data-i]'))[0]; const kg = await sq.$('input[data-k=kg]'); await kg.fill('80'); await kg.dispatchEvent('input');
      await sq.$eval('.chk', e => e.click()); await p.waitForTimeout(300);
      ok((await (await p.$$('.ex[data-i]'))[0].$eval('.plate', e => e.textContent)).includes('25 + 5'), 'calculadora de anilhas: 80 kg = 25 + 5 por lado');
      await p.click('[data-a=ciopen]'); await p.selectOption('#citipo', 'cardio'); await p.waitForTimeout(200);
      await p.selectOption('#ciint', 'intensa'); await p.click('[data-a=checkin]'); await p.waitForTimeout(300);
      await p.goto(M + '#progresso'); await p.waitForTimeout(400);
      ok((await p.$$eval('.kpi', e => e.map(x => x.textContent).find(t => t.includes('cardio')))).startsWith('60'), 'cardio intenso de 30 min conta 60 min (OMS)');
      ok(p.errs.length === 0, 'sem erros de JavaScript'); }

    console.log('Recorde pessoal');
    { const p = await page(b); await user(p);
      await p.goto(M); await p.waitForTimeout(800);
      for (const kg of ['60', '65']) {
        await p.goto(M + '#hoje'); await p.waitForTimeout(400); await p.click('[data-a=sess][data-i="0"]'); await p.waitForTimeout(300);
        const c0 = (await p.$$('.ex[data-i]'))[0]; const k = await c0.$('input[data-k=kg]'); await k.fill(kg); await k.dispatchEvent('input');
        const r0 = await c0.$('input[data-k=r]'); await r0.fill('8'); await r0.dispatchEvent('input');
        await c0.$eval('.chk', e => e.click()); await p.waitForTimeout(200); await p.click('[data-a=finish]'); await p.waitForTimeout(500);
      }
      ok(await p.isVisible('.prb') && (await p.textContent('.prb')).includes('65 kg × 8'), 'aviso de novo recorde ao superar a carga anterior');
      ok((await p.textContent('main')).includes('Recordes pessoais'), 'lista de recordes no Progresso');
      ok(p.errs.length === 0, 'sem erros (inclui violações de segurança CSP) ' + p.errs.join(' | ')); }

    console.log('Avaliação corporal: estimativas');
    { const p = await page(b); await user(p);
      await p.goto(M + '#corpo'); await p.waitForTimeout(800);
      await p.selectOption('select[data-p=sexo]', 'm'); await p.waitForTimeout(100);
      await p.fill('input[data-p=nasc]', String(new Date().getFullYear() - 38)); await p.dispatchEvent('input[data-p=nasc]', 'change'); await p.waitForTimeout(100);
      await p.fill('input[data-p=altura]', '175'); await p.dispatchEvent('input[data-p=altura]', 'change'); await p.waitForTimeout(100);
      await p.type('input[data-c=peso]', '84'); await p.waitForTimeout(100);
      const h = await p.$$eval('[data-est]', e => Object.fromEntries(e.map(x => [x.dataset.est, x.textContent])));
      ok(h.gordura.includes('25,5'), '% gordura pelo IMC (Deurenberg) ≈ 25,5%');
      ok(h.musculo.includes('33,7'), 'massa muscular (Lee) ≈ 33,7 kg');
      ok(h.agua.includes('54,6'), 'água corporal (Watson) ≈ 54,6%');
      await p.type('input[data-c=cintura]', '90'); await p.type('input[data-c=pescoco]', '38'); await p.waitForTimeout(100);
      ok((await p.textContent('[data-est=gordura]')).includes('20,7'), 'com cintura e pescoço usa US Navy ≈ 20,7%'); }

    console.log('Cliente de login real (auth.js) com Neon Auth simulado');
    { const p = await page(b); let logged = false, bearer = null;
      const u = { id: 'u-1', email: 'lucas@teste.com', name: 'Lucas' };
      await p.route('**/api/auth/**', r => { const x = new URL(r.request().url());
        const j = (s, o, h) => r.fulfill({ status: s, contentType: 'application/json', headers: h, body: JSON.stringify(o) });
        if (x.pathname.endsWith('/sign-in/email')) { const d = JSON.parse(r.request().postData() || '{}'); if (d.password !== 'senha1234') return j(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' }); logged = true; return j(200, { token: 't', user: u }); }
        if (x.pathname.endsWith('/get-session')) return j(200, logged ? { session: { token: 't', userId: u.id }, user: u } : null);
        if (x.pathname.endsWith('/get-jwt-token')) return j(200, logged ? { token: 'aaa.bbb.ccc' } : null);
        if (x.pathname.endsWith('/sign-out')) { logged = false; return j(200, { success: true }); }
        return j(404, {}); });
      await p.route('**/api/sync', r => { bearer = r.request().headers().authorization || null; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(r.request().method() === 'GET' ? { isAdmin: false, state: null, stateUpdatedAt: 0, logs: [], deleted: [] } : { ok: true }) }); });
      await p.goto(R); await p.waitForTimeout(1200);
      await p.click('.hero [data-a=goauth][data-m=login]'); await p.fill('#aemail', 'lucas@teste.com'); await p.fill('#apass', 'errada99'); await p.press('#apass', 'Enter'); await p.waitForTimeout(800);
      ok((await p.textContent('#authcard')).includes('E-mail ou senha incorretos'), 'senha errada mostra a mensagem certa');
      ok((await p.inputValue('#aemail')) === 'lucas@teste.com', 'e-mail continua preenchido após erro');
      await p.fill('#apass', 'senha1234'); await p.press('#apass', 'Enter'); await p.waitForTimeout(1500);
      ok(await p.isVisible('main'), 'senha certa entra no app');
      ok(bearer === 'Bearer aaa.bbb.ccc', 'sincronização envia o token JWT correto');
      ok(p.errs.length === 0, 'sem erros de JavaScript'); }
  } catch (e) { console.error(e); fails++; }
  await b.close(); mock.close(); stat.close();
  console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo');
  process.exit(fails ? 1 : 0);
})();
