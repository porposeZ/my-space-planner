import {z} from 'zod';
import {createHash} from 'node:crypto';
import {initialFinance,financeDay,validDay,addDay,mergeTransactions,budget,analysis,categories} from '../lib/finance-core.mjs';
import {loadAlfaConfig,fetchAlfaSnapshot,alfaErrorText,syncRange} from './alfa-readonly.mjs';
const minor=z.number().int().min(0).max(1e12),day=z.string().refine(validDay),rule=z.object({id:z.string().regex(/^[a-z0-9_-]{1,40}$/),title:z.string().trim().min(1).max(80),amount:minor,day:z.number().int().min(1).max(31).nullable()}).strict();
const rules=z.array(rule).min(0).max(20).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
const settings=z.object({incomes:rules,bills:rules,cushion:minor.nullable(),startDay:day,paidReviewedMonth:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable()}).strict();
const transaction=z.object({id:z.string().uuid(),day,amount:minor.refine(n=>n>0),kind:z.enum(['expense','income','refund','transfer']),status:z.enum(['posted','pending','cancelled']),merchant:z.string().trim().min(1).max(180),category:z.enum(categories),note:z.string().max(2000),incomeKey:z.string().max(80).nullable().optional(),billKey:z.string().max(80).nullable().optional(),linkedId:z.string().max(100).nullable().optional(),duplicateOf:z.string().max(100).nullable().optional(),includedInOpening:z.boolean().optional()}).strict();
const edit=transaction.omit({id:true,day:true,amount:true,merchant:true}).partial();
const mutation=z.discriminatedUnion('action',[
 z.object({action:z.literal('settings'),settings}).strict(),
 z.object({action:z.literal('balance'),amount:minor}).strict(),
 z.object({action:z.literal('record'),transaction}).strict(),
 z.object({action:z.literal('edit'),id:z.string().max(100),changes:edit}).strict(),
 z.object({action:z.literal('sync')}).strict(),
]);
export class FinanceError extends Error{constructor(status,message){super(message);this.status=status;}}
function validateLinks(state,t){
 for(const [key,list,kind]of [['incomeKey',state.settings.incomes,'income'],['billKey',state.settings.bills,'expense']])if(t[key]){const match=/^([a-z0-9_-]+):(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(t[key]);if(!match||!list.some(r=>r.id===match[1])||t.kind!==kind||t.status!=='posted')throw new FinanceError(400,'План можно связать только с подходящей проведённой операцией.');}
 for(const key of ['linkedId','duplicateOf'])if(t[key]){if(t[key]===t.id||!state.transactions.some(row=>row.id===t[key]))throw new FinanceError(400,'Связанная операция не найдена.');}
 if(t.duplicateOf&&(state.transactions.find(x=>x.id===t.duplicateOf)?.duplicateOf||state.transactions.some(x=>x.duplicateOf===t.id)))throw new FinanceError(400,'Выберите исходную операцию, а не другую копию.');
 if(t.kind==='refund'&&t.linkedId){const original=state.transactions.find(x=>x.id===t.linkedId);if(original?.kind!=='expense')throw new FinanceError(400,'Возврат связывается с расходом.');}
}
export function createFinanceService({database,config,now=()=>new Date(),bankFetch=fetchAlfaSnapshot, bankConfig=()=>loadAlfaConfig(config.PLANNER_ALFA_CONFIG_FILE)}){
 const syncing=new Set();let lastAttempt=0;
 async function read(user){const row=await database.prepare('SELECT data,revision FROM finance_state WHERE user_id = ?').bind(user).first();return row?{state:JSON.parse(row.data),revision:row.revision}:{state:initialFinance(),revision:0};}
 async function save(user,state,revision){const at=now().toISOString(),data=JSON.stringify(state);if(state.transactions.length>20000||data.length>12*1024*1024)throw new FinanceError(413,'Лимит истории достигнут. Сначала выгрузите архив.');const q=revision===0?database.prepare('INSERT INTO finance_state (user_id,data,revision,updated_at) VALUES (?,?,1,?) ON CONFLICT(user_id) DO NOTHING').bind(user,data,at):database.prepare('UPDATE finance_state SET data=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=?').bind(data,at,user,revision);if((await q.run()).meta.changes!==1)throw new FinanceError(409,'Финансы изменены в другой вкладке. Обновите данные, ввод останется в форме.');return revision+1;}
 async function configured(){try{return !!await bankConfig();}catch{return false;}}
 async function response(user){const result=await read(user);return {...result,bankConfigured:await configured(),today:financeDay(now()),now:now().toISOString(),budget:budget(result.state,now()),analysis:analysis(result.state,financeDay(now()))};}
 async function mutate(user,raw){
  const envelope=z.object({operationId:z.string().uuid(),revision:z.number().int().min(0),command:mutation}).strict().safeParse(raw);if(!envelope.success)throw new FinanceError(400,'Проверьте суммы, даты и поля формы.');
  const {operationId,revision,command}=envelope.data,hash=createHash('sha256').update(JSON.stringify(command)).digest('hex');let current=await read(user);
  const old=current.state.receipts.find(r=>r.id===operationId);if(old){if(old.hash!==hash)throw new FinanceError(409,'Эта операция уже отправлена с другим содержимым.');return response(user);}
  if(current.revision!==revision)throw new FinanceError(409,'Финансы изменены. Обновите данные перед сохранением.');
  const state=current.state,today=financeDay(now());
  if(command.action==='sync'){
   if(syncing.has(user)||Date.now()-lastAttempt<60000)throw new FinanceError(429,'Синхронизация уже идёт или запускалась меньше минуты назад.');
   let bank;try{bank=await bankConfig();}catch{throw new FinanceError(503,alfaErrorText.configuration);}if(!bank)throw new FinanceError(503,'Банк не подключён. Сначала откройте «Настройки → Финансы · Альфа-Банк».');
   syncing.add(user);lastAttempt=Date.now();const attempt=now().toISOString();
   try{const range=syncRange(state.bank.scannedThrough,today),result=await bankFetch(bank,range);
    // Re-read after network I/O: never overwrite a simultaneous manual edit with stale data.
    for(let retry=0;retry<3;retry++){current=await read(user);current.state.transactions=mergeTransactions(current.state.transactions,result.transactions);current.state.bank={lastSuccess:now().toISOString(),lastAttempt:attempt,error:null,statementBalance:result.balance,balanceDay:result.day,accountLabel:result.accountLabel,scannedThrough:result.scannedThrough};try{await save(user,current.state,current.revision);break;}catch(e){if(e.status!==409||retry===2)throw e;}}
   }catch(error){const message=alfaErrorText[error.code]||'Синхронизация не завершена. Ранее загруженные данные сохранены.';current=await read(user);current.state.bank.lastAttempt=attempt;current.state.bank.error=message;await save(user,current.state,current.revision);throw new FinanceError(502,message);}finally{syncing.delete(user);}return response(user);
  }
  if(command.action==='settings'){if(command.settings.startDay>today||command.settings.startDay<addDay(today,-366))throw new FinanceError(400,'Начало учёта — за последний год, не в будущем.');state.settings={...state.settings,...command.settings};}
  if(command.action==='balance')state.settings.opening={amount:command.amount,at:now().toISOString(),covered:state.transactions.map(t=>t.id),pending:Object.fromEntries(state.transactions.filter(t=>t.status==='pending'&&!t.duplicateOf&&t.kind!=='transfer').map(t=>[t.id,{amount:t.amount,kind:t.kind}]))};
  if(command.action==='record'){
   const t=command.transaction;if(t.day>today)throw new FinanceError(400,'Будущие операции укажите в плане, а не в фактических тратах.');if(state.transactions.some(x=>x.id===t.id))throw new FinanceError(409,'Операция с таким номером уже существует.');
   const entry={...t,source:'manual',account:'all',at:now().toISOString(),reviewed:true};validateLinks(state,entry);state.transactions.push(entry);
  }
  if(command.action==='edit'){const index=state.transactions.findIndex(t=>t.id===command.id);if(index<0)throw new FinanceError(404,'Операция не найдена.');const t={...state.transactions[index],...command.changes,reviewed:true};if(t.source==='alfa'&&command.changes.status)throw new FinanceError(400,'Статус банковской операции меняет только банк.');validateLinks(state,t);state.transactions[index]=t;}
  state.receipts=[...state.receipts,{id:operationId,hash}].slice(-500);await save(user,state,revision);return response(user);
 }
 return {read:response,mutate};
}
