import type {Attachment,Board,Entry} from './planner-model';
export type RevisionRef={id:string;revision:number};
export type RemovalPlan={deleted:Entry[];retained:Entry<Attachment>[]};
export function boardUsesFile(board:Entry<Board>,id:string){
 return Object.values(board.data.files||{}).includes(id)||(board.data.references||[]).some(ref=>ref.kind==='attachment'&&ref.id===id);
}
export function removalPlan(entries:Entry[],root:Entry):RemovalPlan{
 const ids=new Set([root.id]);let changed=true;
 while(changed){changed=false;for(const entry of entries){if(ids.has(entry.id))continue;const data=entry.data as Record<string,unknown>;
  const child=root.kind==='project'&&data.projectId===root.id||typeof data.taskId==='string'&&ids.has(data.taskId)||typeof data.boardId==='string'&&ids.has(data.boardId)||entry.kind==='edge'&&(ids.has(String(data.from))||ids.has(String(data.to)));
  if(child){ids.add(entry.id);changed=true;}
 }}
 const retained:Entry<Attachment>[]=[];
 for(const entry of entries){if(entry.kind!=='attachment'||!ids.has(entry.id))continue;
  const owner=entries.find(e=>e.kind==='board'&&!ids.has(e.id)&&boardUsesFile(e as Entry<Board>,entry.id));
  if(owner){ids.delete(entry.id);retained.push({...entry,revision:entry.revision+1,data:{...entry.data as Attachment,taskId:null,boardId:owner.id}} as Entry<Attachment>);}
 }
 return {deleted:entries.filter(e=>ids.has(e.id)),retained};
}
export function revisionSelection(entries:Entry[]):RevisionRef[]{return entries.map(({id,revision})=>({id,revision})).sort((a,b)=>a.id.localeCompare(b.id));}
