import {pushTransport} from '@/lib/push-transport';
import {z} from 'zod';
import {ApiError,db,failure,identity,json} from '@/lib/planner-server';
import {pushConfig} from '@/lib/runtime';
import {sendPush} from '@/lib/web-push';
import {hash} from '@/lib/receipt';
export const dynamic='force-dynamic';
export async function POST(request:Request){try{const user=identity(request,true),endpoint=z.string().url().parse((await request.json() as any).endpoint),id=await hash(endpoint),row=await db().prepare('SELECT data FROM push_subscriptions WHERE id = ? AND user_id = ?').bind(id,user).first<{data:string}>();if(!row)throw new ApiError(404,'Сначала включите уведомления на этом устройстве.');const status=await sendPush(JSON.parse(row.data),{title:'Напоминания подключены',body:'Это тестовое уведомление. Проверьте звук в настройках телефона.',tag:'planner-test',taskId:null},pushConfig(),pushTransport);if(status<200||status>=300){if(status===404||status===410)await db().prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?').bind(id,user).run();throw new ApiError(502,'Сервис устройства не принял уведомление. Подключите заново.');}return json({ok:true});}catch(e){return failure(e);}}
