import http from 'node:http';
import {createRequire} from 'node:module';
import {readdir,readFile,stat,mkdir} from 'node:fs/promises';
import {resolve,relative,sep} from 'node:path';
import {createHmac,timingSafeEqual,scryptSync} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createFinanceService} from './finance-service.mjs';
import {createAlfaSettings} from './alfa-settings.mjs';
import {loadAlfaConfig} from './alfa-readonly.mjs';
const require=createRequire(import.meta.url);
let Miniflare;try{({Miniflare}=require('miniflare'));}catch{({Miniflare}=createRequire(require.resolve('wrangler/package.json'))('miniflare'));}
const cookieName='planner_session';
const htmlEscape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safePath(input='/'){try{const url=new URL(input,'https://app.invalid');return url.origin==='https://app.invalid'&&!['/login','/signin-with-chatgpt','/signout-with-chatgpt'].includes(url.pathname)?url.pathname+url.search:'/';}catch{return '/';}}
function loginHTML(path,error=''){return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Вход · Моё пространство</title><link rel="icon" href="/favicon.svg"><style>body{font-family:system-ui;background:#f7f6f2;color:#292b2d;margin:0;min-height:100dvh;display:grid;place-items:center}main{width:min(380px,calc(100% - 64px));background:white;padding:32px;border:1px solid #e3e1d9;border-radius:22px}h1{font-size:26px}p{color:#6a7b60;line-height:1.5}label{display:block;margin:22px 0 6px}input,button{font:inherit;box-sizing:border-box;width:100%;padding:14px;border-radius:10px;border:1px solid #deded7}button{background:#925122;color:white;margin-top:16px;cursor:pointer}.error{color:#a5382b}</style><main><h1>Моё пространство</h1><p>Личная студия: проекты, привычки и понятный план на день.</p>${error?'<p class="error" role="alert">'+htmlEscape(error)+'</p>':''}<form method="post" action="/login"><input type="hidden" name="return_to" value="${htmlEscape(path)}"><label for="password">Пароль приложения</label><input id="password" name="password" type="password" autocomplete="current-password" autofocus required><button>Войти</button></form></main></html>`;}
async function walk(dir){const files=[];for(const entry of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,entry.name);if(entry.isDirectory())files.push(...await walk(path));else if(/\.m?js$/.test(entry.name))files.push(path);}return files;}
async function bodyOf(request,limit){const chunks=[];let size=0;for await(const chunk of request){size+=chunk.length;if(size>limit){const error=new Error('Request too large');error.status=413;throw error;}chunks.push(chunk);}return Buffer.concat(chunks);}
function verifyPassword(password,hash){try{const [scheme,salt,encoded]=hash.split(':');if(scheme!=='scrypt'||!salt||!encoded)return false;const expected=Buffer.from(encoded,'base64url'),actual=scryptSync(password,salt,32);return expected.length===actual.length&&timingSafeEqual(expected,actual);}catch{return false;}}
export async function createPlannerServer(options={}){
 const root=resolve(options.root||process.cwd()),stateDir=resolve(options.stateDir||process.env.PLANNER_DATA_DIR||'self-hosted/data');await mkdir(stateDir,{recursive:true});
 const config=options.config||process.env,publicURL=new URL(config.PLANNER_SITE_URL||'');if(publicURL.protocol!=='https:'&&!options.allowHTTP)throw new Error('PLANNER_SITE_URL must use HTTPS');
 if(!config.PLANNER_PASSWORD_HASH||!config.PLANNER_SESSION_KEY||config.PLANNER_SESSION_KEY.length<32)throw new Error('Run self-hosted/configure.mjs before starting');
 const owner=config.PLANNER_OWNER_ID||'planner-owner',sign=text=>createHmac('sha256',config.PLANNER_SESSION_KEY).update(text).digest('base64url');
 function sessionCookie(){const value=Buffer.from(JSON.stringify({id:owner,expires:Date.now()+7*86400000})).toString('base64url');return `${cookieName}=${value}.${sign(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${publicURL.protocol==='https:'?'; Secure':''}`;}
 function authenticated(request){try{const pair=(request.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='));if(!pair)return false;const [value,signature]=pair.slice(cookieName.length+1).split('.'),expected=Buffer.from(sign(value)),actual=Buffer.from(signature||'');if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;const data=JSON.parse(Buffer.from(value,'base64url'));return data.id===owner&&data.expires>Date.now();}catch{return false;}}
 const workerRoot=resolve(root,'dist/server'),index=resolve(workerRoot,'index.js'),files=await walk(workerRoot),bindings={...Object.fromEntries(Object.entries(config).filter(([name,value])=>typeof value==='string'&&!name.startsWith('PLANNER_ALFA_')&&(name.startsWith('PLANNER_')||name.startsWith('GOOGLE_INBOX_')))),PLANNER_SELF_HOSTED:'true',PLANNER_OWNER_ID:owner};
 const mf=new Miniflare({modules:[index,...files.filter(f=>f!==index)].map(path=>({type:'ESModule',path})),modulesRoot:workerRoot,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],r2Buckets:['BUCKET'],d1Persist:resolve(stateDir,'d1'),r2Persist:resolve(stateDir,'r2'),bindings,cf:false,...(options.fetchMock?{fetchMock:options.fetchMock}:{})});
 try{const database=await mf.getD1Database('DB');await database.prepare('CREATE TABLE IF NOT EXISTS __planner_migrations (name TEXT PRIMARY KEY)').run();for(const file of (await readdir(resolve(root,'drizzle'))).filter(s=>s.endsWith('.sql')).sort()){if(await database.prepare('SELECT name FROM __planner_migrations WHERE name = ?').bind(file).first())continue;const statements=(await readFile(resolve(root,'drizzle',file),'utf8')).split('--> statement-breakpoint').filter(s=>s.trim()).map(sql=>database.prepare(sql));await database.batch([...statements,database.prepare('INSERT INTO __planner_migrations (name) VALUES (?)').bind(file)]);}}catch(error){await mf.dispose();throw error;}
 const alfaSettings=createAlfaSettings(stateDir,config.PLANNER_SESSION_KEY,config.PLANNER_ALFA_CONFIG_FILE);
 const finance=createFinanceService({database:await mf.getD1Database('DB'),config,bankConfig:()=>alfaSettings.forRead(()=>loadAlfaConfig(config.PLANNER_ALFA_CONFIG_FILE))});
 const assets=resolve(root,'dist/client'),attempts=new Map(),pushProxyNonces=new Set();
 const server=http.createServer(async(request,response)=>{
  try{
   const url=new URL(request.url||'/',publicURL),method=request.method||'GET';response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Cache-Control','private, no-store');response.setHeader('Referrer-Policy','same-origin');
   if(url.pathname==='/_internal/push-send'&&method==='POST'){
    const timestamp=request.headers['x-planner-timestamp']||'',nonce=request.headers['x-planner-nonce']||'',signature=request.headers['x-planner-signature']||'';
    if(!/^\d{13}$/.test(timestamp)||Math.abs(Date.now()-Number(timestamp))>30000||! /^[a-f0-9-]{36}$/.test(nonce)||typeof signature!=='string'){response.writeHead(401);response.end();return;}
    const raw=await bodyOf(request,200000),expected=createHmac('sha256',config.PLANNER_BRIDGE_KEY).update(timestamp+'\n'+nonce+'\n'+raw.toString('utf8')).digest('base64url'),a=Buffer.from(signature),b=Buffer.from(expected);
    if(a.length!==b.length||!timingSafeEqual(a,b)||pushProxyNonces.has(nonce)){response.writeHead(401);response.end();return;}pushProxyNonces.add(nonce);setTimeout(()=>pushProxyNonces.delete(nonce),60000).unref();
    try{const input=JSON.parse(raw.toString('utf8')),target=new URL(input.url);const pushHost=['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'].includes(target.hostname),telegramHost=target.hostname==='api.telegram.org'&&/^\/bot[0-9]+:[A-Za-z0-9_-]+\/sendMessage$/.test(target.pathname);if(input.method!=='POST'||target.protocol!=='https:'||(!pushHost&&!telegramHost)||typeof input.body!=='string'||!input.headers||typeof input.headers!=='object')throw new Error('invalid_push_request');
     const result=await fetch(target,{method:'POST',headers:input.headers,body:Buffer.from(input.body,'base64'),redirect:'manual',signal:AbortSignal.timeout(12000)});let ok;if(telegramHost){try{ok=Boolean((await result.json()).ok)}catch{ok=false}}response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify({status:result.status,ok}));return;
    }catch(error){response.writeHead(502,{'Content-Type':'application/json'});response.end('{"error":"push_transport_failed"}');return;}
   }
   if(url.pathname==='/healthz'){response.setHeader('Content-Type','application/json');response.end('{"ok":true}');return;}
   if(url.pathname==='/signin-with-chatgpt'){response.writeHead(303,{Location:'/login?return_to='+encodeURIComponent(safePath(url.searchParams.get('return_to')||'/'))});response.end();return;}
   if(url.pathname==='/signout-with-chatgpt'){response.writeHead(303,{Location:'/login','Set-Cookie':cookieName+'=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(publicURL.protocol==='https:'?'; Secure':'')});response.end();return;}
   if(url.pathname==='/login'){
    const returnTo=safePath(url.searchParams.get('return_to')||'/');response.setHeader('Content-Type','text/html; charset=utf-8');
    if(method==='GET'){if(authenticated(request)){response.writeHead(303,{Location:returnTo});response.end();}else response.end(loginHTML(returnTo));return;}
    if(method!=='POST'){response.writeHead(405);response.end();return;}
    if(request.headers.origin!==publicURL.origin){response.writeHead(403);response.end('Откройте приложение по его основному адресу.');return;}
    const peer=request.socket.remoteAddress||'unknown',now=Date.now(),previous=attempts.get(peer),record=previous&&previous.until>now?previous:{count:0,until:now+15*60000};if(record.count>=8){response.writeHead(429);response.end(loginHTML(returnTo,'Слишком много попыток. Попробуйте через 15 минут.'));return;}
    if(attempts.size>5000)attempts.clear();record.count++;attempts.set(peer,record);const fields=new URLSearchParams((await bodyOf(request,4096)).toString()),password=fields.get('password')||'',target=safePath(fields.get('return_to')||'/');
    if(!verifyPassword(password,config.PLANNER_PASSWORD_HASH)){response.writeHead(401);response.end(loginHTML(target,'Неверный пароль'));return;}
    attempts.delete(peer);response.writeHead(303,{Location:target,'Set-Cookie':sessionCookie()});response.end();return;
   }
   if(method==='GET'&&(url.pathname.startsWith('/_next/static/')||/^\/excalidraw\/fonts\/.+\.woff2$/.test(url.pathname)||/^\/(icon-(180|192|512)\.png|favicon\.svg|manifest\.webmanifest|sw\.js|setup\/GoogleInbox\.gs)$/.test(url.pathname))){
    const pathname=decodeURIComponent(url.pathname),path=resolve(assets,'.'+pathname);if(!relative(assets,path).startsWith('..')&&path.startsWith(assets+sep)){try{if((await stat(path)).isFile()){const types={'.js':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.gs':'text/plain; charset=utf-8'},extension=path.slice(path.lastIndexOf('.'));response.setHeader('Content-Type',types[extension]||'application/octet-stream');response.setHeader('Cache-Control',url.pathname.startsWith('/_next/static/')?'public, max-age=31536000, immutable':url.pathname==='/sw.js'?'no-cache':'public, max-age=3600');response.end(await readFile(path));return;}}catch{}}
   }
   const inbound=url.pathname==='/api/google/inbound'&&method==='POST';const assistant=url.pathname.startsWith('/api/assistant/')&&!!config.PLANNER_ASSISTANT_API_KEY&&request.headers.authorization==='Bearer '+config.PLANNER_ASSISTANT_API_KEY;if(!inbound&&!assistant&&!authenticated(request)){if(url.pathname.startsWith('/api/')){response.writeHead(401,{'Content-Type':'application/json'});response.end(JSON.stringify({error:'Войдите в приложение. Правки остаются на устройстве.'}));}else{response.writeHead(303,{Location:'/login?return_to='+encodeURIComponent(safePath(url.pathname+url.search))});response.end();}return;}
   if(url.pathname==='/api/settings/integrations'){
    response.setHeader('Content-Type','application/json; charset=utf-8');
    if(method!=='GET'){response.writeHead(405);response.end(JSON.stringify({error:'Метод не поддерживается.'}));return;}
    response.end(JSON.stringify({telegramConfigured:!!(config.PLANNER_TELEGRAM_BOT_TOKEN&&config.PLANNER_TELEGRAM_CHAT_ID),assistantConfigured:!!config.PLANNER_ASSISTANT_API_KEY,pushProvisioned:!!(config.PLANNER_VAPID_PUBLIC_KEY&&config.PLANNER_VAPID_PRIVATE_KEY),googleInboxProvisioned:!!(config.GOOGLE_INBOX_SHEET_ID&&config.GOOGLE_INBOX_SECRET)}));return;
   }
   if(url.pathname==='/api/settings/alfa'||url.pathname==='/api/settings/alfa/check'){
    const check=url.pathname.endsWith('/check');
    response.setHeader('Content-Type','application/json; charset=utf-8');
    if(!(check?method==='POST':['GET','PUT','DELETE'].includes(method))){response.writeHead(405);response.end(JSON.stringify({error:'Метод не поддерживается.'}));return;}
    if(method!=='GET'&&request.headers.origin!==publicURL.origin){response.writeHead(403);response.end(JSON.stringify({error:'Изменения доступны только из приложения.'}));return;}
    try{
      const result=method==='GET'?await alfaSettings.status():method==='DELETE'?await alfaSettings.remove():await (async()=>{let input;try{input=JSON.parse((await bodyOf(request,45000)).toString('utf8'));}catch(e){if(e.status)throw e;throw Object.assign(new Error('Проверьте поля формы.'),{status:400});}return check?alfaSettings.check(input):alfaSettings.save(input);})();
      response.end(JSON.stringify(result));
    }catch(error){response.writeHead(error.status||500);response.end(JSON.stringify({error:error.status?error.message:'Не удалось изменить настройку.'}));}return;
   }
   if(url.pathname==='/api/finance'){
    response.setHeader('Content-Type','application/json; charset=utf-8');
    if(method!=='GET'&&method!=='POST'){response.writeHead(405);response.end(JSON.stringify({error:'Метод не поддерживается.'}));return;}
    if(method==='POST'&&request.headers.origin!==publicURL.origin){response.writeHead(403);response.end(JSON.stringify({error:'Изменения доступны только из приложения.'}));return;}
    try{const data=method==='GET'?await finance.read(owner):await finance.mutate(owner,JSON.parse((await bodyOf(request,50000)).toString('utf8')));response.end(JSON.stringify(data));}
    catch(error){response.statusCode=error.status||400;response.end(JSON.stringify({error:error.status?error.message:'Не удалось обработать финансовые данные. Проверьте поля.'}));}return;
   }
   const headers=new Headers();for(const [name,value]of Object.entries(request.headers))if(value&&!name.startsWith('oai-')&&!['host','cookie','content-length','connection','transfer-encoding'].includes(name))headers.set(name,Array.isArray(value)?value.join(','):value);
   if(!inbound){headers.set('oai-authenticated-user-id',owner);headers.set('oai-authenticated-user-email',config.PLANNER_OWNER_EMAIL||'planner@localhost');headers.set('oai-authenticated-user-full-name',encodeURIComponent('Моё пространство'));headers.set('oai-authenticated-user-full-name-encoding','percent-encoded-utf-8');}
   const body=method==='GET'||method==='HEAD'?undefined:await bodyOf(request,inbound?650000:22*1024*1024),result=await mf.dispatchFetch(new URL(url.pathname+url.search,publicURL).href,{method,headers,body});response.statusCode=result.status;for(const [name,value] of result.headers)if(!['transfer-encoding','connection','set-cookie'].includes(name))response.setHeader(name,value);response.end(Buffer.from(await result.arrayBuffer()));
  }catch(error){response.writeHead(error.status||500,{'Content-Type':'application/json'});response.end(JSON.stringify({error:'Не удалось выполнить запрос.'}));console.error('Planner gateway:',error.name||'Error');}
 });
 let timer=null,ticking=false;
 async function tick(){if(ticking)return;ticking=true;try{const timestamp=Date.now(),nonce=crypto.randomUUID(),payload='{"action":"tick"}',signature=createHmac('sha256',config.PLANNER_BRIDGE_KEY).update(timestamp+'\n'+nonce+'\n'+payload).digest('base64url'),result=await mf.dispatchFetch(new URL('/api/reminders/tick',publicURL).href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({timestamp,nonce,payload,signature})});if(result.status!==200)console.error('Planner reminder check failed:',result.status);}catch(error){console.error('Planner reminder check:',error.name||'Error');}finally{ticking=false;}}
 if(options.scheduler!==false){timer=setInterval(()=>void tick(),60000);timer.unref();void tick();}
 return {server,mf,tick,async close(){if(timer)clearInterval(timer);if(server.listening)await new Promise(resolve=>server.close(resolve));await mf.dispose();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const app=await createPlannerServer();app.server.listen(Number(process.env.PORT||3180),process.env.BIND_HOST||'127.0.0.1',()=>console.log('Planner server ready on port '+(process.env.PORT||3180)));const stop=async()=>{await app.close();process.exit(0);};process.on('SIGTERM',stop);process.on('SIGINT',stop);}
