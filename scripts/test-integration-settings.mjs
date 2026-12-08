import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,scryptSync} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createPlannerServer} from '../self-hosted/server.mjs';
import {alfaTransport} from '../self-hosted/alfa-readonly.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-integration-settings-'));
const stateDir=join(root,'state');
const password=randomBytes(24).toString('hex'),salt='synthetic-local-test';
const config={PLANNER_SITE_URL:'http://127.0.0.1',PLANNER_OWNER_ID:'settings-test',PLANNER_SESSION_KEY:randomBytes(32).toString('base64url'),PLANNER_PASSWORD_HASH:'scrypt:'+salt+':'+scryptSync(password,salt,32).toString('base64url')};
const accountNumber='00000000000000000017',apiKey='synthetic-local-key';
let app, base, cookie, checks=0;
function check(condition,description){assert.ok(condition,description);checks++;}
async function stop(){if(app){app.server.closeAllConnections();await app.close();app=null;}}
async function start(){
 app=await createPlannerServer({stateDir,config,allowHTTP:true,scheduler:false});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 base='http://127.0.0.1:'+app.server.address().port;
 const login=await fetch(base+'/login',{method:'POST',redirect:'manual',headers:{Origin:config.PLANNER_SITE_URL,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password})});
 check(login.status===303,'owner login');cookie=login.headers.get('set-cookie').split(';')[0];
}
async function send(method='GET',input,extra={}){
 const {suffix='',...headers}=extra;
 const response=await fetch(base+'/api/settings/alfa'+suffix,{method,headers:{Cookie:cookie,Origin:config.PLANNER_SITE_URL,'Content-Type':'application/json',...headers},body:input===undefined?undefined:JSON.stringify(input),signal:AbortSignal.timeout(5000)});
 const raw=await response.text();check(!raw.includes(apiKey)&&!raw.includes(accountNumber)&&!raw.includes('PRIVATE KEY'),'never echo secrets');
 return {status:response.status,data:JSON.parse(raw)};
}
try {
 const key=join(root,'key.pem'), cert=join(root,'certificate.pem'), other=join(root,'different.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','2','-subj','/CN=Fictional-Offline-Test'],{stdio:'ignore'});
 execFileSync('openssl',['genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:2048','-out',other],{stdio:'ignore'});
 const input={accountNumber,apiKey,key:await readFile(key,'utf8'),cert:await readFile(cert,'utf8')};
 await start();
 check((await send()).data.state==='disconnected','fresh settings disconnected');
 check((await send('GET',undefined,{Cookie:''})).status===401,'anonymous denied');
 check((await send('PUT',input,{Origin:'https://wrong.invalid'})).status===403,'cross-origin update denied');
 check((await send('PATCH',input)).status===405,'unsupported method denied');
 check((await send('POST',{...input,key:await readFile(other,'utf8')},{suffix:'/check'})).status===400,'unmatched cert and key rejected');
 check((await send('POST',{...input,origin:'https://wrong.invalid'},{suffix:'/check'})).status===400,'custom host rejected');
 const sanity=await send('POST',input,{suffix:'/check'});
 check(sanity.status===200&&sanity.data.valid&&!sanity.data.bankContacted,'local validation only');
 check((await send()).data.state==='disconnected','test does not persist');
 check((await send('PUT',input)).data.accountLast4==='0017','configured and masked');
 const envelope=await readFile(join(stateDir,'alfa-settings.v1'));
 check(!envelope.includes(Buffer.from(apiKey))&&!envelope.includes(Buffer.from(accountNumber)),'encrypted data file');
 await stop();await start();
 check((await send()).data.accountLast4==='0017','settings persist across restart');
 check((await send('PUT',{...input,accountNumber:'00000000000000000019'})).data.accountLast4==='0019','settings can be replaced');
 check((await send('DELETE')).data.state==='disconnected','settings removable');
 await stop();await start();check((await send()).data.state==='disconnected','disconnected after restart');
 await assert.rejects(alfaTransport({})('/api/not-an-allowed-read',{}),{code:'method_not_allowed'});
 checks++;
 console.log('PASS: '+checks+' offline owner/auth, Alfa TLS validation, redaction, write denial, and persistence checks');
}finally{await stop();await rm(root,{recursive:true,force:true});}
