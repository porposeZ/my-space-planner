import {failure,identity,json} from '@/lib/planner-server';
import {setting} from '@/lib/runtime';
export const dynamic='force-dynamic';
export async function POST(request:Request){try{identity(request,true);return json({SITE_URL:setting('PLANNER_SITE_URL'),SITE_SERVICE_TOKEN:setting('PLANNER_SERVICE_TOKEN'),BRIDGE_KEY:setting('PLANNER_BRIDGE_KEY'),SHEET_IDS:[]});}catch(e){return failure(e);}}
