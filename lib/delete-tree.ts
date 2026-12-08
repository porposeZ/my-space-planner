import {ApiError,bucket,db,serialize} from './planner-server';
import {receipt} from './receipt';
import {removalPlan,revisionSelection,type RevisionRef} from './deletion-plan';
import type {Attachment,Entry} from './planner-model';

export async function deleteTree(user:string,input:{id:string;revision:number;operationId?:string;cascade?:boolean;expected?:RevisionRef[]}){
 if(!input.operationId||!input.expected)throw new ApiError(400,'Подтвердите состав удаления.');
 const proof=await receipt(user,input.operationId,input);if(proof.cached)return proof.cached;
 const rows=await db().prepare('SELECT * FROM entries WHERE user_id = ? ORDER BY id').bind(user).all<{id:string;kind:string;data:string;revision:number;updated_at:string}>();
 const entries=rows.results.map(serialize) as Entry[],root=entries.find(e=>e.id===input.id);
 if(!root)throw new ApiError(404,'Запись больше не доступна.');
 if(root.revision!==input.revision)throw new ApiError(409,'Запись изменилась. Обновите список перед удалением.');
 if(!['task','project','board'].includes(root.kind))throw new ApiError(400,'Для этой записи не нужно удаление связанных данных.');
 const plan=removalPlan(entries,root);
 if(JSON.stringify(revisionSelection(plan.deleted))!==JSON.stringify([...input.expected].sort((a,b)=>a.id.localeCompare(b.id))))throw new ApiError(409,'Связанные записи изменились. Отмените удаление и проверьте их заново.');
 const token='deletion:'+crypto.randomUUID(),now=new Date().toISOString();
 const snapshot=JSON.stringify(rows.results.map(e=>[e.id,e.revision]));
 const result={ok:true,deletedIds:plan.deleted.map(e=>e.id),retainedEntries:plan.retained.map(e=>({...e,updatedAt:now}))};
 const statements=[db().prepare("INSERT INTO runtime_state (id,value) SELECT ?,'1' WHERE (SELECT json_group_array(json_array(id,revision)) FROM (SELECT id,revision FROM entries WHERE user_id = ? ORDER BY id)) = ?").bind(token,user,snapshot)];
 for(const entry of result.retainedEntries)statements.push(db().prepare('UPDATE entries SET data = ?,revision = ?,updated_at = ? WHERE user_id = ? AND id = ? AND EXISTS (SELECT id FROM runtime_state WHERE id = ?)').bind(JSON.stringify(entry.data),entry.revision,now,user,entry.id,token));
 statements.push(db().prepare('DELETE FROM entries WHERE user_id = ? AND id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT id FROM runtime_state WHERE id = ?)').bind(user,JSON.stringify(result.deletedIds),token));
 statements.push(db().prepare('INSERT INTO mutation_receipts (id,user_id,body_hash,response,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT id FROM runtime_state WHERE id = ?) ON CONFLICT(id) DO NOTHING').bind(input.operationId,user,proof.bodyHash,JSON.stringify(result),now,token));
 statements.push(db().prepare('DELETE FROM runtime_state WHERE id = ?').bind(token));
 const batch=await db().batch(statements);
 if(batch[0].meta.changes!==1){const retry=await receipt(user,input.operationId,input);if(retry.cached)return retry.cached;throw new ApiError(409,'Во время удаления появились новые правки. Обновите список.');}
 const keys=plan.deleted.filter(e=>e.kind==='attachment').map(e=>(e.data as Attachment).key);
 // Metadata is committed first; an interrupted cleanup may leave unused bytes, never a live record without its file.
 for(let index=0;index<keys.length;index+=100)await bucket().delete(keys.slice(index,index+100)).catch(()=>console.error('Planner: unused file cleanup deferred'));
 return result;
}
