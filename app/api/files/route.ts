import { z } from "zod";
import { hash } from "@/lib/receipt";
import { ApiError,bucket,db,failure,identity,json,owned,serialize } from "@/lib/planner-server";
export const dynamic="force-dynamic";
export async function POST(request:Request) {
  let key:string|undefined,recordId:string|undefined,ownerId:string|undefined;
  try {
    const user=identity(request,true);ownerId=user; if(Number(request.headers.get("content-length")||0)>21*1024*1024) throw new ApiError(413,"Максимальный размер файла — 20 МБ.");
    const form=await request.formData(), file=form.get("file"), taskId=form.get('taskId')?String(form.get('taskId')):null,boardId=form.get('boardId')?String(form.get('boardId')):null; if(!(file instanceof File) || !file.size || file.size>20*1024*1024) throw new ApiError(400,"Выберите файл размером до 20 МБ.");
    if(!!taskId===!!boardId)throw new ApiError(400,'Выберите задачу или доску для файла.');
    await owned(user,(taskId||boardId)!,taskId?'task':'board'); const supplied=form.get("id"); if(supplied&&!z.string().uuid().safeParse(supplied).success)throw new ApiError(400,"Некорректный файл."); const id=supplied?String(supplied):crypto.randomUUID();recordId=id;
    const bytes=await file.arrayBuffer(),checksum=await hash(bytes);
    const old=await db().prepare("SELECT data FROM entries WHERE id = ? AND user_id = ? AND kind = 'attachment'").bind(id,user).first<{data:string}>();if(old){const d=JSON.parse(old.data);if(d.checksum===checksum&&(d.taskId||null)===taskId&&(d.boardId||null)===boardId&&d.name===file.name)return json({entry:serialize(await owned(user,id))});throw new ApiError(409,"Под этим идентификатором уже сохранён другой файл.");} key=`${user}/${id}/${checksum}`;
    const data={taskId,boardId,name:file.name.slice(0,255),type:file.type.slice(0,100)||"application/octet-stream",size:file.size,key,checksum};
    await bucket().put(key,bytes,{httpMetadata:{contentType:data.type}});
    await db().prepare("INSERT INTO entries (id,user_id,kind,data,revision,updated_at) VALUES (?,?, 'attachment',?,1,?)").bind(id,user,JSON.stringify(data),new Date().toISOString()).run(); return json({entry:serialize(await owned(user,id))});
  } catch(e) { if(key){const exists=await db().prepare("SELECT data FROM entries WHERE id = ? AND user_id = ?").bind(recordId!,ownerId!).first().catch(()=>true);if(!exists || typeof exists==="object" && JSON.parse((exists as {data:string}).data).key!==key)await bucket().delete(key).catch(()=>{});} return failure(e); }
}
