import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,scryptSync,createHmac} from 'node:crypto';
import {createPlannerServer} from '../self-hosted/server.mjs';
const stateDir=await mkdtemp(join(tmpdir(),'planner-host-test-')),password=randomBytes(20).toString('hex'),salt='test-salt';
const config={PLANNER_SITE_URL:'http://127.0.0.1',PLANNER_PASSWORD_HASH:'scrypt:'+salt+':'+scryptSync(password,salt,32).toString('base64url'),PLANNER_SESSION_KEY:randomBytes(32).toString('base64url'),PLANNER_OWNER_ID:'self-host-test',GOOGLE_INBOX_SECRET:randomBytes(32).toString('base64url'),GOOGLE_INBOX_SHEET_ID:'portfolio-test-spreadsheet-id'};
let app,base,cookie,count=0;const check=(label,condition)=>{assert.ok(condition,label);count++;};
async function start(){app=await createPlannerServer({stateDir,config,allowHTTP:true,scheduler:false});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+app.server.address().port;}
const request=(path,init={})=>fetch(base+path,{redirect:'manual',...init});
const ownerHeaders=()=>({Cookie:cookie,Origin:config.PLANNER_SITE_URL,'Content-Type':'application/json'});
try{
 await start();check('health',(await request('/healthz')).status===200);check('private app',(await request('/')).status===303);check('headers cannot forge identity',(await request('/api/entries',{headers:{'oai-authenticated-user-id':'self-host-test'}})).status===401);
 check('CSRF login',(await request('/login',{method:'POST',body:'password=x',headers:{Origin:'https://attacker.test'}})).status===403);
 const login=await request('/login',{method:'POST',headers:{Origin:config.PLANNER_SITE_URL,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password})});cookie=login.headers.get('set-cookie').split(';')[0];check('owner login',login.status===303);
 const html=await request('/',{headers:{Cookie:cookie}});check('compiled app rendered',html.status===200&&(await html.text()).includes('Моё пространство'));
 check('finance requires login',(await request('/api/finance')).status===401);
 check('finance forged identity rejected',(await request('/api/finance',{headers:{'oai-authenticated-user-id':'self-host-test'}})).status===401);
 check('finance CSRF rejected',(await request('/api/finance',{method:'POST',headers:{Cookie:cookie,Origin:'https://evil.test','Content-Type':'application/json'},body:'{}'})).status===403);
 const fin=await request('/api/finance',{headers:ownerHeaders()}),finance=await fin.json();check('finance private no-store',fin.headers.get('cache-control').includes('no-store')&&finance.revision===0&&!finance.bankConfigured&&finance.budget.daily===null);
 const balance=await request('/api/finance',{method:'POST',headers:ownerHeaders(),body:JSON.stringify({revision:0,operationId:crypto.randomUUID(),command:{action:'balance',amount:500000}})});check('finance balance saved through auth gateway',balance.status===200);
 const timestamp=Date.now(),nonce=crypto.randomUUID(),payload=JSON.stringify({spreadsheetId:config.GOOGLE_INBOX_SHEET_ID,sheetName:'Входящие',sheetId:428565953,rows:[{id:'71aa555f-3c6b-4382-bf2d-09bdbd516c74',title:'ТЕСТ: проверка импорта',content:'Исходная информация из таблицы'}]}),signature=createHmac('sha256',config.GOOGLE_INBOX_SECRET).update(timestamp+'\n'+nonce+'\n'+payload).digest('base64url');
 const imported=await request('/api/google/inbound',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({timestamp,nonce,payload,signature})});check('compiled importer accepts source',(await imported.json()).results[0].status==='created');
 let data=await (await request('/api/entries',{headers:ownerHeaders()})).json();const task=data.entries.find(e=>e.kind==='task');check('owner sees incoming item',task.data.incoming.rowId==='71aa555f-3c6b-4382-bf2d-09bdbd516c74');
 const form=new FormData();form.set('taskId',task.id);form.set('file',new File(['persistent-file-test'],'test.txt',{type:'text/plain'}));const uploaded=await request('/api/files',{method:'POST',headers:{Cookie:cookie,Origin:config.PLANNER_SITE_URL},body:form});check('attachment uploaded',uploaded.status===200);const attachment=(await uploaded.json()).entry;
 check('config protected',(await request('/api/google/source',{method:'POST',headers:{'Content-Type':'application/json'}})).status===401);check('config CSRF',(await request('/api/google/source',{method:'POST',headers:{Cookie:cookie,Origin:'https://attacker.test','Content-Type':'application/json'}})).status===403);
 await app.close();app=null;await start();data=await (await request('/api/entries',{headers:ownerHeaders()})).json();check('database persists restart',data.entries.some(e=>e.id===task.id));const download=await request('/api/files/'+attachment.id,{headers:{Cookie:cookie}});check('files persist restart',download.status===200&&(await download.text())==='persistent-file-test');
 check('logout',(await request('/signout-with-chatgpt',{headers:{Cookie:cookie}})).headers.get('set-cookie').includes('Max-Age=0'));console.log('PASS: '+count+' self-hosted checks — login, isolation, CSRF, compiled import, persistent database and files');
}finally{if(app)await app.close();await rm(stateDir,{recursive:true,force:true});}
