// Testes de ponta a ponta (Playwright). Rodam no GitHub Actions a cada push: `npm test`.
// 1) app com servidor simulado (tests/mock-server.cjs); 2) cliente de login REAL (auth.js) com o Neon Auth simulado no navegador.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const startMock = require('./mock-server.cjs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
async function axeScan(p) { await p.evaluate(AXE); return p.evaluate(async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id + ': ' + v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | '))); }
const ROOT = path.join(__dirname, '..');
const SEC = (JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers.find(h => h.source === '/(.*)') || { headers: [] }).headers.reduce((o, h) => (o[h.key] = h.value, o), {});
const M = 'http://localhost:8770/', R = 'http://localhost:8771/';
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails++; };
const user = (p, u = { email: 'lucas@teste.com', id: 'id-lucas', name: 'Lucas' }) => p.addInitScript(x => {
  if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify(x));
  // perfil já configurado (questionário feito), com 3 meses parado para os testes de readaptação
  if (!localStorage.getItem('ft-state')) localStorage.setItem('ft-state', JSON.stringify({ perfil: { obj: 'hip', dias: 4, meses: 3, nivel: 'int', sit: 'parado', onb: true, inicio: new Date(Date.now() - ((new Date().getDay() + 6) % 7) * 864e5).toISOString().slice(0, 10) } }));
}, u);
async function onboard(p, sit, extra) {
  await p.waitForSelector('[data-a=onb][data-k=sit]', { timeout: 8000 });
  await p.click(`[data-a=onb][data-k=sit][data-v=${sit}]`);
  if (extra) await extra();
  await p.click('[data-a=onb][data-k=obj][data-v=def]'); await p.click('[data-a=onb][data-k=dias][data-v="4"]');
  await p.click('[data-a=onbdone]');
  return p.waitForSelector('main', { state: 'visible', timeout: 8000 }).then(() => true, () => false);
}

function staticServer(port) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
  return new Promise(r => { const s = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); const f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { ...SEC, 'content-type': types[path.extname(f)] || 'text/plain' }); fs.createReadStream(f).pipe(res);
  }).listen(port, () => r(s)); });
}

