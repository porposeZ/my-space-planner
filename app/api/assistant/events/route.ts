import {z} from 'zod';
import {db,identity,json,failure,serialize} from '@/lib/planner-server';
import {schemas} from '@/lib/planner-model';
export const dynamic='force-dynamic';
const input=z.object({title:z.string().trim().min(1).max(180),start:z.string().datetime({offset:true}),duration:z.number().int().min(5).max(1440).default(60),remind:z.number().int().min(0).max(10080).default(0),timeZone:z.string().max(100).default('Europe/Moscow')}).strict();
export async function GET(request:Request){try{const user=identity(request),rows=await db().prepare("SELECT * FROM entries WHERE user_id = ? AND kind = 'session' ORDER BY updated_at DESC LIMIT 500").bind(user).all<any>();return json({events:rows.results.map(serialize)});}catch(e){return failure(e);}}
export async function POST(request:Request){try{const user=identity(request),raw=input.parse(await request.json()),id=crypto.randomUUID(),now=new Date().toISOString(),data=schemas.session.parse({...raw,taskId:null,projectId:null,repeat:'none'});await db().prepare("INSERT INTO entries (id,user_id,kind,data,revision,updated_at) VALUES (?,?,'session',?,1,?)").bind(id,user,JSON.stringify(data),now).run();return json({id,kind:'session',revision:1,updatedAt:now,data},201);}catch(e){return failure(e);}}
