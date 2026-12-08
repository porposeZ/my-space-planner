import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,scryptSync,createHmac} from 'node:crypto';
import {createPlannerServer} from '../self-hosted/server.mjs';
const stateDir=await mkdtemp(join(tmpdir(),'planner-host-test-')),password=randomBytes(20).toString('hex'),salt='test-salt';
const config={PLANNER_SITE_URL:'http://127.0.0.1',PLANNER_PASSWORD_HASH:'scrypt:'+salt+':'+scryptSync(password,salt,32).toString('base64url'),PLANNER_SESSION_KEY:randomBytes(32).toString('base64url'),PLANNER_OWNER_ID:'self-host-test'};
let app,base,cookie,count=0;const check=(label,condition)=>{assert.ok(condition,label);count++;};
async function start(){app=await createPlannerServer({stateDir,config,allowHTTP:true,scheduler:false});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;}
const request=(path,init={})=>fetch(base+path,{redirect:'manual',...init});
const ownerHeaders=()=>({Cookie:cookie,Origin:config.PLANNER_SITE_URL,'Content-Type':'application/json'});
try{
 await start();check('health',(await request('/healthz')).status===200);check('private app',(await request('/')).status===303);check('headers cannot forge identity',(await request('/api/entries',{headers:{'oai-authenticated-user-id':'self-host-test'}})).status===401);
 check('CSRF login',(await request('/login',{method:'POST',body:'password=x',headers:{Origin:'https://attacker.test'}})).status===403);
 const login=await request('/login',{method:'POST',headers:{Origin:config.PLANNER_SITE_URL,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password})});cookie=login.headers.get('set-cookie').split(';')[0];check('owner login',login.status===303);
 const html=await request('/',{headers:{Cookie:cookie}});check('compiled app rendered',html.status===200&&(await html.text()).includes('Моё пространство'));

 const first=await request('/api/entries',{headers:ownerHeaders()});check('empty planner without integrations',first.status===200&&(await first.json()).entries.length===0);
 let get=await request('/api/google',{headers:ownerHeaders()});check('Google disconnected',get.status===200&&(await get.json()).connection===null);
 const invalid=await request('/api/google',{method:'POST',headers:ownerHeaders(),body:JSON.stringify({action:'connect',url:'invalid'})});check('invalid Google URL',invalid.status===400);
 const db=await app.mf.getD1Database('DB');
 await db.prepare('INSERT INTO integrations (user_id,url,checked_at) VALUES (?,?,?)').bind(config.PLANNER_OWNER_ID,'https://script.google.com/macros/s/FictionalOfflineFixture/exec',Date.now()).run();
 get=await request('/api/google',{headers:ownerHeaders()});check('stored synthetic configuration visible',get.status===200&&Object.keys((await get.json()).connection).join(',')==='checkedAt');
 const removal=await request('/api/google',{method:'DELETE',headers:ownerHeaders()});check('Google disconnect',removal.status===200);
 get=await request('/api/google',{headers:ownerHeaders()});check('Google cleared',get.status===200&&(await get.json()).connection===null);
 const integrations=await request('/api/settings/integrations',{headers:ownerHeaders()});check('no-provider status',integrations.status===200&&Object.values(await integrations.json()).every(x=>x===false));
 check('status protected',(await request('/api/settings/integrations')).status===401);
 check('status read only',(await request('/api/settings/integrations',{method:'POST',headers:ownerHeaders(),body:'{}'})).status===405);
 console.log('PASS: '+count+' no-provider and offline Google assertions');
}finally{if(app){app.server.closeAllConnections();await app.close()}await rm(stateDir,{recursive:true,force:true});}
