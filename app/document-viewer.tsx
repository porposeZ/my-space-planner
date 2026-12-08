"use client";
import {useEffect,useState} from 'react';
import {Download,FileText} from 'lucide-react';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {type Attachment,type Entry} from '@/lib/planner-model';
import {type OfflinePlanner} from '@/lib/offline-planner';

export function DocumentViewer({file,engine,onClose}:{file:Entry<Attachment>|null;engine:OfflinePlanner;onClose:()=>void}){
 const [url,setURL]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true,objectURL='';setURL('');setError('');if(file)void engine.file(file.id).then(blob=>{if(active){objectURL=URL.createObjectURL(blob);setURL(objectURL);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;if(objectURL)URL.revokeObjectURL(objectURL);};},[file?.id,engine]);
 const image=file&&['image/png','image/jpeg','image/webp','image/gif'].includes(file.data.type);
 return <Dialog open={!!file} onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="document-viewer"><DialogHeader><DialogTitle>{file?.data.name}</DialogTitle><DialogDescription>Документ из вашего пространства · {Math.ceil((file?.data.size||0)/1024)} КБ</DialogDescription></DialogHeader>{error?<p role="alert">{error}</p>:!url?<p role="status">Открываем файл…</p>:<><div className="document-preview">{image?<img src={url} alt={file?.data.name}/>:file?.data.type==='application/pdf'?<iframe src={url} title={file.data.name} sandbox="allow-same-origin"/>:<div className="document-placeholder"><FileText size={42}/><p>Этот формат открывается в приложении на вашем устройстве.</p></div>}</div><a className="document-download" href={url} download={file?.data.name}><Download size={18}/>Скачать документ</a></>}</DialogContent></Dialog>;
}
