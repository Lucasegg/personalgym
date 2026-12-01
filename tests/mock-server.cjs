// Servidor de teste (CI): serve o site, troca o auth.js por um falso e simula as APIs.
const http=require('http'),fs=require('fs'),path=require('path');
const ROOT=path.join(__dirname,'..');
// aplica os mesmos cabeçalhos de segurança do site real (vercel.json)
const SEC=(JSON.parse(fs.readFileSync(path.join(ROOT,'vercel.json'),'utf8')).headers.find(h=>h.source==='/(.*)')||{headers:[]}).headers.reduce((o,h)=>(o[h.key]=h.value,o),{});
// um banco por usuário (como no servidor real); o painel admin usa o banco global
const dbs={},adm={signup:true};const dbOf=req=>{const k=req.headers.authorization||'anon';return dbs[k]||(dbs[k]={state:null,t:0,logs:new Map(),del:new Set()})};
const mockAuth=`let u=JSON.parse(localStorage.getItem('mockuser')||'null');
export const auth={getSession:async()=>({data:u?{user:u}:null}),getJWTToken:async()=>u?'tok.'+btoa(u.email).replace(/=/g,'')+'.sig':null,
 signIn:{email:async({email,password})=>{if(password==='errada123')return{error:{code:'INVALID_EMAIL_OR_PASSWORD',message:'Invalid'}};u={email,id:'id-'+email,name:email.split('@')[0]};localStorage.setItem('mockuser',JSON.stringify(u));return{data:{user:u}}}},
 signUp:{email:async({email})=>{u={email,id:'id-'+email,name:email.split('@')[0]};localStorage.setItem('mockuser',JSON.stringify(u));return{data:{user:u}}}},
 signOut:async()=>{u=null;localStorage.removeItem('mockuser')},
 emailOtp:{requestPasswordReset:async({email})=>({data:{success:true}}),resetPassword:async({email,otp,password})=>otp==='123456'?{data:{success:true}}:{error:{code:'INVALID_OTP',message:'Invalid OTP'}}}};`;
const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://x');
 if(u.pathname==='/auth.js'){res.writeHead(200,{...SEC,'content-type':'text/javascript'});return res.end(mockAuth)}
 if(u.pathname==='/api/contact'||u.pathname==='/api/account'){let b='';req.on('data',c=>b+=c);req.on('end',()=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}')});return}
 if(u.pathname==='/api/admin'){if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({me:'u1',signupOpen:adm.signup!==false,messages:[{id:1,created_at:'2026-11-30T19:00:00Z',name:'Ana',email:'ana@teste.com',subject:'Sugestão',body:'Adicionar treino de corrida.',read:false}],users:[{id:'u1',name:'Lucas',email:'lucas@teste.com',role:'admin',created:'2026-11-30',logs:3,last:'2026-11-30'},{id:'u2',name:'Ana',email:'ana@teste.com',role:'user',created:'2026-11-30',logs:0,last:null}]}))}let b='';req.on('data',c=>b+=c);req.on('end',()=>{const o=JSON.parse(b);if(o.action==='signup')adm.signup=o.open;res.writeHead(200);res.end('{"ok":true}')});return}
 if(u.pathname==='/api/sync'){const db=dbOf(req);if(!(req.headers.authorization||'').startsWith('Bearer tok.')){res.writeHead(401);return res.end('{}')}
  if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({isAdmin:true,state:db.state,stateUpdatedAt:db.t,logs:[...db.logs.values()].filter(l=>!db.del.has(l.id)),deleted:[...db.del]}))}
  let b='';req.on('data',c=>b+=c);req.on('end',()=>{const o=JSON.parse(b);if(o.state&&o.stateUpdatedAt>=db.t){db.state=o.state;db.t=o.stateUpdatedAt}(o.logs||[]).forEach(l=>{const c=db.logs.get(l.id);if(!c||(l.u||0)>(c.u||0))db.logs.set(l.id,l)});(o.deleted||[]).forEach(id=>db.del.add(id));res.writeHead(200);res.end('{"ok":true}')});return}
 let f=path.join(ROOT,u.pathname==='/'?'index.html':u.pathname);if(!f.startsWith(ROOT)||!fs.existsSync(f)){res.writeHead(404);return res.end()}
 const ct={'.html':'text/html','.js':'text/javascript','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(f)]||'text/plain';
 res.writeHead(200,{...SEC,'content-type':ct});fs.createReadStream(f).pipe(res)});module.exports=(port=8770)=>new Promise(r=>{const s=srv.listen(port,()=>r(s))});
