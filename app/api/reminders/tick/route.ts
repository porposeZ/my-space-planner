import {ApiError,failure,json} from '@/lib/planner-server';
import {verifyTick,runReminders} from '@/lib/reminders';
export const dynamic='force-dynamic';
export async function POST(request:Request){try{if(Number(request.headers.get('content-length')||0)>5000)throw new ApiError(413,'Слишком большой запрос.');await verifyTick(await request.json());return json(await runReminders());}catch(e){return failure(e);}}
