// Coleta todas as frases que aparecem no site (para os dicionários de idioma).
// Navega por todas as telas e estados com o servidor simulado, clicando nas ações seguras,
// e grava as frases sem tradução em i18n/_faltando.json. Uso: node tests/i18n-coletar.cjs [en|es]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const startMock = require('./mock-server.cjs');
const ROOT = path.join(__dirname, '..'), M = 'http://localhost:8772/';
const LANG = process.argv[2] || 'en';
const COLLECT = process.argv.includes('--tudo'); // --tudo: ignora o dicionário e coleta todas as frases
const ALL = new Set();
// Ações que saem da página, apagam dados ou abrem janelas: não clicar.
const NAO = new Set(['logout', 'lang', 'delacct', 'dellog', 'delaval', 'reset1', 'reset2', 'reset1again', 'resetcustom', 'paygo', 'subgo', 'print', 'export', 'logpurge', 'admgymdel', 'admrevoke', 'admrole', 'refshare', 'remics', 'logcsv', 'subcancel', 'movego', 'goauth', 'admgrant', 'admpay', 'admtrial', 'msgread']);

const iso = k => { const x = new Date(Date.now() - k * 864e5); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const LOGS = Array.from({ length: 14 }, (_, k) => ({ id: 'c' + k, date: iso(k * 2 + 1), sid: k % 3, dur: 50, rpe: 7, nota: '', ex: [{ v: 'squat:0', p: 'squat', sets: [{ kg: 60 + k, r: 8 }, { kg: 60, r: 8 }] }, { v: 'hpush:0', p: 'hpush', sets: [{ kg: 40 + k, r: 8 }] }], cpos: k % 2 ? { mod: 'esteira', min: 20, int: 'moderada', kcal: 150 } : null }));

async function grab(p) { try { const a = await p.evaluate(() => window.__i18n && window.__i18n.miss ? [...window.__i18n.miss] : []); a.forEach(k => ALL.add(k)); } catch (e) { } }

async function scenario(b, name, { user, state, logs, routes, viewport, act = true, extra }) {
  const c = await b.newContext({ viewport: viewport || { width: 1280, height: 900 } });
  const p = await c.newPage(); p.on('dialog', d => d.dismiss().catch(() => { }));
  await p.route('**/api/logs?*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ days: 7, perDay: [{ d: iso(1), seg: 2, acao: 3, erro: 1 }], tiles: { seg: 3, alta: 1, bloqueios: 1, login: 1, erros: 1 }, top: [{ event: 'padrao_de_ataque', n: 2 }], ips: [{ ip_hash: 'abc', n: 2 }], items: ['login', 'login_falhou', 'padrao_de_ataque', 'csp_bloqueou', 'admin_testemail', 'pagamento_aprovado', 'cadastro'].map((e, i) => ({ id: i, at: new Date().toISOString(), kind: 'seguranca', severity: ['info', 'aviso', 'alta'][i % 3], event: e, email: null, ip_hash: 'abc', method: 'POST', path: '/api/x', status: 200, detail: { motivo: 'teste' } })), meta: { oldest: null, old: 4, total: 9, keepDays: 90 } }) }));
  await p.addInitScript(({ user, state, logs, LANG, COLLECT }) => {
    localStorage.setItem('gg-lang', LANG); localStorage.setItem('gg-i18n-collect', COLLECT ? '1' : '2');
    if (user && !localStorage.getItem('mockuser')) localStorage.setItem('mockuser', JSON.stringify(user));
    if (state && !localStorage.getItem('ft-state')) localStorage.setItem('ft-state', JSON.stringify(state));
    if (logs && !localStorage.getItem('ft-logs')) localStorage.setItem('ft-logs', JSON.stringify(logs));
  }, { user, state, logs, LANG, COLLECT });
  for (const r of routes) {
    try { await p.goto(M + r, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(1200); } catch (e) { continue; }
    await grab(p);
    if (extra) { try { await extra(p, r); } catch (e) { } await grab(p); }
    if (!act) continue;
    const acts = await p.evaluate(() => [...document.querySelectorAll('[data-a]')].filter(e => e.offsetParent !== null).map(e => e.dataset.a + '|' + (e.dataset.k || '') + '|' + (e.dataset.v || '') + '|' + (e.dataset.i || '') + '|' + (e.dataset.m || '')).filter((x, i, a) => a.indexOf(x) === i).slice(0, 90));
    for (const a of acts) {
      const [da, k, v, i, m] = a.split('|'); if (NAO.has(da)) continue;
      const sel = `[data-a="${da}"]` + (k ? `[data-k="${k}"]` : '') + (v ? `[data-v="${v}"]` : '') + (i ? `[data-i="${i}"]` : '') + (m ? `[data-m="${m}"]` : '');
      try { const el = p.locator(sel).first(); if (await el.isVisible()) { await el.click({ timeout: 800 }); await p.waitForTimeout(250); await grab(p); } } catch (e) { }
    }
    // abre todos os <details> e coleta de novo
    try { await p.evaluate(() => document.querySelectorAll('details').forEach(d => d.open = true)); await p.waitForTimeout(200); await grab(p); } catch (e) { }
  }
  await c.close();
  console.log(name, '→', ALL.size);
}

(async () => {
  const mock = await startMock(8772); const b = await chromium.launch();
  const R = ['#hoje', '#plano', '#nutricao', '#progresso', '#ranking', '#corpo', '#exercicios', '#ciencia', '#conta', '#indique'];
  const base = (o) => ({ perfil: { obj: 'hip', dias: 4, meses: 0, nivel: 'int', sit: 'ativo', onb: true, inicio: iso(30), sexo: 'f', idade: 30, peso: 70, alt: 168, ...o }, badges: {}, updatedAt: 1 });
  await scenario(b, 'visitante', { routes: ['', '#faq', '#lgpd', '#termos', '#privacidade', '#contato', '#indique', '#ciencia'], extra: async (p) => { for (const m of ['login', 'signup']) { const e = p.locator(`[data-a=goauth][data-m=${m}]`).first(); if (await e.isVisible().catch(() => false)) { await e.click(); await p.waitForTimeout(400); await grab(p); const f = p.locator('[data-a=forgot]').first(); if (await f.isVisible().catch(() => false)) { await f.click(); await p.waitForTimeout(300); await grab(p); } await p.goBack().catch(() => { }); await p.waitForTimeout(300); } } } });
  await scenario(b, 'visitante celular', { routes: [''], viewport: { width: 390, height: 844 }, act: false });
  await scenario(b, 'app android', { routes: ['?app=android'], act: false });
  await scenario(b, 'pagamento', { user: { email: 'pagante9@teste.com', id: 'id-p9', name: 'Pag' }, routes: [''] });
  await scenario(b, 'teste vencido', { user: { email: 'pagantet9@teste.com', id: 'id-pt9', name: 'Pt' }, routes: [''] });
  await scenario(b, 'questionário', { user: { email: 'novo9@teste.com', id: 'id-n9', name: 'Novo' }, state: { perfil: { onb: false } }, routes: ['#hoje'], extra: async (p) => { for (const sit of ['novo', 'ativo', 'parado']) { const e = p.locator(`[data-a=onb][data-k=sit][data-v=${sit}]`); if (await e.count()) { await e.first().click(); await p.waitForTimeout(250); await grab(p); } } } });
  for (const obj of ['hip', 'def', 'for', 'res', 'sed']) for (const sit of ['novo', 'ativo', 'parado']) {
    await scenario(b, `objetivo ${obj}/${sit}`, { user: { email: 'atleta' + obj + sit + '@teste.com', id: 'id-' + obj + sit, name: 'Atleta Teste' }, state: base({ obj, sit, meses: sit === 'parado' ? 6 : 0, nivel: sit === 'novo' ? 'ini' : 'int' }), logs: sit === 'novo' ? [] : LOGS, routes: obj === 'hip' && sit === 'ativo' ? R : ['#hoje', '#plano', '#nutricao', '#progresso'], act: obj === 'hip' || sit === 'ativo' });
  }
  await scenario(b, 'admin', { user: { email: 'lucas@teste.com', id: 'id-lucas', name: 'Lucas' }, state: base({}), logs: LOGS, routes: ['#admin', '#logs', '#ranking', '#conta', '#hoje'] });
  await scenario(b, 'colaborador', { user: { email: 'colab@teste.com', id: 'id-colab', name: 'Col' }, state: base({}), routes: ['#admin', '#ranking'] });
  await scenario(b, 'assinante', { user: { email: 'assinante9@teste.com', id: 'id-as9', name: 'Ass' }, state: base({}), routes: ['#conta', '#indique'] });
  await scenario(b, 'teste grátis', { user: { email: 'testando9@teste.com', id: 'id-t9', name: 'Tes' }, state: base({}), routes: ['#hoje', '#conta'] });
  await scenario(b, 'vencendo', { user: { email: 'vencendo9@teste.com', id: 'id-v9', name: 'Ven' }, state: base({}), routes: ['#hoje'], act: false });
  await scenario(b, 'celular', { user: { email: 'atleta-m@teste.com', id: 'id-m', name: 'Atleta M' }, state: base({}), logs: LOGS, routes: R, viewport: { width: 390, height: 844 }, act: false });
  await b.close(); mock.close();
  const out = [...ALL].sort();
  fs.writeFileSync(path.join(ROOT, 'i18n', '_faltando.json'), JSON.stringify(out, null, 1));
  console.log('frases sem tradução:', out.length);
})();
