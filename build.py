"""Gera a versão independente (PWA) do app na raiz do repositório a partir de src/app.html."""
import os, json, re
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = ROOT
os.makedirs(OUT, exist_ok=True)
src = open(os.path.join(ROOT, 'src', 'app.html'), encoding='utf-8').read()

title = re.search(r'<title>.*?</title>', src).group(0)
body = src.replace(title, '', 1)
head = f"""<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
{title}
<meta name="description" content="Personal de bolso: plano de treino por objetivo, readaptação após pausa, registro de séries e progresso.">
<meta name="theme-color" content="#ffffff">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="PersonalGym">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="favicon.png"><link rel="icon" type="image/svg+xml" href="logo.svg">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<style>html{{-webkit-text-size-adjust:100%}}:root{{padding:env(safe-area-inset-top,0px) 0 0}}body{{margin:0}}img{{max-width:100%}}</style>
</head>
<body>
"""
sw_reg = """<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));</script>
"""
open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8').write(head + body + sw_reg + '</body>\n</html>\n')

manifest = {
    "name": "PersonalGym · Ficha de Treino", "short_name": "PersonalGym", "lang": "pt-BR",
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

sw = """const C='ficha-v2';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.webmanifest','icon-192.png','icon-512.png','auth.js'])));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).pathname.startsWith('/api/'))return;
 e.respondWith(fetch(e.request).then(r=>{if(r.ok&&(new URL(e.request.url).origin===location.origin||e.request.url.includes('fonts.g'))){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request).then(m=>m||caches.match('index.html'))))});
"""
open(os.path.join(OUT, 'sw.js'), 'w', encoding='utf-8').write(sw)
print('ok')
