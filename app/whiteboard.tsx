"use client";
import {lazy,Suspense,useEffect,useState} from 'react';
import {PenTool,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {type Board,type Entry,type Project,type Task} from '@/lib/planner-model';
import {type OfflinePlanner} from '@/lib/offline-planner';
import {toast} from 'sonner';

const Editor=lazy(()=>{(window as Window & {EXCALIDRAW_ASSET_PATH?:string}).EXCALIDRAW_ASSET_PATH='/excalidraw/';return import('./whiteboard-editor');});
export default function Whiteboard({engine,entries,projectId=null,onTask,onProject}:{engine:OfflinePlanner;entries:Entry[];projectId?:string|null;onTask:(task:Entry<Task>)=>void;onProject:(id:string)=>void}){
 const [mounted,setMounted]=useState(false),[creating,setCreating]=useState(false);
 useEffect(()=>setMounted(true),[]);
 const board=entries.find(e=>e.kind==='board'&&(e.data as Board).projectId===projectId) as Entry<Board>|undefined;
 async function create(){setCreating(true);try{
  const project=entries.find(e=>e.id===projectId) as Entry<Project>|undefined;
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('my-space-board:'+engine.userId+':'+(projectId||'global')))).slice(0,16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''),id=hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
  await engine.upsert({id,kind:'board',revision:0,updatedAt:'',data:{title:project?'Доска · '+project.data.title:'Общее пространство',projectId,elements:[],appState:{viewBackgroundColor:'#f8faf7',scrollX:0,scrollY:0,zoom:{value:1}},files:{},references:[]}});
 }catch(e){toast.error((e as Error).message);}finally{setCreating(false);}}
 if(!board)return <div className="whiteboard-welcome"><div className="whiteboard-welcome-icon"><PenTool size={30}/></div><h2>Место для связей и идей</h2><p>Рисуйте от руки, добавляйте документы и изображения, соединяйте их стрелками. Задачи и файлы из приложения можно разместить здесь как ссылки.</p><Button onClick={()=>void create()} disabled={creating}><Plus size={18}/>{creating?'Создаём доску…':'Открыть свободную доску'}</Button><small>Доска сохраняется автоматически и доступна на ваших устройствах.</small></div>;
 return mounted?<Suspense fallback={<div className="whiteboard-loading" role="status">Загружаем инструменты рисования…</div>}><Editor key={board.id} board={board} engine={engine} entries={entries} onTask={onTask} onProject={onProject}/></Suspense>:null;
}
