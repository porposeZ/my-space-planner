import {z} from 'zod';
import {ApiError,db,owned} from './planner-server';
import {setting} from './runtime';
import {b64,hmac,utf8} from './web-push';
import {statuses,type Task} from './planner-model';
export const bridgeURL=z.string().url().max(300).refine(s=>/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(s));
export const selection=z.object({spreadsheetId:z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),sheetName:z.string().trim().min(1).max(100),row:z.number().int().min(1).max(100000),column:z.number().int().min(1).max(26)});
export async function bridgeCall(url:string,action:Record<string,unknown>){
 bridgeURL.parse(url);const payload=JSON.stringify(action),timestamp=Date.now(),nonce=crypto.randomUUID(),signature=b64(await hmac(utf8(setting('PLANNER_BRIDGE_KEY')),utf8(timestamp+'\n'+nonce+'\n'+payload)));
 let response=await fetch(url,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({payload,timestamp,nonce,signature}),signal:AbortSignal.timeout(15000)});
 if(response.status===302||response.status===303){const location=response.headers.get('location');if(!location||new URL(location).hostname!=='script.googleusercontent.com')throw new ApiError(502,'Google не разрешил доступ. Проверьте развёртывание скрипта.');response=await fetch(location,{redirect:'error',signal:AbortSignal.timeout(15000)});}
 if(!response.ok)throw new ApiError(502,'Google временно недоступен.');let result:any;try{result=await response.json();}catch{throw new ApiError(502,'Скрипт Google не ответил. Проверьте настройки доступа.');}
 if(!result.ok)throw new ApiError(result.code===409?409:400,result.error||'Проверьте доступ к таблице.');return result;
}
export async function integrationURL(user:string){const row=await db().prepare('SELECT url FROM integrations WHERE user_id = ?').bind(user).first<{url:string}>();if(!row)throw new ApiError(400,'Сначала подключите Google в настройках.');return row.url;}
async function saveSyncState(marker:string,state:Record<string,unknown>,revision:number){
 await db().prepare("INSERT INTO runtime_state (id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE COALESCE(json_extract(runtime_state.value,'$.revision'),0) < ? OR (COALESCE(json_extract(runtime_state.value,'$.revision'),0) = ? AND (json_extract(excluded.value,'$.error') IS NULL OR json_extract(runtime_state.value,'$.error') IS NOT NULL))").bind(marker,JSON.stringify(state),revision,revision).run();
}
export async function syncTask(user:string,id:string){
 const entry=await owned(user,id,'task'),task=JSON.parse(entry.data) as Task,ref=task.googleRef;if(!ref)throw new ApiError(400,'У задачи нет привязанной строки.');const url=await integrationURL(user);
 const marker='google:'+user+':'+id,configuration=JSON.stringify([ref.spreadsheetId,ref.sheetName,ref.row,ref.column,ref.expectedValue]);
 const old=await db().prepare('SELECT value FROM runtime_state WHERE id = ?').bind(marker).first<{value:string}>(),last=old?JSON.parse(old.value):null;
 const value=statuses[task.status],expectedValue=last?.configuration===configuration&&last.value!==undefined?last.value:ref.expectedValue;
 if(last?.configuration===configuration&&last.revision===entry.revision&&last.value===value&&!last.error)return {ok:true,value,unchanged:true};
 try{const result=await bridgeCall(url,{action:'write',...ref,expectedValue,value,taskId:id,revision:entry.revision,requestId:id+':'+entry.revision});await saveSyncState(marker,{configuration,revision:entry.revision,value:result.value,at:new Date().toISOString()},entry.revision);return result;}
 catch(error){await saveSyncState(marker,{configuration,revision:entry.revision,value:expectedValue,error:(error as Error).message,at:new Date().toISOString()},entry.revision);throw error;}
}
