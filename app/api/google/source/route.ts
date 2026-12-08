import {failure,identity,json,db,ApiError} from '@/lib/planner-server';
import {setting,selfHosted} from '@/lib/runtime';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{const user=identity(request);if(!selfHosted())throw new ApiError(400,'Входящая таблица подключается в серверной версии.');const row=await db().prepare('SELECT value FROM runtime_state WHERE id = ?').bind('incoming-last:'+user).first<{value:string}>();return json({spreadsheetId:setting('GOOGLE_INBOX_SHEET_ID'),sheetName:'Входящие',last:row?JSON.parse(row.value):null});}catch(e){return failure(e);}}
export async function POST(request:Request){try{const user=identity(request,true);if(!selfHosted()||user!==setting('PLANNER_OWNER_ID'))throw new ApiError(403,'Доступно владельцу серверной версии.');return json({url:setting('PLANNER_SITE_URL'),secret:setting('GOOGLE_INBOX_SECRET'),spreadsheetId:setting('GOOGLE_INBOX_SHEET_ID'),sheetName:'Входящие'});}catch(e){return failure(e);}}
