import {z} from 'zod';
import {ApiError,db,owned} from './planner-server';
import {setting} from './runtime';
import {hash} from './receipt';
import {unb64,utf8} from './web-push';
import {taskSchema,type Task} from './planner-model';
const row=z.object({id:z.string().trim().min(1).max(100),title:z.string().trim().max(180),content:z.string().max(20000),url:z.string().max(3000).default(''),project:z.string().max(180).default(''),tags:z.array(z.string().trim().min(1).max(30)).max(20).default([])}).strict().refine(r=>!!r.title||!!r.content.trim(),'Нужно название или текст');
export const incomingBatch=z.object({spreadsheetId:z.string(),sheetName:z.string(),sheetId:z.number().int().nonnegative(),rows:z.array(row).max(25)}).strict();
export async function authenticateInbound(message:unknown){
 const parsed=z.object({timestamp:z.number().finite(),nonce:z.string().uuid(),payload:z.string().max(600000),signature:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict().safeParse(message);if(!parsed.success)throw new ApiError(401,'Некорректная подпись импорта.');const m=parsed.data;if(Math.abs(Date.now()-m.timestamp)>120000)throw new ApiError(401,'Время запроса истекло.');
 const key=await crypto.subtle.importKey('raw',utf8(setting('GOOGLE_INBOX_SECRET')) as BufferSource,{name:'HMAC',hash:'SHA-256'},false,['verify']);if(!await crypto.subtle.verify('HMAC',key,unb64(m.signature) as BufferSource,utf8(m.timestamp+'\n'+m.nonce+'\n'+m.payload) as BufferSource))throw new ApiError(401,'Подпись импорта не совпала.');
 let payload:unknown;try{payload=JSON.parse(m.payload);}catch{throw new ApiError(400,'Проверьте формат пакета.');}
 const data=incomingBatch.safeParse(payload);if(!data.success)throw new ApiError(400,'Проверьте формат строк.');if(data.data.spreadsheetId!==setting('GOOGLE_INBOX_SHEET_ID')||data.data.sheetName!=='Входящие')throw new ApiError(403,'Эта таблица не подключена.');if(new Set(data.data.rows.map(r=>r.id)).size!==data.data.rows.length)throw new ApiError(400,'В пакете повторяется ID строки.');
 const claim=await db().prepare('INSERT INTO runtime_state (id,value) VALUES (?,?) ON CONFLICT(id) DO NOTHING').bind('incoming-nonce:'+m.nonce,String(m.timestamp)).run();if(!claim.meta.changes)throw new ApiError(409,'Этот запрос уже принят.');await db().prepare("DELETE FROM runtime_state WHERE id LIKE 'incoming-nonce:%' AND CAST(value AS INTEGER) < ?").bind(Date.now()-180000).run();return data.data;
}
export async function importBatch(batch:z.infer<typeof incomingBatch>){
 const user=setting('PLANNER_OWNER_ID'),results:{id:string;status:string;error?:string}[]=[];
 for(const input of batch.rows){try{
  if(input.url){let url:URL;try{url=new URL(input.url);}catch{throw new ApiError(400,'Некорректная ссылка.');}if(!['http:','https:'].includes(url.protocol))throw new ApiError(400,'Ссылка должна начинаться с http:// или https://.');}
  const tags=[...new Set(input.tags.map(t=>t.trim()))],now=new Date().toISOString(),sourceId=await hash(user+':'+batch.spreadsheetId+':'+batch.sheetName+':'+input.id),fingerprint=await hash(JSON.stringify({...input,tags}));
  const existing=await db().prepare('SELECT * FROM inbound_rows WHERE id = ? AND user_id = ?').bind(sourceId,user).first<{task_id:string;fingerprint:string}>();
  if(existing?.fingerprint===fingerprint){results.push({id:input.id,status:'unchanged'});continue;}
  const title=input.title||input.content.trim().split('\n')[0].slice(0,180),incoming={spreadsheetId:batch.spreadsheetId,sheetName:batch.sheetName,sheetId:batch.sheetId,rowId:input.id,title,content:input.content,url:input.url||null,project:input.project,tags,receivedAt:now};
  if(!existing){const id=crypto.randomUUID(),task=taskSchema.parse({title,status:'idea',tags,incoming});const source=db().prepare('INSERT INTO inbound_rows (id,user_id,task_id,fingerprint,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(sourceId,user,id,fingerprint,now);
   const entry=db().prepare("INSERT INTO entries (id,user_id,kind,data,revision,updated_at) SELECT ?,?,'task',?,1,? WHERE EXISTS (SELECT id FROM inbound_rows WHERE id = ? AND task_id = ?)").bind(id,user,JSON.stringify(task),now,sourceId,id);const result=await db().batch([source,entry]);results.push({id:input.id,status:result[0].meta.changes?'created':'retry'});continue;}
  // Retain the mapping after deletion: source edits do not resurrect a task the user deleted.
  const old=await db().prepare("SELECT data,revision FROM entries WHERE id = ? AND user_id = ? AND kind = 'task'").bind(existing.task_id,user).first<{data:string;revision:number}>();if(!old){results.push({id:input.id,status:'removed'});continue;}
  const task=JSON.parse(old.data) as Task;const data=taskSchema.parse({...task,title:task.title===task.incoming?.title?title:task.title,incoming});
  const update=db().prepare('UPDATE entries SET data = ?,revision = revision + 1,updated_at = ? WHERE id = ? AND user_id = ? AND revision = ?').bind(JSON.stringify(data),now,existing.task_id,user,old.revision);
  const marker=db().prepare('UPDATE inbound_rows SET fingerprint = ?,updated_at = ? WHERE id = ? AND EXISTS (SELECT id FROM entries WHERE id = ? AND user_id = ? AND revision = ? AND updated_at = ?)').bind(fingerprint,now,sourceId,existing.task_id,user,old.revision+1,now);const result=await db().batch([update,marker]);results.push({id:input.id,status:result[0].meta.changes?'updated':'retry'});
 }catch(error){results.push({id:input.id,status:'error',error:(error as Error).message});}}
 await db().prepare('INSERT INTO runtime_state (id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').bind('incoming-last:'+user,JSON.stringify({at:new Date().toISOString(),rows:results.length,errors:results.filter(r=>r.status==='error').length})).run();return {ok:true,results};
}
