import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const credentials=await import('../self-hosted/alfa-private-files.mjs').catch(()=>null);
assert.ok(credentials,'private-file safety module is not implemented');
const sandbox=await import('../self-hosted/alfa-sandbox-client.mjs').catch(()=>null);
assert.ok(sandbox,'isolated sandbox client is not implemented');
const dir=await mkdtemp(join(tmpdir(),'alfa-sandbox-fixture-'));let count=0;
const check=(label,value)=>{assert.ok(value,label);count++;};
try{
 const path=join(dir,'test-secret');await writeFile(path,'fixture-only',{mode:0o600});
 check('private file readable without leaking value to report',(await credentials.readPrivateFile(path,{checkWindowsAcl:async()=>true})).length===12);
 if(process.platform!=='win32'){await chmod(path,0o644);await assert.rejects(()=>credentials.readPrivateFile(path),/file_permissions/);count++;await chmod(path,0o600);}
 await assert.rejects(()=>credentials.readPrivateFile(path,{platform:'win32',checkWindowsAcl:async()=>false}),/file_permissions/);count++;
 await assert.rejects(()=>credentials.readPrivateFile('relative.key'),/file_path/);count++;
 const account='00000000000000000000',config={environment:'sandbox',accountNumber:account,statementDate:'2026-10-21',clientId:'00000000-0000-4000-8000-000000000000',redirectUri:sandbox.SANDBOX_CALLBACK};
 const report=await sandbox.probeSandbox(config,'fixture-token-not-real',{request:async path=>path.endsWith('/summary')?{closingBalance:{amount:10,currencyName:'RUR'}}:{transactions:[],_links:[]}});
 check('sandbox report never claims real connection',report.environment==='sandbox'&&report.realBankConnected===false);
 check('report excludes token, account, amounts and transaction payloads',!JSON.stringify(report).includes('fixture-token')&&!JSON.stringify(report).includes(account)&&!('balance'in report));
 await assert.rejects(()=>sandbox.probeSandbox({...config,environment:'production'},'fixture',{request:()=>assert.fail('must not call out')}),/sandbox_only/);count++;
 const auth=sandbox.makeAuthorization(config);const url=new URL(auth.url);
 check('auth scopes exclude payments',url.searchParams.get('scope')==='openid transactions'&&url.origin==='https://id-sandbox.alfabank.ru');
 check('real loopback callback, not the production root',url.searchParams.get('redirect_uri')===sandbox.SANDBOX_CALLBACK);
 assert.throws(()=>sandbox.makeAuthorization({...config,redirectUri:'https://example.invalid/'}),/callback/);count++;
 const query={accountNumber:account,statementDate:config.statementDate,page:1};
 const spec=sandbox.sandboxRequestSpec(config,{path:sandbox.SANDBOX_PATHS[0],query,token:'fixture-only'});
 check('GET target is fixed to sandbox',spec.url.origin==='https://sandbox.alfabank.ru'&&spec.method==='GET'&&spec.headers.Authorization==='Bearer fixture-only');
 for(const path of ['/api/jp/v1/payments','https://baas.alfabank.ru/api/jp/v1/statement/transactions','/oidc/authorize']){assert.throws(()=>sandbox.sandboxRequestSpec(config,{path,query,token:'fixture'}),/method_not_allowed/);count++;}
 assert.throws(()=>sandbox.sandboxRequestSpec(config,{path:sandbox.SANDBOX_PATHS[0],query:{...query,accountNumber:'00000000000000000000'},token:'fixture'}),/sandbox_query/);count++;
 assert.throws(()=>sandbox.sandboxRequestSpec(config,{path:sandbox.SANDBOX_PATHS[0],query,token:'fixture\r\nheader'}),/credential_format/);count++;
 const form=sandbox.sandboxRequestSpec(config,{path:'/oidc/token',code:'fixture-code',clientSecret:'fixture+&%=secret'});
 check('token exchange encodes special characters',form.url.origin==='https://sandbox.alfabank.ru'&&form.method==='POST'&&new URLSearchParams(form.body).get('client_secret')==='fixture+&%=secret');
 const local=await import('../self-hosted/alfa-sandbox-local.mjs').catch(()=>null);
 assert.ok(local,'safe local callback and hidden input module is not implemented');
 const gate=local.createCallbackGate(auth.state);
 assert.throws(()=>gate('/alfa/sandbox/callback?state=wrong&code=fixture'),/oauth_state/);count++;
 check('callback only accepts exact local route',(()=>{try{gate('/other?state='+auth.state+'&code=fixture');return false;}catch(e){return e.message==='oauth_callback';}})());
 check('valid code accepted once',gate('/alfa/sandbox/callback?state='+auth.state+'&code=fixture')==='fixture');
 assert.throws(()=>gate('/alfa/sandbox/callback?state='+auth.state+'&code=fixture'),/oauth_consumed/);count++;
 await assert.rejects(()=>local.hiddenPrompt('never printed',{input:{isTTY:false},output:{isTTY:false}}),/interactive_terminal_required/);count++;
 console.log('PASS '+count+' sandbox boundaries and private file checks');
}finally{await rm(dir,{recursive:true,force:true});}
