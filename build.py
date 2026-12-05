"""Gera a versão independente (PWA) do app na raiz do repositório a partir de src/app.html."""
import os, json, re
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = ROOT
os.makedirs(OUT, exist_ok=True)
src = open(os.path.join(ROOT, 'src', 'app.html'), encoding='utf-8').read()
# versão dos dicionários de idioma (i18n/*.json) para o navegador não usar cópia velha
import hashlib
_h = hashlib.sha256()
for _f in sorted(f for f in os.listdir(os.path.join(ROOT, 'i18n')) if f.endswith('.json') and not f.startswith('_')) if os.path.isdir(os.path.join(ROOT, 'i18n')) else []:
    _h.update(open(os.path.join(ROOT, 'i18n', _f), 'rb').read())
src = src.replace('__I18NV__', _h.hexdigest()[:10])

title = re.search(r'<title>.*?</title>', src).group(0)
body = src.replace(title, '', 1)
body = re.sub(r'<link rel="preconnect"[^>]*>\n?', '', body)
body = re.sub(r'<link href="https://fonts.googleapis.com[^>]*>\n?', '', body)
head = f"""<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
{title}
<meta name="description" content="Ficha de treino de academia personalizada para o seu objetivo: hipertrofia, definição, força ou resistência. Cargas sugeridas a cada série, readaptação após pausa, cardio, avaliação corporal e nutrição. Baseado em ciência. 7 dias grátis.">
<meta name="robots" content="index,follow,max-image-preview:large">
<script type="application/ld+json">{{"@context":"https://schema.org","@graph":[{{"@type":"WebSite","@id":"https://gymguia.com.br/#site","url":"https://gymguia.com.br/","name":"GymGuia","inLanguage":"pt-BR"}},{{"@type":"Organization","@id":"https://gymguia.com.br/#org","name":"GymGuia","url":"https://gymguia.com.br/","logo":"https://gymguia.com.br/icon-512.png"}},{{"@type":"WebApplication","name":"GymGuia","url":"https://gymguia.com.br/","applicationCategory":"HealthApplication","applicationSubCategory":"Fitness","operatingSystem":"Web, Android, iOS","inLanguage":"pt-BR","image":"https://gymguia.com.br/og.png","description":"Ficha de treino de academia personalizada pelo seu objetivo (ganhar massa, definir, força, resistência ou sair do sedentarismo), com cargas sugeridas a cada série, readaptação após pausa, cardio, avaliação corporal e orientação de nutrição. Baseado em diretrizes do ACSM, da OMS e em meta-análises.","offers":{{"@type":"Offer","price":"9.99","priceCurrency":"BRL","description":"7 dias grátis; depois R$ 9,99/mês nos 3 primeiros meses e R$ 15,00/mês"}},"publisher":{{"@id":"https://gymguia.com.br/#org"}}}}]}}</script>
<meta name="theme-color" content="#ffffff">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="GymGuia">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="favicon.png"><link rel="icon" type="image/svg+xml" href="logo.svg">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="preload" href="fonts/inter-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="fonts/barlow-condensed-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="canonical" href="https://gymguia.com.br/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="GymGuia">
<meta property="og:title" content="GymGuia · Ficha de treino personalizada para academia">
<meta property="og:description" content="Plano de treino para o seu objetivo, readaptação após pausa, cargas sugeridas e acompanhamento da evolução. Em qualquer academia.">
<meta property="og:url" content="https://gymguia.com.br/">
<meta property="og:image" content="https://gymguia.com.br/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary_large_image">
<style>@font-face{{font-family:'Inter';font-style:normal;font-weight:400;font-display:swap;src:url(fonts/inter-latin-400-normal.woff2) format('woff2')}}@font-face{{font-family:'Inter';font-style:normal;font-weight:500;font-display:swap;src:url(fonts/inter-latin-500-normal.woff2) format('woff2')}}@font-face{{font-family:'Inter';font-style:normal;font-weight:600;font-display:swap;src:url(fonts/inter-latin-600-normal.woff2) format('woff2')}}@font-face{{font-family:'Inter';font-style:normal;font-weight:700;font-display:swap;src:url(fonts/inter-latin-700-normal.woff2) format('woff2')}}@font-face{{font-family:'Barlow Condensed';font-style:normal;font-weight:600;font-display:swap;src:url(fonts/barlow-condensed-latin-600-normal.woff2) format('woff2')}}@font-face{{font-family:'Barlow Condensed';font-style:normal;font-weight:700;font-display:swap;src:url(fonts/barlow-condensed-latin-700-normal.woff2) format('woff2')}}html{{-webkit-text-size-adjust:100%}}:root{{padding:env(safe-area-inset-top,0px) 0 0}}body{{margin:0}}img{{max-width:100%}}</style>
</head>
<body>
<noscript><div style="max-width:640px;margin:40px auto;padding:0 16px;font-family:sans-serif"><h1>GymGuia: ficha de treino para academia</h1><p>Plano de treino personalizado para o seu objetivo (ganhar massa, definir, força, resistência ou sair do sedentarismo), com cargas sugeridas a cada série, readaptação depois de uma pausa, cardio, avaliação corporal e orientação de nutrição, baseado em diretrizes científicas. Funciona em qualquer academia, no celular e no computador. Para usar, ative o JavaScript do navegador.</p></div></noscript>
"""
sw_reg = """<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));</script>
"""
open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8').write(head + body + sw_reg + '</body>\n</html>\n')

