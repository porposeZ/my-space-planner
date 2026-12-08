"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {Excalidraw,MainMenu,convertToExcalidrawElements,CaptureUpdateAction} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type {ExcalidrawImperativeAPI,AppState,BinaryFiles,BinaryFileData,NormalizedZoomValue} from '@excalidraw/excalidraw/types';
import type {ExcalidrawElement,FileId} from '@excalidraw/excalidraw/element/types';
import {FilePlus2,Link2,Maximize2,Minimize2,Save,Search,FileText,CheckSquare,FolderOpen} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {DocumentViewer} from './document-viewer';
import {boardSchema,type Attachment,type Board,type Entry,type Project,type Task} from '@/lib/planner-model';
import {type OfflinePlanner} from '@/lib/offline-planner';
import {freeBoardPoint} from '@/lib/board-placement';
import {toast} from 'sonner';

type Snapshot={elements:readonly ExcalidrawElement[];appState:Board['appState'];files:BinaryFiles};
const dataURL=(blob:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Не удалось прочитать изображение'));reader.readAsDataURL(blob);});
const refLink=(kind:string,id:string)=>'/?'+(kind==='attachment'?'file':kind)+'='+encodeURIComponent(id);
const sceneState=(state:AppState):Board['appState']=>({viewBackgroundColor:state.viewBackgroundColor,scrollX:state.scrollX,scrollY:state.scrollY,zoom:{value:state.zoom.value}});
const editorState=(state:Board['appState'])=>({...state,zoom:{value:state.zoom.value as NormalizedZoomValue}});
const sceneKey=(elements:readonly ExcalidrawElement[],appState:Board['appState'])=>JSON.stringify([elements,appState]);

export default function WhiteboardEditor({board,engine,entries,onTask,onProject}:{board:Entry<Board>;engine:OfflinePlanner;entries:Entry[];onTask:(task:Entry<Task>)=>void;onProject:(id:string)=>void}){
 const [api,setAPI]=useState<ExcalidrawImperativeAPI|null>(null),[initial,setInitial]=useState<{elements:ExcalidrawElement[];appState:ReturnType<typeof editorState>;files:BinaryFiles}|null>(null);
 const [picker,setPicker]=useState(false),[query,setQuery]=useState(''),[full,setFull]=useState(false),[status,setStatus]=useState('Открываем доску…'),[file,setFile]=useState<Entry<Attachment>|null>(null),[working,setWorking]=useState(false),[fileWarning,setFileWarning]=useState('');
 const current=useRef(board),entryList=useRef(entries),snapshot=useRef<Snapshot|null>(null),fileMap=useRef({...board.data.files}),savedKey=useRef(''),dirty=useRef(false),saving=useRef(false),mounted=useRef(true),timer=useRef<ReturnType<typeof setTimeout>|null>(null),input=useRef<HTMLInputElement>(null);
 entryList.current=entries;
 const loadFiles=useCallback(async(data:Board)=>{
  const files:BinaryFiles={};if(mounted.current)setFileWarning('');
  await Promise.all(Object.entries(data.files).map(async([id,attachmentId])=>{try{const attachment=entryList.current.find(e=>e.id===attachmentId) as Entry<Attachment>|undefined;if(!attachment)throw new Error('Файл не найден');const blob=await engine.file(attachmentId);files[id]={id:id as FileId,dataURL:await dataURL(blob) as BinaryFileData['dataURL'],mimeType:attachment.data.type as BinaryFileData['mimeType'],created:Date.parse(attachment.updatedAt)||Date.now()};}catch{if(mounted.current)setFileWarning('Часть изображений недоступна. Подключитесь к интернету и откройте доску заново.');}}));
  return files;
 },[engine]);

 const persist=useCallback(async()=>{
  if(saving.current||!dirty.current||!snapshot.current)return;
  if(engine.state.operations.some(o=>o.entry.id===current.current.id&&o.state==='blocked')){if(mounted.current)setStatus('Выберите версию доски в синхронизации');return;}
  saving.current=true;
  const shot=snapshot.current,key=sceneKey(shot.elements,shot.appState);
  if(mounted.current)setStatus('Сохраняем…');
  try{
   const visible=shot.elements.filter(e=>!e.isDeleted),usedFiles=new Set(visible.flatMap(e=>e.type==='image'&&e.fileId?[e.fileId]:[]));
   for(const id of usedFiles){
    if(fileMap.current[id]&&engine.state.entries.some(e=>e.id===fileMap.current[id]))continue;
    const binary=shot.files[id];if(!binary)throw new Error('Изображение не загружено. Подключитесь к интернету и откройте доску ещё раз.');
    const blob=await(await fetch(binary.dataURL)).blob();
    const extension=binary.mimeType.split('/')[1]?.replace('jpeg','jpg')||'png';
    const attachment=await engine.upload(current.current.id,new File([blob],'Рисунок-'+id.slice(0,8)+'.'+extension,{type:binary.mimeType}),'board');
    fileMap.current[id]=attachment.id;
   }
   const refs=new Map<string,Board['references'][number]>();
   for(const element of visible){const ref=element.customData?.plannerRef as Board['references'][number]|undefined;if(ref&&engine.state.entries.some(e=>e.id===ref.id&&e.kind===ref.kind))refs.set(ref.kind+ref.id,ref);}
   const data=boardSchema.parse({...current.current.data,elements:shot.elements,appState:shot.appState,files:Object.fromEntries([...usedFiles].filter(id=>fileMap.current[id]).map(id=>[id,fileMap.current[id]])),references:[...refs.values()]});
   current.current=await engine.upsert({...current.current,data}) as Entry<Board>;
   savedKey.current=key;
   dirty.current=!!snapshot.current&&sceneKey(snapshot.current.elements,snapshot.current.appState)!==key;
   if(mounted.current)setStatus(dirty.current?'Есть изменения':'Сохранено на устройстве');
  }catch(e){dirty.current=true;if(mounted.current){setStatus('Не сохранено: '+(e instanceof Error?e.message:'повторите сохранение'));}}
  finally{saving.current=false;}
 },[engine]);
 const schedule=useCallback(()=>{if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>{void persist().then(()=>{if(dirty.current&&mounted.current&&!engine.state.operations.some(o=>o.state==='blocked'&&o.entry.id===current.current.id))timer.current=setTimeout(()=>void persist(),2000);});},800);},[persist,engine]);

 useEffect(()=>{mounted.current=true;let cancelled=false;void loadFiles(board.data).then(files=>{if(cancelled)return;savedKey.current=sceneKey(board.data.elements as ExcalidrawElement[],board.data.appState);setInitial({elements:board.data.elements as ExcalidrawElement[],appState:editorState(board.data.appState),files});setStatus('Сохранено');});
  const flush=()=>void persist();const guard=(e:BeforeUnloadEvent)=>{if(dirty.current){void persist();e.preventDefault();e.returnValue='';}};
  window.addEventListener('pagehide',flush);window.addEventListener('beforeunload',guard);
  return()=>{cancelled=true;mounted.current=false;if(timer.current)clearTimeout(timer.current);void persist();window.removeEventListener('pagehide',flush);window.removeEventListener('beforeunload',guard);};
 // The scene is loaded once; subsequent remote revisions are handled below.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[board.id,loadFiles,persist]);

 useEffect(()=>{if(!api||dirty.current||saving.current||board.revision===current.current.revision&&sceneKey(board.data.elements as ExcalidrawElement[],board.data.appState)===savedKey.current)return;
  let active=true;const data=board.data;
  void loadFiles(data).then(files=>{if(!active||dirty.current||saving.current)return;current.current=board;fileMap.current={...data.files};savedKey.current=sceneKey(data.elements as ExcalidrawElement[],data.appState);api.addFiles(Object.values(files));api.updateScene({elements:data.elements as ExcalidrawElement[],appState:editorState(data.appState),captureUpdate:CaptureUpdateAction.NEVER});});
  return()=>{active=false;};
 },[api,board,loadFiles]);

 function changed(elements:readonly ExcalidrawElement[],appState:AppState,files:BinaryFiles){
  const state=sceneState(appState),key=sceneKey(elements,state);snapshot.current={elements,appState:state,files};
  if(key===savedKey.current)return;dirty.current=true;setStatus('Есть изменения');schedule();
 }
 function center(width=300,height=116){if(!api)return {x:100,y:100};const state=api.getAppState();return freeBoardPoint({x:-state.scrollX+state.width/state.zoom.value/2-width/2,y:-state.scrollY+state.height/state.zoom.value/2-height/2},api.getSceneElements(),width,height);}
 function openReference(entry:Entry){if(entry.kind==='task')onTask(entry as Entry<Task>);if(entry.kind==='project')onProject(entry.id);if(entry.kind==='attachment')setFile(entry as Entry<Attachment>);}
 function addReference(entry:Entry){if(!api)return;const kind=entry.kind as 'task'|'project'|'attachment',data=entry.data as Task|Project|Attachment,title='name' in data?data.name:data.title,label=kind==='task'?'Задача':kind==='project'?'Проект':'Документ';const point=center();
  const created=convertToExcalidrawElements([{type:'rectangle',...point,width:300,height:116,backgroundColor:'#e8f1e8',fillStyle:'solid',strokeColor:'#34533a',roughness:0,roundness:{type:3},link:refLink(kind,entry.id),customData:{plannerRef:{kind,id:entry.id}},label:{text:label+'\n'+title,fontSize:18,fontFamily:2,strokeColor:'#244f3b'}}]);
  api.setActiveTool({type:'selection'});api.updateScene({appState:{selectedElementIds:Object.fromEntries(created.map(e=>[e.id,true]))},elements:[...api.getSceneElements(),...created],captureUpdate:CaptureUpdateAction.IMMEDIATELY});setPicker(false);setQuery('');
 }
 async function addExisting(entry:Entry){
  if(entry.kind!=='attachment'||!['image/png','image/jpeg','image/webp','image/gif','image/svg+xml'].includes((entry.data as Attachment).type)){addReference(entry);return;}
  if(!api)return;setWorking(true);
  try{const attachment=entry as Entry<Attachment>,blob=await engine.file(entry.id),url=await dataURL(blob),id=entry.id as FileId;
   const dimensions=await new Promise<{width:number;height:number}>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve({width:image.naturalWidth,height:image.naturalHeight});image.onerror=()=>reject(new Error('Не удалось открыть изображение'));image.src=url;});
   fileMap.current[id]=entry.id;api.addFiles([{id,dataURL:url as BinaryFileData['dataURL'],mimeType:attachment.data.type as BinaryFileData['mimeType'],created:Date.now()}]);const scale=Math.min(1,440/dimensions.width,320/dimensions.height);
   const elements=convertToExcalidrawElements([{type:'image',...center(dimensions.width*scale,dimensions.height*scale),width:dimensions.width*scale,height:dimensions.height*scale,fileId:id,status:'saved',link:refLink('attachment',entry.id),customData:{plannerRef:{kind:'attachment',id:entry.id}}}]);
   api.setActiveTool({type:'selection'});api.updateScene({appState:{selectedElementIds:Object.fromEntries(elements.map(e=>[e.id,true]))},elements:[...api.getSceneElements(),...elements],captureUpdate:CaptureUpdateAction.IMMEDIATELY});setPicker(false);setQuery('');
  }catch(e){toast.error((e as Error).message);}finally{setWorking(false);}
 }
 async function upload(file:File){if(!api)return;setWorking(true);try{
  if(!file.size||file.size>20*1024*1024)throw new Error('Выберите файл размером до 20 МБ.');
  const attachment=await engine.upload(current.current.id,file,'board') as Entry<Attachment>;
  if(['image/png','image/jpeg','image/webp','image/gif','image/svg+xml'].includes(file.type)){
   const url=await dataURL(file);const dimensions=await new Promise<{width:number;height:number}>((resolve,reject)=>{const image=new Image();image.onload=()=>resolve({width:image.naturalWidth,height:image.naturalHeight});image.onerror=()=>reject(new Error('Не удалось открыть изображение'));image.src=url;});
   const id=attachment.id as FileId;fileMap.current[id]=attachment.id;api.addFiles([{id,dataURL:url as BinaryFileData['dataURL'],mimeType:file.type as BinaryFileData['mimeType'],created:Date.now()}]);const scale=Math.min(1,440/dimensions.width,320/dimensions.height);
   const elements=convertToExcalidrawElements([{type:'image',...center(dimensions.width*scale,dimensions.height*scale),width:dimensions.width*scale,height:dimensions.height*scale,fileId:id,status:'saved',link:refLink('attachment',attachment.id),customData:{plannerRef:{kind:'attachment',id:attachment.id}}}]);api.setActiveTool({type:'selection'});api.updateScene({appState:{selectedElementIds:Object.fromEntries(elements.map(e=>[e.id,true]))},elements:[...api.getSceneElements(),...elements],captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  }else addReference(attachment);
 }catch(e){toast.error((e as Error).message);}finally{setWorking(false);}}
 const normalized=query.toLocaleLowerCase('ru-RU');
 const choices=entries.filter(e=>['task','project','attachment'].includes(e.kind)).filter(e=>{const data=e.data as {title?:string;name?:string};return (data.title||data.name||'').toLocaleLowerCase('ru-RU').includes(normalized);});
 const attachments=entries.filter(e=>e.kind==='attachment'&&(e.data as Attachment).boardId===board.id) as Entry<Attachment>[];
 return <section className={'whiteboard-shell'+(full?' whiteboard-full':'')} aria-label="Свободная доска"><div className="whiteboard-actions"><div className="whiteboard-action-buttons"><Button variant="outline" onClick={()=>setPicker(true)} disabled={!api||working}><Link2 size={17}/>Из пространства</Button><Button variant="outline" onClick={()=>input.current?.click()} disabled={!api||working}><FilePlus2 size={17}/>{working?'Добавляем…':'Файл или рисунок'}</Button><input ref={input} type="file" hidden onChange={event=>{const file=event.target.files?.[0];if(file)void upload(file);event.target.value='';}}/></div><div className="whiteboard-save"><span role="status">{status}</span><Button variant="ghost" size="icon" aria-label="Сохранить доску" onClick={()=>void persist()} disabled={!api}><Save size={17}/></Button><Button variant="ghost" size="icon" aria-label={full?'Свернуть доску':'Развернуть доску'} onClick={()=>setFull(v=>!v)}>{full?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</Button></div></div>{fileWarning&&<p className="board-warning" role="status">{fileWarning}</p>}<div className="whiteboard-canvas">{initial?<Excalidraw initialData={initial} excalidrawAPI={setAPI} onChange={changed} langCode="ru-RU" theme="light" autoFocus={false} UIOptions={{canvasActions:{loadScene:true,saveToActiveFile:false,export:{saveFileToDisk:true},toggleTheme:false}}} onLinkOpen={(element,event)=>{const link=element.link;if(!link)return;const target=new URL(link,window.location.origin);if(target.origin!==window.location.origin)return;const taskId=target.searchParams.get('task'),fileId=target.searchParams.get('file'),projectId=target.searchParams.get('project');if(!taskId&&!fileId&&!projectId)return;event.preventDefault();const entry=entryList.current.find(e=>e.id===(taskId||fileId||projectId));if(!entry){toast.error('Эта запись была удалена');return;}openReference(entry);}}><MainMenu><MainMenu.DefaultItems.LoadScene/><MainMenu.DefaultItems.SaveToActiveFile/><MainMenu.DefaultItems.Export/><MainMenu.DefaultItems.SaveAsImage/><MainMenu.DefaultItems.ClearCanvas/><MainMenu.Separator/><MainMenu.DefaultItems.ChangeCanvasBackground/></MainMenu></Excalidraw>:<div className="whiteboard-loading">Открываем рисунки и вложения…</div>}</div><div className="whiteboard-help"><span>V — выбор · P — карандаш · A — стрелка · пробел + перетаскивание — движение</span><span>Ссылку на карточке открывайте по значку ↗</span></div>{board.data.references.length>0&&<details className="whiteboard-files"><summary>Связанные записи · {board.data.references.length}</summary><div>{board.data.references.map(ref=>{const entry=entries.find(e=>e.id===ref.id);if(!entry)return <small key={ref.id}>Запись удалена</small>;const data=entry.data as {title?:string;name?:string};return <button key={ref.id} onClick={()=>openReference(entry)}><Link2 size={16}/>{data.title||data.name}</button>;})}</div></details>}{attachments.length>0&&<details className="whiteboard-files"><summary>Файлы этой доски · {attachments.length}</summary><div>{attachments.map(attachment=><button key={attachment.id} onClick={()=>setFile(attachment)}><FileText size={16}/>{attachment.data.name}</button>)}</div><small>Удаление объекта с холста сохраняет его файл здесь.</small></details>}
 <Dialog open={picker} onOpenChange={setPicker}><DialogContent className="board-picker"><DialogHeader><DialogTitle>Добавить из пространства</DialogTitle><DialogDescription>Выберите задачу, проект или уже загруженный документ. Карточка будет ссылаться на оригинал.</DialogDescription></DialogHeader><div className="board-picker-search"><Search size={18}/><Input aria-label="Найти документ или задачу" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Название файла, задачи или проекта"/></div><div className="board-picker-results">{choices.slice(0,100).map(entry=>{const data=entry.data as {title?:string;name?:string},Icon=entry.kind==='attachment'?FileText:entry.kind==='task'?CheckSquare:FolderOpen;return <button key={entry.id} disabled={working} onClick={()=>void addExisting(entry)}><Icon size={19}/><span><strong>{data.title||data.name}</strong><small>{entry.kind==='attachment'?'Документ':entry.kind==='task'?'Задача':'Проект'}</small></span></button>;})}{!choices.length&&<p>Ничего не найдено. Загрузите новый файл или измените запрос.</p>}</div></DialogContent></Dialog><DocumentViewer file={file} engine={engine} onClose={()=>setFile(null)}/></section>;
}
