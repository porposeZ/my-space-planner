import {pushTransport} from './push-transport';
import {ApiError,db,serialize} from './planner-server';
import {pushConfig,selfHosted,telegramConfig} from './runtime';
import {sendPush,type Subscription} from './web-push';
import {hash} from './receipt';
import {sessionOccurrences,type Entry,type Session,type Task} from './planner-model';
import {syncTask} from './google-bridge';
export type Reminder={key:string;title:string;taskId:string|null;at:number;userId:string};
export function remindersFor(entries:(Entry&{userId:string})[],now=new Date()):Reminder[]{
 const out:Reminder[]=[],lower=+now-300000;
 for(const e of entries){if(e.kind==='task'){const t=e.data as Task;if(t.status!=='done'&&t.reminderAt){const at=+new Date(t.reminderAt);if(at>lower&&at<=+now)out.push({key:e.id+':'+new Date(t.reminderAt).toISOString(),title:t.title,taskId:e.id,at,userId:e.userId});}}
  if(e.kind==='session'){const s=e as Entry<Session>;const done=entries.some(t=>t.id===s.data.taskId&&t.kind==='task'&&(t.data as Task).status==='done');if(done)continue;
   for(const o of sessionOccurrences(s,new Date(lower+s.data.remind*60000),new Date(+now+s.data.remind*60000+1))){const at=+o.start-s.data.remind*60000;out.push({key:e.id+':'+o.start.toISOString()+':'+s.data.remind,title:s.data.title,taskId:s.data.taskId,at,userId:e.userId});}}
 }return out;
}
export async function runReminders(now=new Date()){
 const rows=await db().prepare("SELECT * FROM entries WHERE kind IN ('task','session')").all<{id:string;kind:string;data:string;revision:number;updated_at:string;user_id:string}>();
 const entries=rows.results.map(r=>({...serialize(r),userId:r.user_id})) as (Entry&{userId:string})[];
 const jobs=remindersFor(entries,now),subscriptions=await db().prepare('SELECT * FROM push_subscriptions').all<{id:string;user_id:string;data:string}>();let sent=0,failed=0;
 const telegram=telegramConfig();let telegramSent=0,telegramFailed=0;
 for(const reminder of jobs)for(const sub of subscriptions.results.filter(s=>s.user_id===reminder.userId)){
  const id=await hash(sub.id+':'+reminder.key),claim=await db().prepare("INSERT INTO push_deliveries (id,status,at,detail) VALUES (?,'sending',?,'') ON CONFLICT(id) DO NOTHING").bind(id,now.toISOString()).run();if(claim.meta.changes!==1)continue;
  let status='failed',detail='';try{const result=await sendPush(JSON.parse(sub.data) as Subscription,{title:reminder.title,body:'Моё пространство · время для задачи',tag:reminder.key,taskId:reminder.taskId},pushConfig(),pushTransport);status=result>=200&&result<300?'sent':'failed';detail='HTTP '+result;if(result===404||result===410)await db().prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();}catch(e){detail=(e as Error).name||'NetworkError';}
  await db().prepare('UPDATE push_deliveries SET status = ?, detail = ? WHERE id = ?').bind(status,detail,id).run();if(status==='sent')sent++;else failed++;
 }
 for(const reminder of jobs)if(telegram&&reminder.userId){
  const id=await hash('telegram:'+reminder.userId+':'+reminder.key),claim=await db().prepare("INSERT INTO push_deliveries (id,status,at,detail) VALUES (?,'sending',?,'') ON CONFLICT(id) DO NOTHING").bind(id,now.toISOString()).run();if(claim.meta.changes!==1)continue;
  let status='failed',detail='';try{const response=await pushTransport('https://example.invalid/bot'+telegram.botToken+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:telegram.chatId,text:'🔔 Моё пространство\n\n'+reminder.title+'\n\nОткройте ежедневник: https://example.invalid'}),signal:AbortSignal.timeout(10000),redirect:'manual'});const result=await response.json() as {ok?:boolean};status=response.ok&&result.ok?'sent':'failed';detail='HTTP '+response.status;}catch(error){detail=(error as Error).name||'NetworkError';}
  await db().prepare('UPDATE push_deliveries SET status = ?, detail = ? WHERE id = ?').bind(status,detail,id).run();if(status==='sent')telegramSent++;else telegramFailed++;
 }
 // Разрешённая владельцем автоматическая синхронизация статуса, с защитой от внешних правок.
 const markers=await db().prepare("SELECT id,value FROM runtime_state WHERE id LIKE 'google:%'").all<{id:string;value:string}>();const googleState=new Map(markers.results.map(r=>[r.id,JSON.parse(r.value)]));
 let googleFailed=0;const candidates=entries.filter(e=>{const state=googleState.get('google:'+e.userId+':'+e.id);return e.kind==='task'&&(e.data as Task).googleRef?.automatic&&(!state||state.revision!==e.revision||state.error);}).sort((a,b)=>String(googleState.get('google:'+a.userId+':'+a.id)?.at||'').localeCompare(String(googleState.get('google:'+b.userId+':'+b.id)?.at||'')));
 for(const e of (selfHosted()?[]:candidates.slice(0,20)))try{await syncTask(e.userId,e.id);}catch{googleFailed++;}
 await db().prepare('INSERT INTO runtime_state (id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').bind('lastTick',JSON.stringify({at:now.toISOString(),sent,failed,telegramSent,telegramFailed,googleFailed})).run();
 await db().prepare('DELETE FROM push_deliveries WHERE at < ?').bind(new Date(+now-30*86400000).toISOString()).run();
 return {ok:true,sent,failed,telegramSent,telegramFailed,googleFailed};
}
export async function verifyTick(input:any){
 if(!input||typeof input.timestamp!=='number'||Math.abs(Date.now()-input.timestamp)>120000||typeof input.nonce!=='string'||!/^[a-zA-Z0-9-]{10,100}$/.test(input.nonce)||input.payload!=='{"action":"tick"}'||typeof input.signature!=='string')throw new ApiError(401,'Проверка не авторизована.');
 const {setting}=await import('./runtime'),{utf8,unb64}=await import('./web-push');
 const key=await crypto.subtle.importKey('raw',utf8(setting('PLANNER_BRIDGE_KEY')) as BufferSource,{name:'HMAC',hash:'SHA-256'},false,['verify']);let valid=false;try{valid=await crypto.subtle.verify('HMAC',key,unb64(input.signature) as BufferSource,utf8(input.timestamp+'\n'+input.nonce+'\n'+input.payload) as BufferSource);}catch{}
 if(!valid)throw new ApiError(401,'Проверка не авторизована.');const claim=await db().prepare('INSERT INTO runtime_state (id,value) VALUES (?,?) ON CONFLICT(id) DO NOTHING').bind('tick:'+input.nonce,String(input.timestamp)).run();if(!claim.meta.changes)throw new ApiError(409,'Этот запуск уже принят.');
 await db().prepare("DELETE FROM runtime_state WHERE id LIKE 'tick:%' AND CAST(value AS INTEGER) < ?").bind(Date.now()-180000).run();
}
