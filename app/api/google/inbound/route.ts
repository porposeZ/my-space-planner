import {authenticateInbound,importBatch} from '@/lib/inbound';
import {ApiError,failure,json} from '@/lib/planner-server';
export const dynamic='force-dynamic';
export async function POST(request:Request){try{if(Number(request.headers.get('content-length')||0)>650000)throw new ApiError(413,'Слишком большой пакет.');return json(await importBatch(await authenticateInbound(await request.json())));}catch(error){return failure(error);}}
