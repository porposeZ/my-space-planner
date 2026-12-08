// Standalone Node-only sandbox tooling. Never imported by the application server.
import https from 'node:https';
import {rootCertificates,createSecureContext} from 'node:tls';
import {randomBytes,X509Certificate,createPrivateKey} from 'node:crypto';
import {readPrivateFile} from './alfa-private-files.mjs';
import {fetchAlfaSnapshot} from './alfa-readonly.mjs';
import {validDay} from '../lib/finance-core.mjs';

export const SANDBOX_CALLBACK='http://localhost:53183/alfa/sandbox/callback';
export const SANDBOX_PATHS=Object.freeze(['/api/jp/v1/statement/transactions','/api/jp/v1/statement/summary']);
const accounts=new Set(['40702810102300000001','40702810402300000002','40702810002300000003']);
function validate(config){
 if(config?.environment!=='sandbox')throw new Error('sandbox_only');
 if(!accounts.has(config.accountNumber)||!validDay(config.statementDate))throw new Error('sandbox_configuration');
 if(typeof config.clientId!=='string'||!/^[a-f\d-]{36}$/i.test(config.clientId))throw new Error('sandbox_configuration');
 if(config.redirectUri!==SANDBOX_CALLBACK)throw new Error('callback_not_registered_locally');
 if('apiKey'in config||'clientSecret'in config||'accessToken'in config)throw new Error('secret_in_configuration');
}
function credential(value){if(typeof value!=='string'||value.length<1||value.length>16384||/[^\x21-\x7e]/.test(value))throw new Error('credential_format');return value;}
export function makeAuthorization(config){
 validate(config);const state=randomBytes(32).toString('base64url');
 const url=new URL('https://id-sandbox.alfabank.ru/oidc/authorize');
 for(const [key,value]of Object.entries({response_type:'code',client_id:config.clientId,redirect_uri:SANDBOX_CALLBACK,scope:'openid transactions',state}))url.searchParams.set(key,value);
 return {url:url.href,state};
}
// Fixed hosts, methods and paths: neither config nor bank pagination may change them.
export function sandboxRequestSpec(config,{path,query={},token,code,clientSecret}={}){
 validate(config);const url=new URL('https://sandbox.alfabank.ru');
 if(path==='/oidc/token'){
  url.pathname=path;const body=new URLSearchParams({grant_type:'authorization_code',code:credential(code),client_id:config.clientId,client_secret:credential(clientSecret),redirect_uri:SANDBOX_CALLBACK}).toString();
  return {url,method:'POST',body,headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body)}};
 }
 if(!SANDBOX_PATHS.includes(path))throw new Error('method_not_allowed');
 if(query.accountNumber!==config.accountNumber||query.statementDate!==config.statementDate||Object.keys(query).some(key=>!['accountNumber','statementDate','page'].includes(key)))throw new Error('sandbox_query');
 if(query.page!==undefined&&(!Number.isInteger(query.page)||query.page<1||query.page>10000))throw new Error('sandbox_query');
 url.pathname=path;for(const [key,value]of Object.entries(query))url.searchParams.set(key,String(value));
 return {url,method:'GET',headers:{Accept:'application/json',Authorization:'Bearer '+credential(token)}};
}
export async function loadSandboxConfig(path,{read=readPrivateFile}={}){
 let config;try{config=JSON.parse((await read(path)).toString('utf8'));}catch(e){throw new Error(['file_path','file_permissions'].includes(e.message)?e.message:'sandbox_configuration');}
 validate(config);
 const allowed=new Set(['environment','clientId','accountNumber','statementDate','redirectUri','certFile','keyFile','caFiles','certChainFiles','keyPassphraseFile']);
 if(Object.keys(config).some(key=>!allowed.has(key))||!Array.isArray(config.caFiles)||config.caFiles.length>8||config.certChainFiles!==undefined&&(!Array.isArray(config.certChainFiles)||config.certChainFiles.length>4))throw new Error('sandbox_configuration');
 const certBytes=await read(config.certFile),key=await read(config.keyFile);
 const passphrase=config.keyPassphraseFile?(await read(config.keyPassphraseFile)).toString('utf8').replace(/\r?\n$/,''):undefined;
 try{
  const certificate=new X509Certificate(certBytes),privateKey=createPrivateKey({key,passphrase});
  if(Date.parse(certificate.validFrom)>Date.now()||Date.parse(certificate.validTo)<=Date.now())throw new Error();
  if(!certificate.checkPrivateKey(privateKey))throw new Error();
  const ca=[...rootCertificates];for(const file of config.caFiles)ca.push(new X509Certificate(await read(file)).toString());
  const chain=[certificate.toString()];for(const file of config.certChainFiles||[])chain.push(new X509Certificate(await read(file)).toString());
  const tls={cert:chain.join('\n'),key,passphrase,ca,minVersion:'TLSv1.2',rejectUnauthorized:true};
  createSecureContext(tls);return {...config,tls};
 }catch(e){if(['file_path','file_permissions'].includes(e.message))throw e;throw new Error('tls_configuration');}
}
// https.request TLS options: https://nodejs.org/docs/latest-v24.x/api/https.html#httpsrequesturl-options-callback
export function sandboxTransport(config){return async options=>{
 const spec=sandboxRequestSpec(config,options);if(!config.tls)throw new Error('tls_configuration');
 return new Promise((resolve,reject)=>{
  const request=https.request(spec.url,{...config.tls,method:spec.method,headers:spec.headers,timeout:20000,rejectUnauthorized:true,minVersion:'TLSv1.2'},response=>{
   if(response.statusCode!==200){response.resume();reject(new Error('sandbox_http_'+Number(response.statusCode)));return;}
   let size=0;const chunks=[];response.on('data',chunk=>{size+=chunk.length;if(size>8*1024*1024){request.destroy();reject(new Error('response_too_large'));}else chunks.push(chunk);});
   response.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new Error('sandbox_response_format'));}});
   response.on('error',()=>reject(new Error('sandbox_network')));
  });
  const timer=setTimeout(()=>{request.destroy();reject(new Error('sandbox_timeout'));},25000);
  request.on('close',()=>clearTimeout(timer));request.on('timeout',()=>{request.destroy();reject(new Error('sandbox_timeout'));});
  request.on('error',()=>reject(new Error('sandbox_network')));request.end(spec.body);
 });
};}
export async function exchangeSandboxCode(config,code,clientSecret,{send=sandboxTransport(config)}={}){
 validate(config);const result=await send({path:'/oidc/token',code,clientSecret});
 if(result?.token_type?.toLowerCase()!=='bearer')throw new Error('sandbox_token_format');
 return credential(result.access_token); // refresh/id tokens are deliberately not retained or printed.
}
export async function probeSandbox(config,token,{request}={}){
 validate(config);credential(token);const send=sandboxTransport(config);
 const snapshot=await fetchAlfaSnapshot(config,{from:config.statementDate,to:config.statementDate,request:request||((path,query)=>send({path,query,token}))});
 return {environment:'sandbox',realBankConnected:false,statementDate:config.statementDate,verifiedMethods:[...SANDBOX_PATHS],transactionCount:snapshot.transactions.length};
}