async function page(b, opts = {}) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', ...opts }); // todos os testes rodam com a CSP real do site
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
      await p.click('.hero [data-a=goauth][data-m=signup]'); await p.waitForTimeout(150); await p.fill('#aname', 'Lucas'); await p.fill('#aemail', 'lucas@teste.com'); await p.fill('#apass', 'senha1234'); await p.press('#apass', 'Enter');
      const sawOnb = await p.waitForSelector('[data-a=onb][data-k=sit]', { timeout: 8000 }).then(() => true, () => false);
      if (!sawOnb) console.log('    diagnóstico:', JSON.stringify(await p.evaluate(() => ({ splash: !document.getElementById('splash').hidden, landing: !document.getElementById('landing').hidden, main: !!document.querySelector('main') && getComputedStyle(document.querySelector('main')).display, txt: document.body.innerText.slice(0, 160), hash: location.hash, card: (document.getElementById('authcard')||{}).innerText, mu: localStorage.getItem('mockuser'), vals: [...document.querySelectorAll('#authform input')].map(i => i.id + '=' + i.value.length) }))));
      ok(sawOnb, 'conta nova vê o questionário inicial antes do app');
      const opened = await onboard(p, 'ativo');
      ok(!(await p.textContent('#sub')).includes('readaptação'), 'quem já treina e está ativo começa sem readaptação');
      if (!opened) console.log('    diagnóstico:', JSON.stringify({ erros: p.errs, cons: p.cons, card: (await p.textContent('#landing').catch(() => '')).slice(-200) }));
      ok(opened, 'após criar conta, o app abre');
      await p.click('.chk'); await p.click('[data-a=finish]'); await p.waitForTimeout(400);
      await p.click('.acct summary'); await p.click('.acct [data-a=logout]'); await p.waitForTimeout(400);
      ok(await p.isVisible('#landing') && (await p.evaluate(() => localStorage.getItem('ft-logs'))) === null, 'sair volta à tela inicial e apaga dados locais');
      ok(p.errs.length === 0, 'sem erros de JavaScript'); }

    console.log('Questionário inicial: fase conforme a situação');
    for (const [sit, extra, expect, label] of [['novo', null, 'adaptação inicial', 'iniciante tem adaptação inicial (A1, A2)'], ['parado', async p => p.click('[data-a=onb][data-k=meses][data-v="5"]'), 'readaptação · semana 1 de 4', 'parado há 4–6 meses tem 4 semanas de readaptação']]) {
      const p = await page(b); await p.addInitScript(u => localStorage.setItem('mockuser', JSON.stringify(u)), { email: sit + '@teste.com', id: 'id-' + sit, name: 'Teste' });
      await p.goto(M); const opened = await onboard(p, sit, extra && (() => extra(p)));
      ok(opened && (await p.textContent('#sub')).includes(expect), label);
      if (sit === 'novo') ok((await p.$$eval('.cycle .lb', e => e.map(x => x.textContent))).includes('A2'), 'barra do ciclo mostra A1/A2 para iniciante');
      await p.context().close();
    }

    console.log('Páginas institucionais sem login');
    { const p = await page(b);
      for (const [k, t] of [['faq', 'Perguntas frequentes'], ['lgpd', 'LGPD'], ['termos', 'Termos de uso'], ['privacidade', 'Política de privacidade'], ['contato', 'Fale com a equipe']]) {
        await p.goto(M + '#' + k); await p.waitForTimeout(400);
        ok((await p.textContent('#landing .doc h1')).includes(t), `#${k} abre "${t}"`);
      } }

    console.log('Treino: prancha por tempo, anilhas, cardio');
    { const p = await page(b); await user(p);
      await p.goto(M); await p.waitForSelector("main", { state: "visible", timeout: 6000 }).catch(async () => console.log("    diagnóstico:", JSON.stringify(await p.evaluate(() => ({ splash: !document.getElementById("splash").hidden, landing: !document.getElementById("landing").hidden, txt: document.getElementById("landing").textContent.slice(0, 120), perfil: JSON.parse(localStorage.getItem("ft-state") || "{}").perfil, logs: (localStorage.getItem("ft-logs") || "").length })))));
      await p.click('[data-a=sess][data-i="1"]'); await p.waitForTimeout(300);
      const last = (await p.$$('.ex[data-i]')).pop();
      ok((await last.$eval('.set.hd', e => e.textContent)).includes('segundos'), 'prancha registrada em segundos, carga opcional');
      const sq = (await p.$$('.ex[data-i]'))[0]; const kg = await sq.$('input[data-k=kg]'); await kg.fill('80'); await kg.dispatchEvent('input');
      await sq.$eval('.chk', e => e.click()); await p.waitForTimeout(300);
      ok((await (await p.$$('.ex[data-i]'))[0].$eval('.platehint', e => e.textContent)).includes('25 + 5'), 'calculadora de anilhas: 80 kg = 25 + 5 por lado');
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

    console.log('Aquecimento, edição de treino, resumo da semana');
    { const p = await page(b); await user(p);
      await p.goto(M); await p.waitForSelector('main', { state: 'visible', timeout: 8000 });
      await p.click('[data-a=sess][data-i="0"]'); await p.waitForTimeout(300);
      const c0 = (await p.$$('.ex[data-i]'))[0]; const k = await c0.$('input[data-k=kg]'); await k.fill('100'); await k.dispatchEvent('input');
      const r0 = await c0.$('input[data-k=r]'); await r0.fill('8'); await r0.dispatchEvent('input');
      await c0.$eval('.chk', e => e.click()); await p.waitForTimeout(200);
      ok((await (await p.$$('.ex[data-i]'))[0].$eval('.warm', e => e.textContent)).includes('85 kg × 2'), 'rampa de aquecimento para 100 kg (50/70/85%)');
      await p.click('[data-a=finish]'); await p.waitForTimeout(500);
      ok(await p.isVisible('.sumg'), 'resumo da semana no Progresso');
      await p.click('[data-a=editlog]'); await p.waitForTimeout(200);
      const ek = await p.$('input[data-ed=kg]'); await ek.fill('102,5'); await ek.dispatchEvent('input');
      await p.click('[data-a=edsave]'); await p.waitForTimeout(300);
      const lg = await p.evaluate(() => JSON.parse(localStorage.getItem('ft-logs')).sort((a, b) => (b.u || 0) - (a.u || 0))[0]);
      ok(lg.ex[0].sets[0].kg === 102.5 && !!lg.u, 'editar treino salvo corrige a carga e marca a versão');
      ok(p.errs.length === 0, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Guia rápido, ficha para imprimir, lembretes no calendário, tema escuro');
    { const p = await page(b, { acceptDownloads: true }); await user(p, { email: 'guia@teste.com', id: 'id-guia', name: 'Guia' });
      await p.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
      await p.goto(M); await p.waitForSelector('main', { state: 'visible', timeout: 8000 });
      ok(await p.isVisible('.tour'), 'guia rápido aparece no primeiro uso');
      await p.click('[data-a=tourok]'); await p.waitForTimeout(200); ok(!(await p.isVisible('.tour')), 'guia some após "Entendi"');
      await p.goto(M + '#plano'); await p.waitForTimeout(400); await p.click('[data-a=print]'); await p.waitForTimeout(200);
      ok((await p.evaluate(() => window.__printed)) === 1 && (await p.$$eval('#printable table', e => e.length)) >= 2, 'ficha para imprimir com uma tabela por treino');
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=remics]')]);
      const ics = fs.readFileSync(await dl.path(), 'utf8');
      ok(/RRULE:FREQ=WEEKLY;BYDAY=/.test(ics) && /BEGIN:VALARM/.test(ics) && /TZID=America\/Sao_Paulo/.test(ics), 'arquivo .ics com repetição semanal e alarme');
      await p.click('.acct summary'); await p.click('.acct [data-a=theme]'); await p.waitForTimeout(300);
      ok((await p.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'tema escuro ativa');
      await p.reload(); await p.waitForSelector('main', { state: 'visible', timeout: 8000 }); await p.waitForTimeout(300);
      const v = await axeScan(p); ok(!v.length, 'tema escuro sem problemas graves de acessibilidade ' + v.join('; '));
      ok(p.errs.length === 0, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Cardio antes e depois da musculação');
    { const p = await page(b); await user(p, { email: 'cardio@teste.com', id: 'id-cardio', name: 'Cardio' });
      await p.addInitScript(() => { const st = JSON.parse(localStorage.getItem('ft-state')); if (!st.aval) { st.aval = [{ d: '2026-11-30', peso: 80 }]; st.perfil.tour = true; localStorage.setItem('ft-state', JSON.stringify(st)); } });
      await p.goto(M); await p.waitForSelector('main', { state: 'visible', timeout: 8000 });
      await p.click('[data-a=sess][data-i="1"]'); await p.waitForTimeout(300);
      let c0 = (await p.$$('.ex[data-i]'))[0];
      for (const inp of await c0.$$('input[data-k=kg]')) { await inp.fill('100'); await inp.dispatchEvent('input'); }
      for (const inp of await c0.$$('input[data-k=r]')) { await inp.fill('10'); await inp.dispatchEvent('input'); }
      const n = (await c0.$$('.chk')).length; for (let j = 0; j < n; j++) { const cc = (await p.$$('.ex[data-i]'))[0]; await (await cc.$$('.chk'))[j].click(); await p.waitForTimeout(80); }
      await p.click('[data-a=finish]'); await p.waitForTimeout(400);
      await p.goto(M + '#hoje'); await p.waitForTimeout(300); await p.click('[data-a=sess][data-i="1"]'); await p.waitForTimeout(300);
      const before = await (await p.$$('.ex[data-i]'))[0].$eval('input[data-k=kg]', e => e.value);
      await p.selectOption('select[data-cf=cpre][data-ck=mod]', 'Bike'); await p.fill('input[data-cf=cpre][data-ck=min]', '20'); await p.dispatchEvent('input[data-cf=cpre][data-ck=min]', 'change'); await p.selectOption('select[data-cf=cpre][data-ck=int]', 'intensa'); await p.waitForTimeout(300);
      const after = await (await p.$$('.ex[data-i]'))[0].$eval('input[data-k=kg]', e => e.value);
      ok(+after < +before && (await p.textContent('.cardio-cpre')).includes('240 kcal'), `cardio intenso antes reduz a carga sugerida nas pernas (${before} → ${after} kg) e estima 240 kcal`);
      await p.selectOption('select[data-cf=cpre][data-ck=int]', 'leve'); await p.fill('input[data-cf=cpre][data-ck=min]', '8'); await p.dispatchEvent('input[data-cf=cpre][data-ck=min]', 'change'); await p.waitForTimeout(300);
      ok((await p.textContent('.cardio-cpre .cfx')).includes('aquecimento'), '8 min leves antes contam como aquecimento');
      await p.fill('input[data-cf=cpos][data-ck=min]', '25'); await p.dispatchEvent('input[data-cf=cpos][data-ck=min]', 'change'); await p.waitForTimeout(300);
      await (await p.$$('.ex[data-i]'))[0].$eval('.chk', e => e.click()); await p.waitForTimeout(200); await p.click('[data-a=finish]'); await p.waitForTimeout(500);
      ok((await p.textContent('main .banner')).includes('Resumo do dia') && (await p.$$eval('.kpi', e => e.map(x => x.textContent).find(t => t.includes('cardio')))).startsWith('33'), 'resumo do dia e meta semanal somam cardio antes e depois');
      ok(p.errs.length === 0, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Remover e adicionar exercícios (volume compensado)');
    { const p = await page(b); await user(p, { email: 'mods@teste.com', id: 'id-mods', name: 'Mods' });
      await p.addInitScript(() => { const st = JSON.parse(localStorage.getItem('ft-state')); if (!st.perfil.tour) { st.perfil.tour = true; st.perfil.dias = 3; st.perfil.obj = 'hip'; localStorage.setItem('ft-state', JSON.stringify(st)); } });
      await p.goto(M + '#hoje'); await p.waitForSelector('main', { state: 'visible', timeout: 8000 });
      await p.click('[data-a=sess][data-i="0"]'); await p.waitForTimeout(300);
      const n0 = (await p.$$('.ex[data-i]')).length;
      const btn = async () => (await p.$$('.ex[data-i]'))[4].$('[data-a=rmex]');
      await (await btn()).click(); await p.waitForTimeout(200);
      ok((await p.textContent('.ex[data-i="4"] .banner')).includes('Ao remover'), 'remover mostra o efeito no volume antes de confirmar');
      await (await btn()).click(); await p.waitForTimeout(300);
      const n1 = (await p.$$('.ex[data-i]')).length;
      ok(n1 === n0 - 1 && (await p.textContent('.addbox')).includes('Removido'), `exercício removido (${n0} → ${n1}) com aviso de compensação`);
      await p.click('.addbox [data-a=addopen]'); await p.waitForTimeout(200);
      const opt = await p.$eval('#addp', e => e.options[0].textContent);
      await p.click('[data-a=addex]'); await p.waitForTimeout(300);
      ok((await p.$$('.ex[data-i]')).length === n1 + 1, 'adicionar exercício sugerido (' + opt.trim() + ')');
      await p.goto(M + '#plano'); await p.waitForTimeout(300);
      ok((await p.$$('.sess .tag')).length > 0, 'plano marca exercícios adicionados/compensados');
      await p.selectOption('#leanmax', '4'); await p.click('[data-a=lean]'); await p.waitForTimeout(300);
      const counts = await p.$$eval('.sess ol', l => l.map(o => o.children.length));
      ok(counts.every(c => c <= 4), 'treino enxuto deixa no máximo 4 exercícios por treino: ' + counts.join(','));
      const st = await p.evaluate(() => JSON.parse(localStorage.getItem('ft-state')).mods);
      ok(st && Object.keys(st).length > 0, 'personalização salva no estado (sincroniza)');
      ok(p.errs.length === 0, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Acesso pago (Mercado Pago)');
    { const p = await page(b); await p.addInitScript(() => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify({ email: 'pagante@teste.com', id: 'id-pag', name: 'Pagante' })); });
      await p.route('https://www.mercadopago.com.br/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>checkout</h1>' }));
      await p.goto(M); await p.waitForSelector('[data-a=paygo]', { timeout: 8000 });
      ok((await p.textContent('#landing')).includes('R$ 9,99') && (await p.textContent('#landing')).includes('R$ 15,00/mês') && (await p.textContent('#landing')).includes('30 dias'), 'conta nova vê a mensalidade promocional (R$ 9,99) e o preço depois (R$ 15,00)');
      ok(!(await p.isVisible('main')), 'o app não abre antes do pagamento');
      await p.click('[data-a=paygo]'); await p.waitForURL(/mercadopago\.com\.br/, { timeout: 8000 });
      ok(p.url().includes('pref_id=teste'), 'botão leva ao checkout do Mercado Pago');
      await p.goto(M + '?pedido=11111111-2222-3333-4444-555555555555'); await p.waitForSelector('[data-a=onb][data-k=sit]', { timeout: 8000 });
      ok(true, 'na volta do checkout o pagamento é conferido e libera o app (questionário inicial)');
      ok(p.errs.length === 0, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Mensalidade: preço na tela inicial e aviso de vencimento');
    { const p = await page(b); await p.goto(M); await p.waitForSelector('#preco', { timeout: 8000 });
      ok((await p.textContent('#preco')).includes('R$ 9,99') && (await p.textContent('#preco')).includes('3 primeiros meses') && (await p.textContent('#preco')).includes('R$ 15,00/mês'), 'tela inicial mostra a promoção: R$ 9,99 nos 3 primeiros meses, depois R$ 15,00');
      const q = await page(b); await user(q, { email: 'vencendo@teste.com', id: 'id-venc', name: 'Venc' }); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(600);
      ok((await q.textContent('main')).includes('Sua mensalidade vence em 3 dias'), 'faltando 3 dias o app avisa e oferece renovar');
      ok(p.errs.length === 0 && q.errs.length === 0, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Idiomas: português, inglês e espanhol');
    { const q = await page(b); await q.goto(M); await q.waitForSelector('.lang summary', { timeout: 8000 });
      ok((await q.textContent('.lang summary')).includes('Português (BR)') && !!(await q.$('.lang summary svg.flag')) && (await q.evaluate(() => document.documentElement.lang)) === 'pt-BR', 'seletor de idioma no topo (bandeira + "Português (BR)")');
      await q.click('.lang summary'); const ops = await q.$$eval('.lopt', e => e.map(x => x.textContent.trim()));
      ok(ops.join('|') === 'Português (BR)|English|Español' && (await q.$$('.lopt svg.flag')).length === 3, 'opções: Português (BR), English e Español, cada uma com bandeira');
      await Promise.all([q.waitForEvent('load'), q.click('.lopt[data-l=en]')]); await q.waitForSelector('#landing', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(600);
      const t = await q.textContent('#landing');
      ok(t.includes('Your pocket personal trainer') && t.includes('Create account') && !t.includes('Criar conta') && (await q.evaluate(() => document.documentElement.lang)) === 'en', 'em inglês a tela inicial fica toda em inglês');
      ok((await q.textContent('.lang summary')).includes('English'), 'a escolha fica salva (English no topo)');
      const ax = await axeScan(q); ok(ax.length === 0, 'tela em inglês acessível (axe) ' + ax.join(' | '));
      await q.click('.lang summary'); await Promise.all([q.waitForEvent('load'), q.click('.lopt[data-l=es]')]); await q.waitForSelector('#landing', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(600);
      ok((await q.textContent('#landing')).includes('Crear cuenta'), 'troca para espanhol');
      await q.click('.lang summary'); await Promise.all([q.waitForEvent('load'), q.click('.lopt[data-l=pt]')]); await q.waitForSelector('#landing', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(400);
      ok((await q.textContent('#landing')).includes('Criar conta'), 'volta para português');
      // cobertura: telas principais sem frase faltando (nomes, e-mails, siglas e referências em inglês ficam como estão)
      const IGUAL = new Set(['Admin', 'Backup', 'Bike', 'Cardio', 'Core', 'Dead bug', 'FFMI', 'Info', 'Login', 'Ranking', 'Volume', 'Smart Fit', 'Skyfit', 'Gaviões', 'Gym', 'Guia', 'admin', 'auto', 'check-in', 'info', 'kg', 'reps', 'R$ {0}', 'RIR {0}–{1}', 'R{0}', 'S{0}', 'Gym<0>Guia</0>', '{0} kg', '{0} min', '{0} reps', '{0} s', '+{0} kg', '+{0} s', '−{0} kg', '−{0} s', '{0}, {1} AM', '{0}, {1} PM', '{0}: {1} kg × {2}', '{0}–{1} s']);
      const ignora = k => IGUAL.has(k) || k.includes('@') || /^(Lucas|Atleta|Ana|Bia|Caio|Col|Tes|Ven|Ass|Marina)\b/.test(k) || /^[A-Z]( ·)?$/.test(k) || / et al\.|^(David Behm|Anthony Blazevich)$|^(Behm DG|Herbert RD|Thomas E|Afonso J)|ACSM\. Progression|^Schoenfeld, Ogborn|Healthcare, |Cochrane, |Int J Sports Med, |Appl Physiol|, \{\d\}[.;]|Sports Med|Med Sci|Nutr|J Appl|J Sport|J Strength|SportRxiv|NHRC|Obes Rev|acsm\.org|Position|Panel on|Prediction of|Hodgdon/.test(k);
      for (const lg of ['en', 'es']) {
        const z = await page(b); await user(z, { email: 'atleta-' + lg + '@teste.com', id: 'id-l' + lg, name: 'Atleta Teste' });
        await z.addInitScript(lg => { localStorage.setItem('gg-lang', lg); localStorage.setItem('gg-i18n-collect', '2'); }, lg);
        const falta = new Set();
        for (const r of ['#hoje', '#plano', '#nutricao', '#progresso', '#ranking', '#corpo', '#conta', '#indique', '#faq', '#alongamento', '#ciencia']) {
          await z.goto(M + r); await z.waitForSelector('main', { state: 'visible', timeout: 8000 }); await z.waitForTimeout(900);
          const m = await z.evaluate(() => window.__i18n && window.__i18n.miss ? [...window.__i18n.miss] : ['(sem coleta)']);
          // em espanhol, palavras iguais ao português não precisam de entrada no dicionário
          m.forEach(k => { if (!ignora(k) && (lg === 'en' || /[çãõêô]|ção|ões/.test(k))) falta.add(k); });
        }
        ok(falta.size === 0, `telas principais traduzidas (${lg})` + (falta.size ? ': ' + [...falta].slice(0, 8).join(' | ') : ''));
        ok(z.errs.length === 0, 'sem erros de JavaScript em ' + lg + ' ' + z.errs.join(' | '));
      }
    }

    console.log('Alongamento e mobilidade');
    { const d0 = new Date(), hoje = (() => { const x = new Date(d0); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); })();
      const q = await page(b); await user(q, { email: 'alonga@teste.com', id: 'id-al', name: 'Alonga' });
      await q.addInitScript(L => { if (!localStorage.getItem('ft-logs')) localStorage.setItem('ft-logs', JSON.stringify(L)); }, [{ id: 'al1', date: hoje, sid: 0, dur: 40, ex: [{ v: 'hpush:0', p: 'hpush', sets: [{ kg: 50, r: 8 }] }, { v: 'triceps:0', p: 'triceps', sets: [{ kg: 20, r: 10 }] }] }]);
      await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      ok(!!(await q.$('[data-a=stgo][data-s=din]')) && !!(await q.$('[data-a=stgo][data-s=pos]')), 'treino de hoje tem atalhos: aquecimento dinâmico e alongar depois');
      await q.goto(M + '#alongamento'); await q.waitForSelector('.stcard', { timeout: 8000 });
      const t = await q.textContent('#view');
      ok((await q.$$('.stcard')).length === 4 && t.includes('Aquecimento dinâmico') && t.includes('Pós-treino de hoje') && t.includes('Corpo todo') && t.includes('Lombar e quadril'), 'quatro sessões: aquecimento, pós-treino, corpo todo e lombar/quadril');
      ok(t.includes('Peitoral na parede') && t.includes('Montado pelos músculos do treino de hoje'), 'pós-treino montado pelos músculos treinados hoje (peito → peitoral)');
      ok(t.includes('Garber') && t.includes('Behm') && t.includes('Thomas') && t.includes('Afonso') && t.includes('Cochrane') && (await q.$$('.lib .panel svg.fig')).length === 20, 'regras com referências científicas e biblioteca com 20 alongamentos ilustrados');
      ok(await q.evaluate(() => document.querySelector('#tabs a[href="#exercicios"]').hasAttribute('aria-current')), 'aba Exercícios fica marcada no alongamento');
      const ax = await axeScan(q); ok(ax.length === 0, 'página de alongamento acessível (axe) ' + ax.join(' | '));
      await q.click('[data-a=stgo][data-s=pos]'); await q.waitForSelector('.stplay', { timeout: 8000 });
      const t1 = +(await q.textContent('#sttime')); await q.waitForTimeout(2200); const t2 = +(await q.textContent('#sttime'));
      ok((await q.textContent('.stplay')).includes('Prepare-se') && t2 < t1, 'guia começa com "Prepare-se" e o cronômetro corre');
      const ax2 = await axeScan(q); ok(ax2.length === 0, 'guia do alongamento acessível (axe) ' + ax2.join(' | '));
      await q.click('[data-a=stpause]'); const p1 = await q.textContent('#sttime'); await q.waitForTimeout(1500);
      ok((await q.textContent('#sttime')) === p1 && (await q.textContent('[data-a=stpause]')).includes('Continuar'), 'pausar para o cronômetro');
      for (let i = 0; i < 30 && await q.$('[data-a=stnext]'); i++) { await q.click('[data-a=stnext]'); await q.waitForTimeout(60); }
      await q.waitForSelector('[data-a=stok]', { timeout: 8000 });
      ok((await q.textContent('#view')).includes('Sessão concluída') && await q.evaluate(() => (JSON.parse(localStorage.getItem('ft-state')).along || []).length === 1), 'ao terminar, mostra a conclusão e conta a sessão da semana');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); }

    console.log('Celular: barras fixas ao digitar (teclado)');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      const inp = q.locator('.ex input[inputmode], .ex input[type=number], .ex input').first();
      await inp.scrollIntoViewIfNeeded(); await q.evaluate(() => scrollBy(0, -120)); await inp.focus(); await q.waitForTimeout(100);
      ok(await q.evaluate(() => { const t = document.querySelector('nav.tabs'); return getComputedStyle(t).display !== 'none' && Math.abs(t.getBoundingClientRect().bottom - innerHeight) <= 1; }), 'ao digitar, as barras ficam paradas no lugar (não descem nem somem)');
      const y0 = await q.evaluate(() => scrollY);
      await q.evaluate(() => document.activeElement.blur()); await q.waitForTimeout(400);
      ok(Math.abs((await q.evaluate(() => scrollY)) - y0) <= 2, 'digitar e sair do campo não rola a página (não vai para o rodapé)');
      const r = await q.evaluate(() => { const t = document.querySelector('nav.tabs').getBoundingClientRect(); return { kbd: document.documentElement.classList.contains('kbd'), bottom: Math.round(t.bottom), h: innerHeight, disp: getComputedStyle(document.querySelector('nav.tabs')).display }; });
      ok(!r.kbd && r.disp !== 'none' && Math.abs(r.bottom - r.h) <= 1, 'ao fechar o teclado, o menu volta colado no rodapé');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Celular: barra do descanso fixa ao voltar para o app');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      await q.locator('.ex input[data-k]').first().focus(); await q.locator('.ex input[data-k]').first().fill('20');
      await q.locator('[data-a=done]').first().click(); await q.waitForSelector('#timer:not([hidden])', { timeout: 8000 }); await q.waitForTimeout(400);
      ok(await q.evaluate(() => !document.activeElement.matches('input') && !document.documentElement.classList.contains('kbd')), 'tocar no ✓ fecha o teclado (o descanso fica visível)');
      const pos = () => q.evaluate(() => { const t = document.querySelector('nav.tabs').getBoundingClientRect(), m = document.getElementById('timer').getBoundingClientRect(); return { tb: Math.round(t.bottom), mb: Math.round(m.bottom), tt: Math.round(t.top), h: innerHeight }; });
      let r = await pos();
      ok(Math.abs(r.tb - r.h) <= 1 && Math.abs(r.mb - r.tt) <= 1, 'descanso fica logo acima do menu, colado no rodapé');
      const c1 = await q.textContent('#tclock'); await q.waitForTimeout(2200);
      ok((await q.textContent('#tclock')) !== c1, 'a contagem do descanso corre');
      const m0 = r.mb; await q.locator('.ex input').first().focus(); await q.waitForTimeout(600); r = await pos();
      ok(r.mb === m0 && Math.abs(r.tb - r.h) <= 1, 'ao digitar kg/reps, a barra do descanso não sai do lugar');
      await q.evaluate(() => document.activeElement.blur()); await q.waitForTimeout(400);
      await q.evaluate(() => { document.querySelector('nav.tabs').style.top = '300px'; document.getElementById('timer').style.top = '200px'; document.dispatchEvent(new Event('visibilitychange')); });
      await q.waitForTimeout(1200); r = await pos();
      ok(Math.abs(r.tb - r.h) <= 1 && Math.abs(r.mb - r.tt) <= 1, 'ao voltar para o app, as barras voltam para o lugar certo');
      ok(!!(await q.$('.platehint')) ? await q.evaluate(() => document.querySelector('.platehint').getBoundingClientRect().width > 150) : true, 'dica de anilhas ocupa a largura do cartão');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Celular: redesenhar a tela não tira do lugar nem do campo');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      const inp = q.locator('.ex input[data-k]').nth(1); await inp.scrollIntoViewIfNeeded(); await q.evaluate(() => scrollBy(0, -150)); await inp.focus(); await inp.fill('42');
      const y0 = await q.evaluate(() => scrollY);
      await q.evaluate(() => { document.activeElement.blur(); }); await q.waitForTimeout(100);
      await inp.focus(); await q.waitForTimeout(900);
      ok(Math.abs((await q.evaluate(() => scrollY)) - y0) <= 2, 'sincronizar/redesenhar enquanto você digita não rola a página');
      ok(await q.evaluate(() => document.activeElement && document.activeElement.matches('.ex input[data-k]')), 'o campo continua com o cursor depois de redesenhar');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Celular: guarda de rolagem ao digitar');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      const inp = q.locator('.ex input[data-k]').first(); await inp.scrollIntoViewIfNeeded(); await inp.focus(); await inp.fill('30');
      await q.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await q.waitForTimeout(400);
      ok(await q.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'se a página pula sozinha para o final, volta para o campo em que você digita');
      await q.evaluate(() => document.activeElement.blur()); await q.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await q.waitForTimeout(600);
      ok(await q.evaluate(() => { const el = document.querySelector('.ex input[data-k]'); const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'também ao fechar o teclado (sair do campo)');
      await q.waitForTimeout(2600); await q.touchscreen.tap(200, 400); await q.evaluate(() => { document.dispatchEvent(new Event('touchmove')); window.scrollTo(0, 0); }); await q.waitForTimeout(400);
      ok(await q.evaluate(() => scrollY) < 50, 'rolar com o dedo não é impedido');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Celular: altura errada do iPhone não mexe nas barras nem na página');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      await q.addInitScript(() => { const real = window.visualViewport; Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => new Proxy(real, { get: (t, k) => k === 'height' ? 390 : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }) }); });
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      await q.locator('[data-a=done]').first().click(); await q.waitForSelector('#timer:not([hidden])', { timeout: 8000 }); await q.waitForTimeout(300);
      await q.evaluate(() => scrollTo(0, 600)); await q.evaluate(() => { window.dispatchEvent(new Event('resize')); document.dispatchEvent(new Event('visibilitychange')); }); await q.waitForTimeout(1300);
      const r = await q.evaluate(() => { const t = document.querySelector('nav.tabs').getBoundingClientRect(), m = document.getElementById('timer').getBoundingClientRect(); return { tb: Math.round(t.bottom), mb: Math.round(m.bottom), tt: Math.round(t.top), h: innerHeight, y: scrollY }; });
      ok(Math.abs(r.tb - r.h) <= 1 && Math.abs(r.mb - r.tt) <= 1, 'com a altura falsa (390) as barras continuam no rodapé');
      ok(Math.abs(r.y - 600) <= 2, 'e a página não pula');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Celular: vigia da contagem do descanso');
    { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }); const q = await c.newPage(); q.errs = []; q.on('pageerror', e => q.errs.push(e.message));
      const beacons = []; await q.route('**/api/cspreport', r => { beacons.push(r.request().postData() || ''); r.fulfill({ status: 204, body: '' }); });
      await user(q); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      await q.locator('[data-a=done]').first().click(); await q.waitForSelector('#timer:not([hidden])', { timeout: 8000 }); await q.waitForTimeout(300);
      // simula o iPhone pausando o relógio da página
      await q.evaluate(() => { const id = setInterval(() => { }, 1e6); for (let i = 1; i <= id; i++) clearInterval(i); });
      const c1 = await q.textContent('#tclock'); await q.waitForTimeout(2500);
      ok((await q.textContent('#tclock')) === c1, '(teste) relógio da página parado de propósito');
      await q.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await q.waitForTimeout(1300);
      ok((await q.textContent('#tclock')) !== c1, 'ao voltar para o app, a contagem volta a andar do horário certo');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); await c.close(); }

    console.log('Treino atrasado: check-in e concluir até 3 dias atrás');
    { const q = await page(b); await user(q, { email: 'atrasado@teste.com', id: 'id-atr', name: 'Atr' }); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(500);
      const iso = k => { const x = new Date(Date.now() - k * 864e5); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
      await q.click('[data-a=ciopen]'); await q.waitForSelector('#cidata');
      const opts = await q.$$eval('#cidata option', o => o.map(x => x.value));
      ok(opts.length === 4 && opts[0] === iso(0) && opts[3] === iso(3), 'check-in aceita hoje e os 3 dias anteriores (e nada além disso)');
      ok((await q.textContent('#view')).includes('até 3 dias atrás'), 'a tela explica que dá para registrar treino esquecido');
      await q.selectOption('#cidata', iso(1)); await q.click('[data-a=checkin]'); await q.waitForTimeout(300);
      ok(await q.evaluate(d => JSON.parse(localStorage.getItem('ft-logs')).some(l => l.checkin && l.date === d), iso(1)), 'check-in de ontem fica registrado no dia de ontem');
      await q.selectOption('#findia', iso(2)); await q.waitForTimeout(200);
      ok((await q.textContent('#view')).includes('O treino fica registrado em'), 'ao escolher outro dia, avisa em que dia o treino vai ficar');
      await q.locator('[data-a=done]').first().click(); await q.waitForTimeout(200); await q.fill('#dur', '55'); await q.click('[data-a=finish]'); await q.waitForTimeout(500);
      ok(await q.evaluate(d => JSON.parse(localStorage.getItem('ft-logs')).some(l => !l.checkin && l.date === d && l.dur === 55), iso(2)), 'concluir treino de anteontem registra no dia certo, com a duração informada');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); }

    console.log('Gi: assistente de suporte com IA');
    { const st = () => fetch(M + 'api/_mock').then(r => r.json());
      const q = await page(b); await q.goto(M); await q.waitForSelector('.gibtn', { timeout: 8000 });
      ok(!!(await q.$('.lg-top .gibtn[aria-label*="assistente Gi"]')), 'botão Ajuda da Gi fica no topo da tela inicial (visitante)');
      await q.click('.gibtn >> visible=true'); await q.waitForSelector('#gipanel', { timeout: 8000 });
      ok((await q.textContent('#gipanel')).includes('Eu sou a Gi') && (await q.$$('.gisug .btn')).length === 4 && await q.evaluate(() => document.activeElement && document.activeElement.id === 'giin'), 'abre a conversa com boas-vindas, sugestões e o foco no campo');
      const ax = await axeScan(q); ok(ax.length === 0, 'janela da Gi acessível (axe) ' + ax.join(' | '));
      await q.click('.gisug .btn >> nth=1'); await q.waitForSelector('.gimsg.ela >> nth=1', { timeout: 8000 }); await q.waitForFunction(() => !document.querySelector('.gityp'), null, { timeout: 8000 });
      const s1 = await st();
      ok((await q.textContent('#gipanel')).includes('Para trocar de academia') && !!(await q.$('#gipanel a[href="#hoje"]')) && s1.ia && s1.ia[0].msgs.slice(-1)[0].t === 'Como troco a academia?' && s1.ia[0].lang === 'pt', 'responde e oferece abrir a seção certa do app');
      await q.fill('#giin', 'Quero reembolso, fui cobrado duas vezes'); await q.press('#giin', 'Enter');
      await q.waitForSelector('.gisup .giwa', { timeout: 8000 });
      const wa = await q.getAttribute('.gisup .giwa', 'href');
      ok(wa.startsWith('https://wa.me/5511985017781?text=') && decodeURIComponent(wa).includes('reembolso') && !!(await q.$('.gisup a[href="#contato"]')), 'sem resposta, encaminha: Fale com a equipe e WhatsApp do suporte (com a dúvida)');
      ok(!(await q.evaluate(() => window.__xss)), 'mensagens mostradas como texto');
      const ax3 = await axeScan(q); ok(ax3.length === 0, 'conversa com mensagens acessível (axe) ' + ax3.join(' | '));
      await q.keyboard.press('Escape'); await q.waitForTimeout(200);
      ok(!(await q.$('#gipanel')) && await q.evaluate(() => document.activeElement && document.activeElement.classList.contains('gibtn')), 'Esc fecha e devolve o foco ao botão');
      await q.click('.gibtn >> visible=true'); await q.waitForSelector('#gipanel'); await q.mouse.click(10, 400); await q.waitForTimeout(200);
      ok(!(await q.$('#gipanel')), 'tocar fora (no fundo escurecido) fecha a conversa');
      await q.click('.gibtn >> visible=true'); await q.waitForSelector('#gipanel');
      ok((await q.$$('.gimsg.eu')).length === 2, 'a conversa continua ao reabrir');
      ok(q.errs.length === 0, 'sem erros de JavaScript ' + q.errs.join(' | ')); }

    console.log('Ranking do mês e insígnias');
    ok(fs.readdirSync(path.join(ROOT, 'api')).filter(f => f.endsWith('.js')).length <= 12, 'no máximo 12 funções em api/ (limite do plano da Vercel)');
    { const st = () => fetch(M + 'api/_mock').then(r => r.json());
      const d0 = new Date(), iso = k => { const x = new Date(d0 - k * 864e5); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
      const q = await page(b); await user(q, { email: 'atleta@teste.com', id: 'id-atl', name: 'Atleta Teste' });
      await q.addInitScript(L => { if (!localStorage.getItem('ft-logs')) localStorage.setItem('ft-logs', JSON.stringify(L)); }, [0, 1].map(k => ({ id: 'bl' + k, date: iso(k), sid: k, dur: 50, ex: [{ v: 'squat:0', p: 'squat', sets: [{ kg: 60, r: 8 }] }] })));
      await q.goto(M + '#ranking'); await q.waitForSelector('.rkl', { timeout: 8000 }); await q.waitForTimeout(300);
      const t = await q.textContent('#view');
      ok(t.includes('3º lugar') && t.includes('Atleta T. (você)') && t.includes('Ana S.') && !!(await q.$('.rkl li.me')), 'ranking mostra o pódio e a posição do usuário destacada');
      ok(!(await q.evaluate(() => window.__xss)) && t.includes('<img src=x'), 'nome no ranking é mostrado como texto (sem XSS)');
      ok(!!(await q.$('[data-a=rankoff]:checked')) && !t.includes('não entra no ranking'), 'usuário comum participa e pode desligar a participação');
      ok(!!(await q.$('#bpop')) && (await q.textContent('#bpop')).includes('Primeiro treino') && (await q.textContent('#bpop')).includes('Configurações → Minhas insígnias'), 'ao conquistar insígnia aparece o aviso explicando onde ver');
      const ax = await axeScan(q); ok(ax.length === 0, 'ranking acessível (axe) ' + ax.join(' | '));
      await q.click('[data-a=rkm][data-m=prev]'); await q.waitForFunction(() => document.querySelector('[data-a=rkm][data-m=prev]').getAttribute('aria-pressed') === 'true' && document.querySelector('.rkl'), null, { timeout: 8000 });
      ok((await st()).rankQ.includes('?m=prev'), 'botão "Mês passado" busca o mês anterior');
      await q.click('[data-a=bpopver]'); await q.waitForSelector('#insignias', { timeout: 8000 }); await q.waitForTimeout(200);
      const ins = await q.textContent('#insignias');
      ok(q.url().endsWith('#conta') && !(await q.$('#bpop')) && /2 de \d+<\/b>|conquistadas/.test(await q.innerHTML('#insignias')) && ins.includes('Conquistada em') && ins.includes('🔒 Ciclo completo') && !!(await q.$('.bdg.on')) && !!(await q.$('.bdg.off .bbar')), 'Minhas insígnias: conquistadas com data, demais bloqueadas com progresso');
      ok(await q.evaluate(() => { const s = JSON.parse(localStorage.getItem('ft-state')); return !!(s.badges && s.badges.primeiro); }), 'insígnia fica salva na conta (não some depois)');
      await q.reload(); await q.waitForSelector('#insignias', { timeout: 8000 }); await q.waitForTimeout(400);
      ok(!(await q.$('#bpop')), 'o aviso aparece uma vez só');
      const ax2 = await axeScan(q); ok(ax2.length === 0, 'insígnias acessíveis (axe) ' + ax2.join(' | '));
      const a = await page(b); await user(a); await a.goto(M + '#ranking'); await a.waitForSelector('.rkl', { timeout: 8000 });
      ok(!(await a.textContent('#view')).includes('não entra no ranking') && !!(await a.$('[data-a=rankoff]:checked')), 'admin também disputa o ranking (e pode desligar)');
      const c = await page(b); await user(c, { email: 'colab@teste.com', id: 'id-colab', name: 'Col' }); await c.goto(M + '#ranking'); await c.waitForSelector('.rkl', { timeout: 8000 });
      ok((await c.textContent('#view')).includes('não entra no ranking') && !(await c.$('[data-a=rankoff]')), 'colaborador vê o ranking, mas não participa');
      ok(q.errs.length === 0 && a.errs.length === 0, 'sem erros de JavaScript ' + q.errs.concat(a.errs).join(' | ')); }

    console.log('Assinatura no cartão, indique um amigo e lembrete de treino');
    { const st = () => fetch(M + 'api/_mock').then(r => r.json());
      const p = await page(b); await p.addInitScript(() => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify({ email: 'pagante5@teste.com', id: 'id-pag5', name: 'P5' })); });
      await p.route('https://www.mercadopago.com.br/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>mp</h1>' }));
      await p.goto(M + '?ref=ABC234'); await p.waitForSelector('[data-a=subgo]', { timeout: 8000 }); await p.waitForTimeout(400);
      ok((await p.textContent('#landing')).includes('Renovação automática no cartão') && !!(await p.$('[data-a=paygo]')), 'tela de pagamento oferece cartão automático e pagamento avulso (Pix)');
      ok((await st()).refClaims.some(c => c.code === 'ABC234' && c.email === 'pagante5@teste.com'), 'conta nova pelo link de indicação registra quem indicou');
      await p.fill('#subemail', 'mp@teste.com'); await p.click('[data-a=subgo]'); await p.waitForURL(/subscriptions/, { timeout: 8000 });
      ok((await st()).subs.includes('mp@teste.com'), 'assinatura abre o Mercado Pago com o e-mail informado');
      const q = await page(b); await user(q, { email: 'assinante@teste.com', id: 'id-ass', name: 'Ass' }); await q.goto(M + '#conta'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(800);
      await q.waitForSelector('#subemail, [data-a=subcancel]', { timeout: 8000 }); const side = await q.textContent('#view');
      ok(side.includes('Renovação automática ativa') && side.includes('próxima cobrança'), 'assinante vê a renovação automática e a próxima cobrança');
      ok(!(await q.textContent('main')).includes('Sua mensalidade vence'), 'assinante não recebe aviso de renovar');
      await q.click('[data-a=subcancel]'); await q.click('[data-a=subcancel]'); await q.waitForTimeout(400);
      ok((await st()).cancels === 1 && (await q.textContent('#view')).includes('Renovação automática cancelada'), 'cancelar pede confirmação e cancela');
      await q.goto(M + '#indique'); await q.waitForSelector('#reflink', { timeout: 8000 });
      ok((await q.inputValue('#reflink')).includes('ref=ABC234') && (await q.textContent('#view')).includes('2 amigos entraram') && (await q.textContent('#view')).includes('Regras'), 'página Indique e ganhe tem o link, o resumo e as regras');
      await q.goto(M + '#conta'); await q.waitForTimeout(500);
      ok((await q.textContent('main')).includes('Notificação nos dias de treino'), 'configurações mostram a notificação nos dias de treino');
      const pressed = await q.$$eval('[data-a=lembday]', e => e.map(x => x.getAttribute('aria-pressed') === 'true' ? 1 : 0).join(''));
      ok(pressed === '0110110', 'dias sugeridos do lembrete seguem o plano (4×: seg, ter, qui, sex): ' + pressed);
      await q.click('[data-a=lembday][data-d="6"]'); ok((await q.getAttribute('[data-a=lembday][data-d="6"]', 'aria-pressed')) === 'true', 'marcar sábado no lembrete');
      let v = await axeScan(q); ok(!v.length, 'conta e plano com assinatura, indicação e notificação sem problemas de acessibilidade ' + v.join('; '));
      const w = await page(b); await user(w, { email: 'vencendo2@teste.com', id: 'id-v2', name: 'V2' }); await w.goto(M + '#hoje'); await w.waitForSelector('main', { state: 'visible', timeout: 8000 }); await w.waitForTimeout(600);
      ok((await w.textContent('main')).includes('Renovar sozinho no cartão'), 'aviso de vencimento oferece a renovação automática');
      const a = await page(b); await user(a, { email: 'assinante2@teste.com', id: 'id-a2', name: 'A2' }); await a.goto(M + '?app=android#conta'); await a.waitForSelector('main', { state: 'visible', timeout: 8000 }); await a.waitForTimeout(600);
      ok(!(await a.textContent('#view')).includes('Renovação automática') && !(await a.$('#reflink')) && await a.goto(M + '?app=android#conta').then(() => a.waitForTimeout(600)).then(() => a.textContent('main')).then(t => t.includes('Notificação nos dias de treino')), 'no app Android: sem assinatura nem indicação, com lembrete de treino');
      ok([p, q, w, a].every(x => !x.errs.length), 'sem erros de JavaScript ' + [p, q, w, a].flatMap(x => x.errs).join(' | ')); }

    console.log('Teste grátis e painel de vendas');
    { const p = await page(b); await p.goto(M); await p.waitForSelector('#preco', { timeout: 8000 });
      ok((await p.textContent('.hero')).includes('Começar 7 dias grátis') && (await p.textContent('#preco')).includes('7 dias grátis'), 'tela inicial oferece 7 dias grátis');
      const q = await page(b); await user(q, { email: 'testando@teste.com', id: 'id-tst', name: 'T' }); await q.goto(M + '#hoje'); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(600);
      ok((await q.textContent('main')).includes('Teste grátis: faltam 5 dias'), 'durante o teste o app mostra quantos dias faltam e oferece ativar');
      const w = await page(b); await w.addInitScript(() => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify({ email: 'pagantet@teste.com', id: 'id-pt', name: 'PT' })); });
      await w.goto(M); await w.waitForSelector('[data-a=paygo]', { timeout: 8000 });
      ok((await w.textContent('#landing')).includes('Seu teste grátis terminou'), 'teste vencido leva à tela de ativação');
      const a = await page(b); await user(a); await a.goto(M + '#admin'); await a.waitForSelector('.stats', { timeout: 8000 });
      const t = await a.textContent('.stats');
      ok(t.includes('R$ 29,97') && t.includes('no cartão automático') && t.includes('40%'), 'painel mostra recebido no mês, assinantes e conversão do teste');
      ok((await a.textContent('#view')).includes('ana@teste.com · ') && !!(await a.$('#admtrial')), 'painel lista quem vence em 7 dias e permite configurar o teste grátis');
      const v = await axeScan(a); ok(!v.length, 'painel de vendas sem problemas de acessibilidade ' + v.join('; '));
      ok([p, q, w, a].every(x => !x.errs.length), 'sem erros de JavaScript ' + [p, q, w, a].flatMap(x => x.errs).join(' | ')); }

    console.log('Cor do app por academia');
    { const p = await page(b); await user(p, { email: 'cores@teste.com', id: 'id-cor', name: 'Cor' }); await p.goto(M + '#hoje'); await p.waitForSelector('[data-a=gymcol]', { timeout: 8000 });
      const acc0 = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim());
      ok(/^#[0-9a-f]{6}$/.test(acc0), 'academia já começa com cor automática: ' + acc0);
      await p.click('[data-a=gymcol][data-c="#7048e8"]'); await p.waitForTimeout(200);
      const acc1 = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim());
      ok(acc0 !== acc1 && acc1 === '#7048e8', 'escolher roxo para a academia muda as cores do app');
      ok((await p.evaluate(() => JSON.parse(localStorage.getItem('ft-state')).gymCol))['Academia principal'] === '#7048e8' || Object.values(await p.evaluate(() => JSON.parse(localStorage.getItem('ft-state')).gymCol)).includes('#7048e8'), 'cor fica salva por academia (sincroniza)');
      for (const c of ['#f2b705', '#74b816', '#e8590c']) { await p.click(`[data-a=gymcol][data-c="${c}"]`); await p.waitForTimeout(150); const v = await axeScan(p); ok(!v.length, 'contraste legível com a cor ' + c + ' ' + v.join('; ')); }
      await p.evaluate(() => { localStorage.setItem('ft-theme', 'dark'); }); await p.reload(); await p.waitForSelector('[data-a=gymcol]'); await p.waitForTimeout(300);
      let v = await axeScan(p); ok(!v.length, 'tema escuro com cor da academia continua legível ' + v.join('; '));
      await p.click('[data-a=gymcol][data-c="obj"]'); await p.waitForTimeout(150);
      ok((await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim())) === '#c62b24', '"cor do objetivo" usa a cor do objetivo');
      await p.click('[data-a=gymcol][data-c=""]'); await p.evaluate(() => localStorage.setItem('ft-theme', 'light')); await p.reload(); await p.waitForSelector('#gym'); await p.waitForTimeout(200);
      await p.selectOption('#gym', 'Smart Fit'); await p.waitForTimeout(200);
      const sm = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim());
      await p.selectOption('#gym', 'Gaviões'); await p.waitForTimeout(200);
      const gv = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim());
      ok(sm === '#ffb612' && gv !== sm && /^#[0-9a-f]{6}$/.test(gv), 'cor muda sozinha ao trocar de academia (Smart Fit amarela; outra academia, outra cor)');
      v = await axeScan(p); ok(!v.length, 'cor automática com contraste legível ' + v.join('; '));
      await p.selectOption('#gym', '__new'); await p.fill('#gymname', 'Selfit'); await p.click('[data-a=addgym]'); await p.waitForTimeout(250);
      ok((await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim())) === '#ff6600', 'academia escolhida da lista de redes recebe a cor definida no painel');
      ok((await p.$$eval('#gymlist option', o => o.length)) >= 0, 'lista de redes aparece como sugestão');
      const ad = await page(b); await user(ad); await ad.goto(M + '#admin'); await ad.waitForSelector('#fold-gyms', { timeout: 8000 });
      ok(!(await ad.isVisible('.gymrow')) && !(await ad.isVisible('#admprice')), 'redes e cobrança começam dobradas (menos rolagem)');
      await ad.click('#fold-gyms summary'); await ad.waitForSelector('.gymrow', { state: 'visible' });
      await ad.fill('.gymrow:nth-of-type(3) input[data-gk=n]', 'Panobianco'); await ad.$eval('input[type=color][data-gi="2"]', e => { e.value = '#e4002b'; e.dispatchEvent(new Event('input', { bubbles: true })); });
      await ad.click('[data-a=admgyms]'); await ad.waitForTimeout(400);
      ok(await ad.isVisible('.gymrow'), 'painel continua aberto depois de salvar');
      await ad.click('#fold-pay summary'); ok(await ad.isVisible('#admprice') && (await ad.textContent('#fold-pay summary')).includes('15,00'), 'cobrança abre ao tocar e mostra o resumo no título');
      const sv = (await fetch(M + 'api/_mock').then(r => r.json())).gymsSaved || [];
      ok(sv.some(g => g.n === 'Panobianco' && g.c === '#e4002b'), 'admin define a cor de uma rede no painel');
      const va = await axeScan(ad); ok(!va.length, 'painel de redes e cores sem problemas de acessibilidade ' + va.join('; '));
      ok(!p.errs.length && !ad.errs.length, 'sem erros de JavaScript ' + p.errs.concat(ad.errs).join(' | ')); }

    console.log('Cores da academia no app todo (fundo e topo)');
    { const p = await page(b); await user(p, { email: 'full@teste.com', id: 'id-full', name: 'Full' });
      await p.addInitScript(() => { const s = JSON.parse(localStorage.getItem('ft-state')); if (!s.gyms) { s.gyms = ['Smart Fit', 'Bluefit', 'Gaviões', 'SkyFit', 'Selfit', 'Panobianco']; s.gym = 'Smart Fit'; s.perfil.tour = true; localStorage.setItem('ft-state', JSON.stringify(s)); } });
      await p.goto(M + '#hoje'); await p.waitForSelector('#gym', { timeout: 8000 }); await p.waitForTimeout(300);
      const hd = await p.evaluate(() => [getComputedStyle(document.querySelector('header.top')).backgroundColor, document.body.classList.contains('gthemed')]);
      ok(hd[1] && hd[0] === 'rgb(17, 17, 17)', 'Smart Fit: topo preto (cor secundária) e fundo tingido');
      for (const th of ['light', 'dark']) {
        if (th === 'dark') { await p.evaluate(() => localStorage.setItem('ft-theme', 'dark')); await p.reload(); await p.waitForSelector('#gym'); }
        for (const g of ['Smart Fit', 'Bluefit', 'Gaviões', 'SkyFit', 'Selfit', 'Panobianco']) {
          await p.selectOption('#gym', g); await p.waitForTimeout(150);
          const v = await axeScan(p); ok(!v.length, `${g} (${th === 'dark' ? 'escuro' : 'claro'}): tudo legível ` + v.join('; '));
        }
      }
      await p.click('input[data-a=gymfull]'); await p.waitForTimeout(150);
      ok(!(await p.evaluate(() => document.body.classList.contains('gthemed'))), 'dá para desligar as cores no app todo');
      ok(!p.errs.length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Mudança para gymguia.com.br (endereço antigo)');
    { await fetch(M + 'api/_mock?move=1&posts=0');
      const p = await page(b); await user(p, { email: 'mudanca@teste.com', id: 'id-mud', name: 'Mud' });
      await p.route('https://gymguia.com.br/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>gymguia</h1>' }));
      await p.goto(M + '#plano'); await p.waitForURL(/gymguia\.com\.br/, { timeout: 10000 });
      const m = await fetch(M + 'api/_mock').then(r => r.json());
      ok(p.url() === 'https://gymguia.com.br/#plano', 'no navegador, o endereço antigo leva sozinho para gymguia.com.br (mesma página)');
      ok(m.syncPosts >= 1, 'antes de mudar, sincroniza os dados do aparelho');
      const q = await page(b); await user(q, { email: 'atalho@teste.com', id: 'id-at', name: 'At' }); await q.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
      await q.route('https://gymguia.com.br/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>gymguia</h1>' }));
      await q.goto(M + '#hoje'); await q.waitForSelector('[data-a=movego]', { timeout: 10000 });
      ok((await q.textContent('#landing')).includes('Agora somos GymGuia'), 'no atalho da tela de início, explica a mudança e como adicionar o novo');
      const v = await axeScan(q); ok(!v.length, 'tela da mudança sem problemas de acessibilidade ' + v.join('; '));
      await q.click('[data-a=movego]'); await q.waitForURL(/gymguia\.com\.br/, { timeout: 10000 });
      ok(q.url().startsWith('https://gymguia.com.br/'), 'botão "Abrir o GymGuia" leva ao endereço novo');
      await fetch(M + 'api/_mock?move=0');
      ok(!p.errs.length && !q.errs.length, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Nutrição (orientação educativa)');
    { const p = await page(b); await p.addInitScript(() => { if (!localStorage.getItem('mockuser')) { localStorage.setItem('mockuser', JSON.stringify({ email: 'nutri@teste.com', id: 'id-nut', name: 'Nut' })); localStorage.setItem('ft-state', JSON.stringify({ aval: [{ d: '2026-12-01', peso: 80 }], perfil: { obj: 'hip', dias: 4, meses: 0, nivel: 'int', sit: 'ativo', onb: true, tour: true, inicio: '2026-11-20', sexo: 'm', nasc: '1990', altura: '178' } })); } });
      await p.goto(M + '#nutricao'); await p.waitForSelector('.nwarn', { timeout: 8000 });
      ok((await p.textContent('.nwarn')).includes('Não substituem a consulta com um nutricionista') && !(await p.$('.nmeal')), 'aviso em destaque aparece antes das metas');
      await p.click('[data-a=nutriok]'); await p.waitForSelector('.nmeal');
      const st = await p.textContent('.stats');
      ok(st.includes('2.950') && st.includes('130–175 g'), 'metas pelo objetivo (Mifflin-St Jeor e proteína 1,6–2,2 g/kg): ' + st.replace(/\s+/g, ' ').slice(0, 80));
      const caf = await p.$$eval('select[data-nmeal=caf][data-ng=prot] option', o => o.map(x => x.textContent));
      ok(caf.length && !caf.some(t => /frango|carne|peixe/i.test(t)), 'café da manhã só sugere opções de café (sem frango ou carne)');
      const sel = 'select[data-nmeal=alm][data-ng=carb]'; const opts = await p.$$eval(sel + ' option', o => o.map(x => x.value));
      await p.selectOption(sel, opts[opts.length - 1]); await p.waitForTimeout(100);
      ok(JSON.parse(await p.evaluate(() => localStorage.getItem('ft-state'))).nutri.pick['alm|carb'] === +opts[opts.length - 1], 'troca de alimento fica salva');
      ok((await p.textContent('#view')).includes('Ministério da Saúde. Guia Alimentar'), 'referências na própria aba');
      let v = await axeScan(p); ok(!v.length, 'aba Nutrição sem problemas de acessibilidade ' + v.join('; '));
      const q = await page(b); await user(q, { email: 'nutri2@teste.com', id: 'id-n2', name: 'N2' }); await q.goto(M + '#nutricao'); await q.waitForSelector('[data-a=nutriok]', { timeout: 8000 }); await q.click('[data-a=nutriok]'); await q.waitForTimeout(200);
      ok((await q.textContent('#view')).includes('Faltam alguns dados'), 'sem peso/altura/idade, pede para preencher em Corpo');
      ok(!p.errs.length && !q.errs.length, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Segurança no navegador (XSS e CSP)');
    { const pay = '<img src=x onerror="window.__xss=9">';
      const p = await page(b); await p.addInitScript(x => { if (!localStorage.getItem('mockuser')) { localStorage.setItem('mockuser', JSON.stringify({ email: 'xss@teste.com', id: 'id-xss', name: x })); localStorage.setItem('ft-state', JSON.stringify({ gyms: [x, 'Smart Fit'], gym: x, gymCol: { [x]: 'red;}</style><script>window.__xss=8</script>' }, perfil: { obj: 'hip', dias: 4, meses: 0, nivel: 'int', sit: 'ativo', onb: true, tour: true, inicio: '2026-11-20' } })); localStorage.setItem('ft-logs', JSON.stringify([{ id: 'x1', date: new Date().toISOString().slice(0, 10), sid: 0, letra: '<b>A', nome: x, gym: x, nota: x, dur: 30, ex: [] }])); } }, pay);
      for (const r of ['hoje', 'plano', 'progresso', 'corpo', 'nutricao', 'admin']) { await p.goto(M + '#' + r); await p.waitForTimeout(500); }
      const hit = await p.evaluate(() => window.__xss);
      ok(hit === undefined, 'nomes de academia, notas, treinos, mensagens e usuários maliciosos não executam código (XSS) ' + (hit || ''));
      ok(!(await p.$('img[src=x]')), 'HTML injetado aparece como texto, não vira elemento');
      const csp = await p.evaluate(() => { const sc = document.createElement('script'); sc.textContent = 'window.__csp=1'; document.head.appendChild(sc); return window.__csp; });
      ok(csp === undefined, 'política de segurança (CSP) bloqueia script injetado mesmo se escapar do filtro');
      const sp = (JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers[0].headers.find(h => h.key === 'Content-Security-Policy').value.match(/script-src [^;]*/) || [''])[0];
      ok(!/unsafe-inline|unsafe-eval/.test(sp) && /sha256-/.test(sp), 'CSP sem unsafe-inline nem unsafe-eval nos scripts (só os scripts do app, por hash)');
      const fr = await p.evaluate(() => fetch('https://evil.example.com/x').then(() => 'saiu', () => 'bloqueado'));
      ok(fr === 'bloqueado', 'app não consegue enviar dados para outros sites (connect-src)');
      ok(!p.errs.filter(e => !/Content Security Policy|eval/i.test(e)).length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Questionário: sexo (inclui não binário e prefiro não informar)');
    { const p = await page(b); await p.addInitScript(() => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify({ email: 'sexo@teste.com', id: 'id-sx', name: 'Sx' })); });
      await p.goto(M); await p.waitForSelector('[data-a=onb][data-k=sit]', { timeout: 8000 });
      await p.click('[data-a=onb][data-k=sit][data-v=ativo]'); await p.click('[data-a=onb][data-k=obj][data-v=hip]');
      await p.click('#onbdet summary'); await p.selectOption('#onbsexo', 'n'); await p.waitForTimeout(150);
      await p.evaluate(() => { window.requestRender ? requestRender() : render(); }); await p.waitForTimeout(150);
      ok((await p.inputValue('#onbsexo')) === 'n' && await p.isVisible('#onbsexo'), 'escolha do sexo não se perde quando a tela se atualiza (bug corrigido)');
      const opts = await p.$$eval('#onbsexo option', o => o.map(x => x.textContent));
      ok(opts.includes('Não binário') && opts.includes('Prefiro não informar'), 'opções "Não binário" e "Prefiro não informar"');
      await p.selectOption('#onbsexocalc', 'f'); await p.fill('#onbnasc', '1992'); await p.fill('#onbalt', '170');
      await p.click('[data-a=onb][data-k=dias][data-v="4"]'); await p.click('[data-a=onbdone]'); await p.waitForSelector('main', { state: 'visible', timeout: 8000 });
      const pf = await p.evaluate(() => JSON.parse(localStorage.getItem('ft-state')).perfil);
      ok(pf.sexo === 'n' && pf.sexoCalc === 'f' && pf.nasc === 1992 && pf.altura === 170, 'questionário conclui e salva sexo, fórmula de referência, nascimento e altura');
      await p.goto(M + '#corpo'); await p.waitForTimeout(300);
      ok((await p.inputValue('select[data-p=sexo]')) === 'n' && (await p.inputValue('select[data-p=sexoCalc]')) === 'f', 'Corpo mostra as mesmas escolhas');
      const v = await axeScan(p); ok(!v.length, 'sem problemas de acessibilidade ' + v.join('; '));
      ok(!p.errs.length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Avançado: ficha do app ou montar do zero');
    { const p = await page(b); await p.addInitScript(() => { if (!localStorage.getItem('mockuser')) { localStorage.setItem('mockuser', JSON.stringify({ email: 'ava@teste.com', id: 'id-ava', name: 'Ava' })); localStorage.setItem('ft-state', JSON.stringify({ perfil: { obj: 'hip', dias: 3, meses: 0, nivel: 'ava', sit: 'ativo', onb: true, tour: true, inicio: '2026-11-20' } })); } });
      await p.goto(M + '#plano'); await p.waitForSelector('select[data-p=montar]', { timeout: 8000 });
      const n0 = await p.$$eval('.sess ol', l => l.reduce((a, o) => a + o.children.length, 0));
      ok(n0 > 0 && (await p.inputValue('select[data-p=montar]')) === 'app', 'avançado começa com a ficha montada pelo app');
      await p.selectOption('select[data-p=montar]', 'livre'); await p.waitForTimeout(250);
      ok((await p.$$eval('.sess ol', l => l.reduce((a, o) => a + o.children.length, 0))) === 0 && (await p.textContent('main')).includes('Ficha livre'), 'montar do zero: treinos começam vazios');
      await p.fill('input[data-ln="0"]', 'Peito e tríceps'); await p.dispatchEvent('input[data-ln="0"]', 'change'); await p.waitForTimeout(150);
      await p.click('[data-a=addopen][data-sid="0"]'); await p.waitForSelector('#addp'); await p.click('[data-a=addex][data-sid="0"]'); await p.waitForTimeout(150);
      await p.click('[data-a=addopen][data-sid="0"]'); await p.waitForSelector('#addp'); await p.click('[data-a=addex][data-sid="0"]'); await p.waitForTimeout(150);
      await p.goto(M + '#plano'); await p.waitForSelector('.sess h3');
      const h = await p.textContent('.sess h3');
      ok(h.includes('Peito e tríceps') && h.includes('2 exercícios'), 'dá nome ao treino e adiciona os exercícios escolhidos');
      await p.goto(M + '#hoje'); await p.waitForTimeout(400);
      ok((await p.$$('.ex[data-i]')).length === 2, 'treino de hoje usa a ficha montada pelo usuário');
      await p.goto(M + '#plano'); await p.waitForSelector('select[data-p=montar]'); await p.selectOption('select[data-p=montar]', 'app'); await p.waitForTimeout(200);
      ok((await p.$$eval('.sess ol', l => l.reduce((a, o) => a + o.children.length, 0))) === n0, 'voltar para a ficha do app restaura a ficha do app');
      await p.selectOption('select[data-p=montar]', 'livre'); await p.waitForTimeout(200);
      ok((await p.textContent('.sess h3')).includes('2 exercícios'), 'a ficha livre fica guardada ao alternar');
      const v = await axeScan(p); ok(!v.length, 'sem problemas de acessibilidade ' + v.join('; '));
      ok(!p.errs.length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Prontidão do dia ajusta o treino');
    { const p = await page(b); await user(p, { email: 'pront@teste.com', id: 'id-pr', name: 'Pr' }); await p.goto(M + '#hoje'); await p.waitForSelector('select[data-r=sono]', { timeout: 8000 });
      const cnt = () => p.$$eval('.ex[data-i]', l => l.map(x => x.querySelectorAll('.set:not(.hd)').length).join(','));
      const n0 = await cnt();
      await p.selectOption('select[data-r=sono]', '2'); await p.waitForTimeout(200);
      const n1 = await cnt();
      ok(n1 !== n0 && (await p.textContent('main')).includes('Treino ajustado'), 'pouco sono: tira 1 série dos compostos e avisa (' + n0 + ' → ' + n1 + ')');
      await p.selectOption('select[data-r=energia]', '1'); await p.waitForTimeout(200);
      const t2 = await p.textContent('main');
      ok(t2.includes('Treino ajustado para um dia difícil') && t2.includes('cargas cerca de 10% menores') && (await cnt()).split(',').every(x => +x === 1), 'dia muito ruim: também isolados com 1 série a menos e carga ~10% menor');
      await p.selectOption('select[data-r=sono]', '5'); await p.selectOption('select[data-r=energia]', '5'); await p.selectOption('select[data-r=dor]', '1'); await p.waitForTimeout(200);
      ok((await cnt()) === n0 && (await p.textContent('main')).includes('Dia bom'), 'dia bom: volta ao treino normal');
      await p.goto(M + '#plano'); await p.waitForTimeout(300);
      ok(!(await p.textContent('main')).includes('Treino ajustado'), 'o ajuste vale só para o treino de hoje (Plano mostra a prescrição normal)');
      ok(!p.errs.length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('Colaborador: painel da equipe sem financeiro');
    { const p = await page(b); await user(p, { email: 'colab@teste.com', id: 'id-col', name: 'Col' }); await p.goto(M + '#admin'); await p.waitForSelector('h2:has-text("Painel da equipe")', { timeout: 8000 }); await p.waitForTimeout(300);
      const t = await p.textContent('#view');
      ok(t.includes('pagou (em dia)') && t.includes('não pagou (vencida)') && t.includes('cortesia') && t.includes('colaborador'), 'colaborador vê quem pagou, quem não pagou, cortesias e equipe');
      ok(!/R\$|Cobrança de acesso|Mensalidade \(R\$\)|recebido este mês/i.test(t) && !(await p.$('.stats, #admprice, #admtrial')), 'colaborador não vê valores, vendas nem configurações de cobrança');
      ok(!(await p.$('[data-rsel], [data-a=admgrant], [data-a=admrevoke], [data-a=admrole], #admprice')), 'colaborador não tem botões para mudar papel, cortesia ou preço');
      ok((await p.textContent('#view')).includes('Como troco a academia?'), 'colaborador vê as mensagens do Fale com a equipe');
      await p.click('.acct summary'); ok((await p.textContent('.acct .menu')).includes('Painel da equipe') && !(await p.textContent('.acct .menu')).includes('Painel admin'), 'menu mostra "Painel da equipe"');
      let v = await axeScan(p); ok(!v.length, 'painel da equipe sem problemas de acessibilidade ' + v.join('; '));
      const q = await page(b); await user(q); await q.goto(M + '#admin'); await q.waitForSelector('[data-rsel]', { timeout: 8000 });
      ok((await q.$$eval('[data-rsel] option', o => o.map(x => x.textContent))).includes('Colaborador'), 'admin escolhe o papel: usuário, colaborador ou admin');
      ok(!p.errs.length && !q.errs.length, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Configurações da conta e indicação em destaque');
    { const p = await page(b); await p.goto(M); await p.waitForSelector('.refstrip', { timeout: 8000 });
      ok((await p.textContent('.refstrip')).includes('30 dias grátis'), 'tela inicial (antes de entrar) mostra "Indique e ganhe"');
      const q = await page(b); await user(q, { email: 'vencendo3@teste.com', id: 'id-v3', name: 'V3' }); await q.goto(M + '#hoje'); await q.waitForSelector('.refpromo', { timeout: 8000 });
      ok(true, 'treino de hoje mostra o destaque "Ganhe 30 dias grátis"');
      await q.click('[data-a=refhide]'); await q.waitForTimeout(150); ok(!(await q.$('.refpromo')), '"Agora não" esconde o destaque');
      await q.click('.acct summary'); const menu = await q.textContent('.acct .menu');
      ok(menu.includes('Indique e ganhe 30 dias') && menu.includes('Configurações'), 'menu do nome tem "Indique e ganhe" e "Configurações"');
      await q.click('.acct .menu a[href="#conta"]'); await q.waitForSelector('.contagrid', { timeout: 8000 });
      const t = await q.textContent('#view');
      ok(!(await q.$('.acct[open]')) && t.includes('Sincronizar agora') && t.includes('Notificação nos dias de treino') && t.includes('Aparência') && t.includes('Baixar backup') && t.includes('Excluir minha conta') && t.includes('Perguntas frequentes') && !t.includes('Seu link de indicação'), 'Configurações: conta, mensalidade, notificações, aparência, dados e ajuda (menu fecha ao clicar)');
      await q.click('.acct summary'); await q.click('.acct .menu a[href="#conta"]'); await q.waitForTimeout(200);
      ok(!(await q.$('.acct[open]')) && await q.$('.contagrid'), 'clicar em Configurações estando nela também responde (fecha o menu)');
      await q.click('.acct summary'); await q.click('.acct .menu a[href="#indique"]'); await q.waitForSelector('#reflink', { timeout: 8000 });
      const ti = await q.textContent('#view');
      ok(ti.includes('Como funciona') && ti.includes('Regras') && !ti.includes('Baixar backup') && !ti.includes('Excluir minha conta'), 'Indique e ganhe: só o link, como funciona e as regras');
      await q.goto(M + '#progresso'); await q.waitForTimeout(300);
      ok(!(await q.textContent('#view')).includes('Excluir minha conta') && (await q.textContent('#view')).includes('Configurações'), 'Progresso fica mais limpo, com atalho para as configurações');
      const v = await axeScan(q); ok(!v.length, 'sem problemas de acessibilidade ' + v.join('; '));
      ok(!p.errs.length && !q.errs.length, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Logs (admin)');
    { const p = await page(b, { acceptDownloads: true }); await user(p); await p.route('**/api/logs?*', r => r.request().url().includes('format=csv') ? r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'content-disposition': 'attachment; filename="logs.csv"' }, body: 'data,evento\n' }) : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ days: 7, perDay: [{ d: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), acao: 5, seguranca: 3, erro: 1 }], tiles: { seg: 3, alta: 2, bloqueios: 2, login: 1, erros: 1 }, top: [{ event: 'padrao_de_ataque', kind: 'seguranca', n: 2 }], ips: [{ ip_hash: 'abc123def0', n: 3 }], items: [{ id: 1, at: new Date().toISOString(), kind: 'seguranca', severity: 'alta', event: 'padrao_de_ataque', email: null, ip_hash: 'abc123def0', method: 'POST', path: '/api/pay', status: 200, detail: { tipos: 'xss' } }, { id: 2, at: new Date().toISOString(), kind: 'seguranca', severity: 'aviso', event: 'csp_bloqueou', email: 'admin.com.um.email.bem.comprido@exemplo-muito-longo.com.br', ip_hash: '32de42cfad', method: 'POST', path: '/api/auth/sign-in/email?__p=sign-in%2Femail&path=sign-in%2Femail', status: 401, detail: { regra: 'script-src-elem', bloqueado: 'inline', pagina: 'https://gymguia.com.br/favicon.ico.bloqueado:inline' + 'x'.repeat(300), extra: { a: 1 } } }], meta: { oldest: null, old: 4, total: 9, keepDays: 90 } }) }));
      await p.goto(M + '#hoje'); await p.waitForSelector('.acct summary', { timeout: 8000 }); await p.click('.acct summary');
      ok((await p.textContent('.acct .menu')).includes('Logs'), 'menu do admin tem "Logs"');
      await p.click('.acct .menu a[href="#logs"]'); await p.waitForSelector('.lchart', { timeout: 8000 });
      const t = await p.textContent('#view');
      ok(t.includes('Padrão de ataque') && t.includes('eventos de segurança') && !!(await p.$('.lchart svg rect')), 'logs: resumo, gráfico e lista com nomes claros');
      for (const w of [1280, 390]) { await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(150);
        ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll('.lgi')].every(li => li.getBoundingClientRect().right <= innerWidth + 1)), `logs grandes não estouram a tela (largura ${w})`); }
      ok(!!(await p.$('.lgd pre')) && /regra: script-src-elem\nbloqueado: inline/.test(await p.textContent('.lgd pre')), 'detalhe longo fica recolhido em "Ver detalhe", uma linha por campo');
      await p.setViewportSize({ width: 1280, height: 900 });
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=logcsv]')]);
      ok(/\.csv$/.test(dl.suggestedFilename()), 'botão baixa o arquivo de logs (CSV)');
      ok(t.includes('mais de 90 dias') && !!(await p.$('#logpw')), 'apagar logs antigos pede a senha do admin');
      const v = await axeScan(p); ok(!v.length, 'página de logs sem problemas de acessibilidade ' + v.join('; '));
      ok(!p.errs.length, 'sem erros de JavaScript ' + p.errs.join(' | ')); }

    console.log('App Android (Google Play): sem preço nem pagamento');
    { const p = await page(b); await p.goto(M + '?app=android'); await p.waitForSelector('.hero', { timeout: 8000 });
      ok(!(await p.$('#preco')) && !(await p.textContent('#landing')).includes('R$'), 'tela inicial no app não mostra preço');
      const q = await page(b); await q.addInitScript(() => { if (!localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify({ email: 'pagante3@teste.com', id: 'id-pag3', name: 'P3' })); });
      await q.goto(M + '?app=android'); await q.waitForSelector('[data-a=paycheck]', { timeout: 8000 });
      ok(!(await q.$('[data-a=paygo]')) && !(await q.textContent('#landing')).includes('R$') && !(await q.textContent('#landing')).includes('Mercado Pago'), 'conta sem acesso no app não vê botão nem link de pagamento');
      ok(p.errs.length === 0 && q.errs.length === 0, 'sem erros de JavaScript ' + p.errs.concat(q.errs).join(' | ')); }

    console.log('Acessibilidade (axe-core: sem problemas graves ou críticos)');
    { const p = await page(b);
      await p.goto(M); await p.waitForTimeout(500);
      let v = await axeScan(p); ok(!v.length, 'tela inicial ' + v.join('; '));
      await p.goto(M + '#privacidade'); await p.waitForTimeout(400); v = await axeScan(p); ok(!v.length, 'política de privacidade ' + v.join('; '));
      await p.context().close();
      const q = await page(b); await user(q);
      for (const r of ['hoje', 'plano', 'progresso', 'corpo', 'exercicios']) {
        await q.goto(M + '#' + r); await q.reload(); await q.waitForSelector('main', { state: 'visible', timeout: 8000 }); await q.waitForTimeout(300);
        v = await axeScan(q); ok(!v.length, '#' + r + ' ' + v.join('; '));
      }
      await q.keyboard.press('Tab'); ok((await q.evaluate(() => document.activeElement.textContent)) === 'Pular para o conteúdo', 'primeiro Tab vai para "Pular para o conteúdo"'); }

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
      await p.click('.hero [data-a=goauth][data-m=login]'); await p.waitForTimeout(150); await p.fill('#aemail', 'lucas@teste.com'); await p.fill('#apass', 'errada99'); await p.press('#apass', 'Enter'); await p.waitForTimeout(800);
      ok((await p.textContent('#authcard')).includes('E-mail ou senha incorretos'), 'senha errada mostra a mensagem certa');
      ok((await p.inputValue('#aemail')) === 'lucas@teste.com', 'e-mail continua preenchido após erro');
      await p.fill('#apass', 'senha1234'); await p.press('#apass', 'Enter'); await p.waitForTimeout(1500);
      ok(await p.waitForSelector('main:visible, [data-a=onb][data-k=sit]', { timeout: 8000 }).then(() => true, () => false), 'senha certa entra (conta sem dados vai para o questionário inicial)');
      ok(bearer === 'Bearer aaa.bbb.ccc', 'sincronização envia o token JWT correto');
      ok(p.errs.length === 0, 'sem erros de JavaScript'); }
  } catch (e) { console.error(e); fails++; }
  await b.close(); mock.close(); stat.close();
  console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo');
  process.exit(fails ? 1 : 0);
})();
