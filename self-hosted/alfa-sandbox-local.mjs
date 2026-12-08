import {createInterface} from 'node:readline';
import {Writable} from 'node:stream';
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {SANDBOX_CALLBACK} from './alfa-sandbox-client.mjs';

// No argv/env secrets, shell history, terminal echo, or assistant tool input.
// https://nodejs.org/docs/latest-v24.x/api/readline.html#readlinecreateinterfaceoptions
export async function hiddenPrompt(label,{input=process.stdin,output=process.stdout}={}){
 if(!input.isTTY||!output.isTTY)throw new Error('interactive_terminal_required');
 const muted=new Writable({write(_chunk,_encoding,done){done();}});
 const reader=createInterface({input,output:muted,terminal:true,historySize:0});
 output.write(label);
 try{return await new Promise((resolve,reject)=>{
  reader.once('SIGINT',()=>reject(new Error('cancelled')));
  reader.once('close',()=>reject(new Error('cancelled')));
  reader.question('',value=>resolve(value));
 });}finally{reader.close();muted.end();output.write('\n');}
}
export function createCallbackGate(expectedState){
 if(typeof expectedState!=='string'||!/^[\w-]{43}$/.test(expectedState))throw new Error('oauth_state');
 let consumed=false;
 return requestUrl=>{
  if(consumed)throw new Error('oauth_consumed');
  if(typeof requestUrl!=='string'||requestUrl.length>18000||!requestUrl.startsWith('/'))throw new Error('oauth_callback');
  const url=new URL(requestUrl,SANDBOX_CALLBACK),callback=new URL(SANDBOX_CALLBACK);
  if(url.origin!==callback.origin||url.pathname!==callback.pathname)throw new Error('oauth_callback');
  const states=url.searchParams.getAll('state'),state=states[0]||'';
  if(states.length!==1||Buffer.byteLength(state)!==Buffer.byteLength(expectedState)||!timingSafeEqual(Buffer.from(state),Buffer.from(expectedState)))throw new Error('oauth_state');
  const codes=url.searchParams.getAll('code');
  if(url.searchParams.has('error')){consumed=true;throw new Error('oauth_denied');}
  if(codes.length!==1||codes[0].length<1||codes[0].length>4096||/[^\x21-\x7e]/.test(codes[0]))throw new Error('oauth_callback');
  consumed=true;return codes[0];
 };
}
// Explicitly started by --authorize only; never listens on the VPS/public interface.
export async function listenSandboxCallback(state,{timeoutMs=300000}={}){
 const gate=createCallbackGate(state);let resolveCode,rejectCode,timer,attempts=0;
 const code=new Promise((resolve,reject)=>{resolveCode=resolve;rejectCode=reject;});
 // Attach immediately: a timeout/early browser failure must not create an unhandled rejection.
 code.catch(()=>{});
 const server=createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},(request,response)=>{
  response.setHeader('Cache-Control','no-store');response.setHeader('Pragma','no-cache');
  response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Content-Type-Options','nosniff');
  response.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
  response.setHeader('Content-Type','text/plain; charset=utf-8');
  try{
   if(++attempts>32)throw new Error('oauth_attempts');
   if(request.method!=='GET'||request.headers.host!=='localhost:53183')throw new Error('oauth_callback');
   const value=gate(request.url);response.end('Авторизация получена. Вернитесь в локальный терминал.');resolveCode(value);close();
  }catch(e){response.statusCode=400;response.end('Запрос не принят. Секреты не сохранены.');if(['oauth_denied','oauth_attempts'].includes(e.message)){rejectCode(new Error(e.message));close();}}
 });
 function close(){clearTimeout(timer);server.close();server.closeIdleConnections();}
 await new Promise((resolve,reject)=>{server.once('error',()=>reject(new Error('callback_port_unavailable')));server.listen(53183,'127.0.0.1',resolve);});
 timer=setTimeout(()=>{rejectCode(new Error('oauth_timeout'));close();},timeoutMs);
 return {code,close};
}
