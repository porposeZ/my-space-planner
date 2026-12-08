import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHmac,randomBytes,scryptSync} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createPlannerServer} from '../self-hosted/server.mjs';
const require=createRequire(import.meta.url);
const mfEntry=createRequire(require.resolve('wrangler/package.json')).resolve('miniflare');
const {MockAgent}=createRequire(mfEntry)('undici');
const mock=new MockAgent();mock.disableNetConnect();
const sheets=mock.get('https://script.google.com');
const one='https://script.google.com/macros/s/Fixture_One/exec';
const two='https://script.google.com/macros/s/Fixture_Two/exec';
const bad='https://script.google.com/macros/s/Fixture_Rejected/exec';
const stateDir=await mkdtemp(join(tmpdir(),'planner-google-settings-'));
const pw=randomBytes(20).toString('hex'),salt='local-mock-only';
const config={PLANNER_SITE_URL:'http://127.0.0.1',PLANNER_OWNER_ID:'google-test',PLANNER_SESSION_KEY:randomBytes(32).toString('base64url'),PLANNER_PASSWORD_HASH:'scrypt:'+salt+':'+scryptSync(pw,salt,32).toString('base64url'),PLANNER_BRIDGE_KEY:randomBytes(32).toString('base64url')};
function stub(url,result){
 sheets.intercept({method:'POST',path:new URL(url).pathname}).reply(200,async({body})=>{
  const payload=JSON.parse(await new Response(body).text()), signed=createHmac('sha256',config.PLANNER_BRIDGE_KEY).update(payload.timestamp+'\n'+payload.nonce+'\n'+payload.payload).digest('base64url');
  assert.deepEqual(JSON.parse(payload.payload),{action:'ping'});assert.equal(payload.signature,signed);
  return JSON.stringify(result);
 },{headers:{'Content-Type':'application/json'}});
}
let app;
try{
 app=await createPlannerServer({stateDir,config,allowHTTP:true,scheduler:false,fetchMock:mock});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+app.server.address().port;
 const login=await fetch(base+'/login',{method:'POST',redirect:'manual',headers:{Origin:config.PLANNER_SITE_URL,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:pw})});
 const headers={Cookie:login.headers.get('set-cookie').split(';')[0],Origin:config.PLANNER_SITE_URL,'Content-Type':'application/json'};
 async function get(method='GET',body){const r=await fetch(base+'/api/google',{method,headers,body:body&&JSON.stringify(body),signal:AbortSignal.timeout(5000)});const raw=await r.text();assert.ok(!raw.includes('Fixture_')&&!raw.includes(config.PLANNER_BRIDGE_KEY));return [r.status,JSON.parse(raw)];}
 const saved=()=>app.mf.getD1Database('DB').then(db=>db.prepare('SELECT url FROM integrations WHERE user_id=?').bind(config.PLANNER_OWNER_ID).first());
 stub(one,{ok:true,version:2,sheetIds:[]});assert.equal((await get('POST',{action:'connect',url:one}))[0],200);assert.equal((await saved()).url,one);
 stub(one,{ok:true,version:2});assert.equal((await get('POST',{action:'test'}))[0],200);
 stub(bad,{ok:false});assert.equal((await get('POST',{action:'connect',url:bad}))[0],400);assert.equal((await saved()).url,one);
 stub(two,{ok:true,version:2,sheetIds:[]});assert.equal((await get('POST',{action:'connect',url:two}))[0],200);assert.equal((await saved()).url,two);
 assert.deepEqual(Object.keys((await get())[1].connection),['checkedAt']);assert.equal((await get('DELETE'))[0],200);assert.equal(await saved(),null);
 mock.assertNoPendingInterceptors();
 console.log('PASS: Google signed mock connect, test, failed replacement preserving prior config, replacement, redaction, removal');
}finally{if(app){app.server.closeAllConnections();await app.close();}await mock.close();await rm(stateDir,{recursive:true,force:true});}
