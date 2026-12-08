import { env } from "cloudflare:workers";
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export function db() { if (!env.DB) throw new ApiError(503,"Хранилище временно недоступно. Попробуйте ещё раз."); return env.DB; }
export function bucket() { if (!env.BUCKET) throw new ApiError(503,"Загрузка файлов временно недоступна."); return env.BUCKET; }
export function identity(request: Request, write = false) {
  const user = request.headers.get("oai-authenticated-user-id"); if (!user) throw new ApiError(401,"Войдите в аккаунт, чтобы открыть свои задачи.");
  if(write && request.headers.get("origin") !== new URL(request.url).origin) throw new ApiError(403,"Откройте приложение для изменения данных."); return user;
}
export function json(data: unknown, status=200) { return Response.json(data,{ status,headers:{"Cache-Control":"private, no-store"} }); }
export function failure(error: unknown) { if(error instanceof ApiError) return json({error:error.message},error.status); console.error("Planner request failed",error); return json({error:"Не удалось сохранить или загрузить данные. Ваш ввод сохранён в форме."},500); }
export async function owned(user: string,id: string,kind?: string) { const row = await db().prepare("SELECT * FROM entries WHERE user_id = ? AND id = ?").bind(user,id).first<{id:string;kind:string;data:string;revision:number;updated_at:string}>(); if(!row || kind && row.kind!==kind) throw new ApiError(404,"Задача или проект больше не доступны."); return row; }
export function serialize(row: {id:string;kind:string;data:string;revision:number;updated_at:string}) { return {id:row.id,kind:row.kind,data:row.kind==='session'?{timeZone:'Asia/Krasnoyarsk',...JSON.parse(row.data)}:JSON.parse(row.data),revision:row.revision,updatedAt:row.updated_at}; }
