// Node-only module. Never import this file into the frontend or pass credentials to the Worker.
import https from 'node:https';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {moneyMinor,validDay,financeDay,addDay} from '../lib/finance-core.mjs';
const root='https://baas.alfabank.ru';
const paths=new Set(['/api/jp/v1/statement/transactions','/api/jp/v1/statement/summary']);
export class AlfaError extends Error{constructor(code){super(code);this.code=code;}}
export async function loadAlfaConfig(path){
 if(!path)return null;
 try{const c=JSON.parse(await readFile(path,'utf8'));if(!c.enabled)return null;
  if(c.environment!=='production'||typeof c.apiKey!=='string'||c.apiKey.length<12||/[\r\n]/.test(c.apiKey)||!/^\d{20}$/.test(c.accountNumber)||!c.certFile||!c.keyFile)throw new Error();
  return {...c,cert:await readFile(c.certFile),key:await readFile(c.keyFile),ca:c.caFile?await readFile(c.caFile):undefined};
 }catch{throw new AlfaError('configuration');}
}
export function alfaTransport(config){return (path,query)=>new Promise((resolve,reject)=>{
 if(!paths.has(path))return reject(new AlfaError('method_not_allowed'));
 const url=new URL(path,root);for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
 const req=https.request(url,{method:'GET',cert:config.cert,key:config.key,ca:config.ca,rejectUnauthorized:true,timeout:20000,headers:{Authorization:'ApiKey '+config.apiKey,Accept:'application/json'}},res=>{
  if(res.statusCode!==200){res.resume();reject(new AlfaError(res.statusCode===401?'credentials':res.statusCode===403?'permissions':res.statusCode===429?'rate_limit':'upstream'));return;}
  const chunks=[];let length=0;res.on('data',chunk=>{length+=chunk.length;if(length>8*1024*1024){req.destroy();reject(new AlfaError('response_too_large'));}else chunks.push(chunk);});res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new AlfaError('format'));}});res.on('error',()=>reject(new AlfaError('network')));
 });req.on('timeout',()=>{req.destroy();reject(new AlfaError('timeout'));});req.on('error',()=>reject(new AlfaError('network')));req.end();
});}
export function normalizeAlfa(row,accountNumber,statementDay){
 const bankId=row.transactionId||row.uuid;if(typeof bankId!=='string'||!bankId||!['DEBIT','CREDIT'].includes(row.direction))throw new AlfaError('format');
 if(!['RUR','RUB'].includes(row.amount?.currencyName))throw new AlfaError('currency');
 const amount=moneyMinor(row.amount.amount);if(amount<=0)throw new AlfaError('format');
 const at=row.operationDate;if(typeof at!=='string'||Number.isNaN(Date.parse(at))||!validDay(statementDay))throw new AlfaError('format');
 const details=row.rurTransfer||{},debit=row.direction==='DEBIT',other=debit?details.payeeAccount:details.payerAccount;
 const selfTransfer=other===accountNumber; // Other own accounts need explicit review, never infer by name.
 const id='alfa:'+createHash('sha256').update(accountNumber+'\n'+bankId).digest('hex');
 return {id,source:'alfa',account:'Alfa •'+accountNumber.slice(-4),bankId:createHash('sha256').update(bankId).digest('hex'),at:new Date(at).toISOString(),day:statementDay,amount,kind:selfTransfer?'transfer':debit?'expense':'income',status:'posted',merchant:String((debit?details.payeeName:details.payerName)||'').slice(0,180),category:'Без категории',note:String(row.paymentPurpose||'').slice(0,2000),reviewed:selfTransfer||debit};
}
// The corporate statement exposes posted entries; it does not promise card holds or receipt items.
export async function fetchAlfaSnapshot(config,{from,to=financeDay(),request=alfaTransport(config)}={}){
 if(!validDay(from)||!validDay(to)||from>to||Date.parse(to)-Date.parse(from)>35*86400000)throw new AlfaError('range');
 const transactions=[];let requests=0;
 for(let day=from;day<=to;day=addDay(day,1)){
  let page=1;const seen=new Set();
  while(true){if(++requests>200)throw new AlfaError('pagination');const data=await request('/api/jp/v1/statement/transactions',{accountNumber:config.accountNumber,statementDate:day,page});
   if(!Array.isArray(data.transactions))throw new AlfaError('format');transactions.push(...data.transactions.map(row=>normalizeAlfa(row,config.accountNumber,day)));
   const next=data._links?.find(link=>link.rel==='next');if(!next)break;
   // Never follow a bank-provided host or path with our credentials. Read only the page number.
   const u=new URL(next.href,root+'/api/jp/v1/statement/transactions'),n=Number(u.searchParams.get('page'));
   if(!Number.isInteger(n)||n<1||n===page||seen.has(n))throw new AlfaError('pagination');seen.add(n);page=n;
  }
 }
 const summary=await request('/api/jp/v1/statement/summary',{accountNumber:config.accountNumber,statementDate:to});
 if(!['RUB','RUR'].includes(summary.closingBalance?.currencyName))throw new AlfaError('currency');
 const balance=moneyMinor(summary.closingBalance.amount);
 return {transactions,balance,day:to,accountLabel:'Alfa •'+config.accountNumber.slice(-4),scannedThrough:to};
}
export const alfaErrorText={configuration:'Подключение на сервере заполнено не полностью. Секреты в приложение не вводятся.',credentials:'Банк отклонил ключ доступа. Проверьте или перевыпустите его в банке.',permissions:'Нет прав на выписку или доступ с IP сервера. Проверьте настройки интеграции.',rate_limit:'Банк ограничил частоту запросов. Попробуйте позднее.',currency:'Поддерживается только рублёвый счёт. Данные не импортированы.',range:'За один раз можно загрузить не более 35 дней.',pagination:'Банк вернул неполную или зацикленную выписку. Импорт не выполнен.',format:'Формат ответа банка требует проверки. Данные не импортированы.',network:'Не удалось установить защищённое соединение с банком.',timeout:'Банк не ответил вовремя. Попробуйте позднее.',upstream:'Банк временно не отдал выписку. Попробуйте позднее.'};
export function syncRange(scannedThrough,today=financeDay()){const from=scannedThrough?addDay(scannedThrough,-3):addDay(today,-30),end=addDay(from,34);return {from,to:end<today?end:today};}
