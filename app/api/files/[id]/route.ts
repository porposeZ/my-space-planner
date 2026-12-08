import { ApiError,bucket,db,failure,identity,json,owned } from "@/lib/planner-server";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  try { const user=identity(request), {id}=await params,row=await owned(user,id,"attachment"), data=JSON.parse(row.data), object=await bucket().get(data.key); if(!object) throw new ApiError(404,"Файл не найден.");
    const inline=["image/png","image/jpeg","image/webp","image/gif"].includes(data.type);
    return new Response(object.body,{headers:{"Content-Type":data.type,"Content-Length":String(object.size),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox", "Content-Disposition":`${inline?"inline":"attachment"}; filename*=UTF-8''${encodeURIComponent(data.name)}`}});
  }catch(e){return failure(e);}
}
export async function DELETE(request:Request,{params}:{params:Promise<{id:string}>}) { try {
 const user=identity(request,true),{id}=await params,row=await owned(user,id,'attachment'),data=JSON.parse(row.data);
 const result=await db().prepare("DELETE FROM entries WHERE id = ? AND user_id = ? AND revision = ? AND NOT EXISTS (SELECT 1 FROM entries AS board WHERE board.user_id = ? AND board.kind = 'board' AND (EXISTS (SELECT 1 FROM json_each(board.data,'$.files') WHERE value = ?) OR EXISTS (SELECT 1 FROM json_each(board.data,'$.references') WHERE json_extract(value,'$.kind') = 'attachment' AND json_extract(value,'$.id') = ?)))").bind(id,user,row.revision,user,id,id).run();
 if(result.meta.changes!==1)throw new ApiError(409,'Файл используется на доске или изменился. Уберите его с холста и обновите список.');
 await bucket().delete(data.key);return json({ok:true});
 }catch(e){return failure(e);} }
