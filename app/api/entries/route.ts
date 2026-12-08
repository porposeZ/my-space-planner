import {selfHosted} from "@/lib/runtime";
import { z } from "zod";
import {syncTask} from "@/lib/google-bridge";
import {receipt} from "@/lib/receipt";
import { schemas } from "@/lib/planner-model";
import {deleteTree} from '@/lib/delete-tree';
import { ApiError, db, failure, identity, json, owned, serialize } from "@/lib/planner-server";
export const dynamic = "force-dynamic";
const inputSchema = z.object({ id:z.string().uuid(), kind:z.enum(["project","task","session","habit","edge","board"]), revision:z.number().int().min(0), operationId:z.string().uuid().optional(), data:z.unknown() }).strict();
export async function GET(request:Request) { try { const user=identity(request); const rows=await db().prepare("SELECT * FROM entries WHERE user_id = ? ORDER BY updated_at DESC").bind(user).all<{id:string;kind:string;data:string;revision:number;updated_at:string}>(); return json({entries:rows.results.map(serialize),userId:user}); } catch(e){return failure(e);} }
export async function POST(request:Request) {
  try {
    const user=identity(request,true); if(Number(request.headers.get("content-length")||0)>2*1024*1024+4096) throw new ApiError(413,"Слишком много текста в одной записи.");
    const raw=await request.text();if(new TextEncoder().encode(raw).length>2*1024*1024+4096)throw new ApiError(413,"Доска слишком большая.");
    let body:unknown;try{body=JSON.parse(raw);}catch{throw new ApiError(400,'Не удалось прочитать запись. Повторите сохранение.');}
    const parsed=inputSchema.safeParse(body); if(!parsed.success) throw new ApiError(400,"Проверьте поля записи.");
    if(new TextEncoder().encode(raw).length>(parsed.data.kind==='board'?2*1024*1024:100000))throw new ApiError(413,"Слишком много текста в одной записи.");
    const input=parsed.data, proof=await receipt(user,input.operationId,input); if(proof.cached)return json(proof.cached); const check=schemas[input.kind].safeParse(input.data); if(!check.success) throw new ApiError(400,"Проверьте название, даты и ссылки."); const data=check.data as Record<string,unknown>;
    if(input.kind==="task"&&input.revision===0&&data.incoming)throw new ApiError(400,"Источник создаётся только при импорте из Google Sheets.");
    if(data.projectId) await owned(user,String(data.projectId),"project");
    if(input.kind==='board'){
      const refs=data.references as {kind:string;id:string}[],files=data.files as Record<string,string>;
      for(const ref of refs)await owned(user,ref.id,ref.kind);
      for(const id of new Set(Object.values(files)))await owned(user,id,'attachment');
    }
    if(input.kind === "session" && data.taskId) { const task=await owned(user,String(data.taskId),"task"); if(JSON.parse(task.data).projectId !== data.projectId) throw new ApiError(400,"Задача принадлежит другому проекту."); }
    if(input.kind === "edge") for(const id of [data.from,data.to]) { const row=await owned(user,String(id),"task"); if(JSON.parse(row.data).projectId!==data.projectId) throw new ApiError(400,"Связать можно задачи одного проекта."); }
    if(input.revision>0) { const old=await owned(user,input.id,input.kind); if(old.revision!==input.revision) throw new ApiError(409,"Запись изменена на другом устройстве. Обновите список перед сохранением.");
      if(input.kind==="task")data.incoming=JSON.parse(old.data).incoming||null;
      if(input.kind === "task" && JSON.parse(old.data).projectId !== data.projectId) { const dependent=await db().prepare("SELECT id FROM entries WHERE user_id = ? AND (kind = 'edge' AND (json_extract(data,'$.from') = ? OR json_extract(data,'$.to') = ?) OR kind = 'session' AND json_extract(data,'$.taskId') = ?) LIMIT 1").bind(user,input.id,input.id,input.id).first(); if(dependent) throw new ApiError(400,"Сначала удалите связи и сессии задачи, затем меняйте проект."); }
    }
    const now=new Date().toISOString(), payload=JSON.stringify(check.data);
    const statement=input.revision===0?db().prepare("INSERT INTO entries (id,user_id,kind,data,revision,updated_at) VALUES (?,?,?,?,1,?) ON CONFLICT(id) DO NOTHING").bind(input.id,user,input.kind,payload,now):db().prepare("UPDATE entries SET data = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND kind = ? AND revision = ?").bind(payload,now,input.id,user,input.kind,input.revision);
    const expected={entry:{id:input.id,kind:input.kind,data:check.data,revision:input.revision+1,updatedAt:now}};
    const results=input.operationId?await db().batch([statement,db().prepare("INSERT INTO mutation_receipts (id,user_id,body_hash,response,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT id FROM entries WHERE id = ? AND user_id = ? AND revision = ? AND data = ? AND updated_at = ?) ON CONFLICT(id) DO NOTHING").bind(input.operationId,user,proof.bodyHash,JSON.stringify(expected),now,input.id,user,input.revision+1,payload,now)]):[await statement.run()];
    if(results[0].meta.changes!==1) { const retry=await receipt(user,input.operationId,input);if(retry.cached)return json(retry.cached);throw new ApiError(409,"Запись уже изменена. Обновите список, ваши правки остались в форме."); }
    if(!selfHosted()&&input.kind==='task'&&(data.googleRef as {automatic?:boolean}|null)?.automatic){try{await syncTask(user,input.id);}catch(error){return json({...expected,googleWarning:(error as Error).message});}}
    return json(expected);
  } catch(e){return failure(e);}
}
export async function DELETE(request:Request) {
  try {
    const user=identity(request,true), parsed=z.object({id:z.string().uuid(),revision:z.number().int().positive(),operationId:z.string().uuid().optional(),cascade:z.boolean().optional(),expected:z.array(z.object({id:z.string().uuid(),revision:z.number().int().positive()}).strict()).max(10000).optional()}).safeParse(await request.json()); if(!parsed.success) throw new ApiError(400,"Проверьте запись.");
    if(parsed.data.cascade)return json(await deleteTree(user,parsed.data));
    const {id,revision,operationId}=parsed.data,proof=await receipt(user,operationId,parsed.data);if(proof.cached)return json(proof.cached); const row=await owned(user,id); if(row.revision!==revision) throw new ApiError(409,"Запись изменена. Обновите список.");
    if(row.kind==="attachment") throw new ApiError(400,"Удалите файл через карточку задачи.");
    if(row.kind==='board'&&await db().prepare("SELECT id FROM entries WHERE user_id = ? AND kind = 'attachment' AND json_extract(data,'$.boardId') = ? LIMIT 1").bind(user,id).first())throw new ApiError(400,"Сначала удалите файлы доски.");
    if(row.kind==="task" || row.kind==="project") { const field=row.kind==="task"?"taskId":"projectId"; const children=await db().prepare(`SELECT id FROM entries WHERE user_id = ? AND (json_extract(data,'$.${field}') = ? OR kind = 'edge' AND (json_extract(data,'$.from') = ? OR json_extract(data,'$.to') = ?)) LIMIT 1`).bind(user,id,id,id).first(); if(children) throw new ApiError(400,"Сначала удалите вложения, связи и связанные записи."); }
    const deletion=db().prepare("DELETE FROM entries WHERE id = ? AND user_id = ? AND revision = ?").bind(id,user,revision);
    const results=operationId?await db().batch([db().prepare("INSERT INTO mutation_receipts (id,user_id,body_hash,response,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT id FROM entries WHERE id = ? AND user_id = ? AND revision = ?) ON CONFLICT(id) DO NOTHING").bind(operationId,user,proof.bodyHash,JSON.stringify({ok:true}),new Date().toISOString(),id,user,revision),deletion]):[await deletion.run()]; if(results[results.length-1].meta.changes!==1) throw new ApiError(409,"Запись изменилась, обновите список."); return json({ok:true});
  } catch(e){return failure(e);}
}