manifest = {
    "name": "GymGuia · Ficha de Treino", "short_name": "GymGuia", "lang": "pt-BR",
    "description": "Personal de bolso para a academia",
    "start_url": "./#hoje", "scope": "./", "display": "standalone",
    "background_color": "#f1f3f6", "theme_color": "#ffffff",
    "icons": [
        {"src": "icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
    ]
}
json.dump(manifest, open(os.path.join(OUT, 'manifest.webmanifest'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

sw = """const C='ficha-v4';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','auth.js','fonts/inter-latin-400-normal.woff2','fonts/inter-latin-600-normal.woff2','fonts/barlow-condensed-latin-700-normal.woff2'])));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).pathname.startsWith('/api/'))return;
 e.respondWith(fetch(e.request).then(r=>{if(r.ok&&new URL(e.request.url).origin===location.origin){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request).then(m=>m||caches.match('index.html'))))});
"""
sw += """self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(x){d={body:e.data&&e.data.text()}}
 e.waitUntil(self.registration.showNotification(d.title||'GymGuia',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',tag:d.tag||'pg',data:{url:d.url||'/#hoje'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL((e.notification.data&&e.notification.data.url)||'/#hoje',self.location.origin).href;
 e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if(new URL(c.url).origin===self.location.origin&&'focus' in c){c.navigate(u).catch(()=>{});return c.focus()}}return clients.openWindow(u)}))});
"""
open(os.path.join(OUT, 'sw.js'), 'w', encoding='utf-8').write(sw)

# Política de segurança (CSP): só os scripts do próprio app rodam. Em vez de 'unsafe-inline', libera cada
# script embutido pelo seu hash (SHA-256); um script injetado por XSS teria outro hash e seria bloqueado.
import base64, hashlib, re as _re
_html = open(os.path.join(OUT, 'index.html'), encoding='utf-8').read()
_hashes = ["'sha256-" + base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() + "'" for m in _re.findall(r'<script>(.*?)</script>', _html, _re.S)]
_vp = os.path.join(OUT, 'vercel.json'); _v = json.load(open(_vp, encoding='utf-8'))
for _h in _v['headers']:
    for _x in _h['headers']:
        if _x['key'] == 'Content-Security-Policy':
            _x['value'] = _re.sub(r"script-src [^;]*", "script-src 'self' " + ' '.join(_hashes), _x['value'])
json.dump(_v, open(_vp, 'w', encoding='utf-8'), indent=2, ensure_ascii=False); open(_vp, 'a').write('\n')
print('ok')
