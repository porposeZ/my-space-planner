"use client";
import {useEffect,useMemo,useState} from 'react';
import {Search,FileText,FolderOpen,CheckSquare,X,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {statuses,type Entry,type Task,type Attachment,type Project} from '@/lib/planner-model';
import {toast} from 'sonner';
const normalize=(text:string)=>text.toLocaleLowerCase('ru-RU').replace(/ё/g,'е').trim();
export function PlannerSearch({entries,onTask,onProject,onFile}:{entries:Entry[];onTask:(task:Entry<Task>)=>void;onProject:(id:string)=>void;onFile:(file:Entry<Attachment>)=>void}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[status,setStatus]=useState('all');
 useEffect(()=>{const shortcut=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setOpen(value=>!value);}};window.addEventListener('keydown',shortcut);return()=>window.removeEventListener('keydown',shortcut);},[]);
 const projects=entries.filter(e=>e.kind==='project') as Entry<Project>[];
 const tasks=entries.filter(e=>e.kind==='task') as Entry<Task>[];
 const results=useMemo(()=>{
  const words=normalize(query).split(/\s+/).filter(Boolean);
  const matches=(text:string)=>words.every(word=>normalize(text).includes(word));
  return entries.filter(entry=>{
   if(entry.kind==='task'){const task=entry.data as Task,project=projects.find(p=>p.id===task.projectId);return (status==='all'||task.status===status)&&matches([task.title,task.incoming?.content||"",task.incoming?.project||"",task.description,task.stopped,task.next,task.tags?.join(' ')||'',project?.data.title||'',task.checklist.map(c=>c.title).join(' '),task.links.map(l=>l.title+' '+l.url).join(' ')].join(' '));}
   if(status!=='all')return false;
   if(entry.kind==='project'){const project=entry.data as Project;return matches(project.title+' '+project.description);}
   if(entry.kind==='attachment'){const file=entry.data as Attachment,task=tasks.find(t=>t.id===file.taskId);return matches(file.name+' '+(task?.data.title||'Доска'));}
   return false;
  }).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 },[entries,query,status]);
 function choose(entry:Entry){if(entry.kind==='project')onProject(entry.id);else if(entry.kind==='attachment')onFile(entry as Entry<Attachment>);else if(entry.kind==='task')onTask(entry as Entry<Task>);setOpen(false);}
 return <><Button variant="ghost" size="icon" aria-label="Поиск по задачам, проектам и файлам" title="Поиск · Ctrl/⌘ K" onClick={()=>setOpen(true)}><Search size={19}/></Button><Dialog open={open} onOpenChange={setOpen}><DialogContent className="search-dialog"><DialogHeader><DialogTitle>Найти в пространстве</DialogTitle><DialogDescription>Задачи, проекты, заметки, метки и названия файлов. Работает без интернета.</DialogDescription></DialogHeader><Input autoFocus type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Например, AI-support, магазин или документ" aria-label="Поисковый запрос"/><Select value={status} onValueChange={setStatus}><SelectTrigger aria-label="Фильтр статуса"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">Все записи и статусы</SelectItem>{Object.entries(statuses).map(([value,label])=><SelectItem value={value} key={value}>{label}</SelectItem>)}</SelectContent></Select><p className="search-count" role="status">Найдено: {results.length}{results.length>100?' · показаны первые 100':''}</p><div className="search-results">{results.slice(0,100).map(entry=>{const data=entry.data as any,project=entry.kind==='task'?projects.find(p=>p.id===data.projectId):null;const Icon=entry.kind==='project'?FolderOpen:entry.kind==='attachment'?FileText:CheckSquare;return <button key={entry.id} className="search-result" onClick={()=>choose(entry)}><Icon size={19}/><span><strong>{data.title||data.name}</strong><small>{entry.kind==='project'?'Проект':entry.kind==='attachment'?data.boardId?'Файл доски':'Вложение · '+(tasks.find(t=>t.id===data.taskId)?.data.title||'Задача'):statuses[data.status as keyof typeof statuses]+' · '+(project?.data.title||'Личное')}{data.tags?.length?' · '+data.tags.join(', '):''}</small></span></button>;})}{!results.length&&<p className="search-empty">Ничего не найдено. Попробуйте другой запрос или статус.</p>}</div></DialogContent></Dialog></>;
}
export function TagEditor({tags,onChange}:{tags:string[];onChange:(tags:string[])=>void}){
 const [text,setText]=useState('');
 function add(){const value=text.trim();if(!value)return;if(value.length>30){toast.error('Метка должна быть не длиннее 30 символов');return;}if(tags.some(t=>normalize(t)===normalize(value))){setText('');return;}if(tags.length>=20){toast.error('Можно добавить до 20 меток');return;}onChange([...tags,value]);setText('');}
 return <div className="tag-editor"><h3>Метки</h3><div className="task-tags">{tags.map(tag=><span key={tag}>{tag}<Button type="button" size="icon" variant="ghost" aria-label={'Убрать метку '+tag} onClick={()=>onChange(tags.filter(t=>t!==tag))}><X size={13}/></Button></span>)}</div><div className="inline-add"><Input value={text} maxLength={30} onChange={event=>setText(event.target.value)} onBlur={add} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();add();}}} placeholder="Работа, личное, AI-support…" aria-label="Новая метка"/><Button type="button" variant="outline" aria-label="Добавить метку" onClick={add}><Plus size={16}/></Button></div></div>;
}
