import { z } from "zod";
export const statuses = { idea: "Идея", planned: "Запланировано", active: "В работе", waiting: "Ожидает", done: "Готово" } as const;
const title = z.string().trim().min(1).max(180), id = z.string().uuid(), notes = z.string().max(20000).default("");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s, "Некорректная дата");
const time = z.string().datetime({ offset: true });
export const projectSchema = z.object({ title, description: notes }).strict();
export const googleRefSchema = z.object({ spreadsheetId:z.string().regex(/^[a-zA-Z0-9_-]{20,100}$/), sheetName:z.string().trim().min(1).max(100), row:z.number().int().min(1).max(100000), column:z.number().int().min(1).max(26), expectedValue:z.string().max(5000), automatic:z.boolean() }).strict();
export const incomingSourceSchema=z.object({spreadsheetId:z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),sheetName:z.string().max(100),sheetId:z.number().int().nonnegative(),rowId:z.string().min(1).max(100),title:z.string().max(180),content:z.string().max(20000),url:z.string().url().nullable(),project:z.string().max(180),tags:z.array(z.string().max(30)).max(20),receivedAt:z.string().datetime()}).strict();
export const taskSchema = z.object({
  title, incoming:incomingSourceSchema.nullable().default(null), tags:z.array(z.string().trim().min(1).max(30)).max(20).default([]).refine(tags=>new Set(tags.map(tag=>tag.toLocaleLowerCase("ru-RU"))).size===tags.length,"Метки не должны повторяться"), googleRef:googleRefSchema.nullable().default(null), projectId: id.nullable().default(null), status: z.enum(["idea", "planned", "active", "waiting", "done"]).default("planned"),
  description: notes, stopped: notes, next: notes, plannedFor:day.nullable().optional(), due: day.nullable().default(null), reminderAt: time.nullable().default(null),
  checklist: z.array(z.object({ id, title, done: z.boolean() }).strict()).max(100).default([]),
  links: z.array(z.object({ id, title, url: z.string().url().max(3000).refine(s => ["http:", "https:"].includes(new URL(s).protocol)) }).strict()).max(50).default([]),
  x: z.number().min(0).max(5000).default(60), y: z.number().min(0).max(5000).default(60),
}).strict();
export const sessionSchema = z.object({ title, taskId: id.nullable().default(null), projectId: id.nullable().default(null), start: time, duration: z.number().int().min(5).max(1440), remind: z.number().int().min(0).max(10080), repeat: z.enum(["none", "daily", "weekdays", "mwf"]).default("none"), timeZone:z.string().max(100).refine(s=>{try{new Intl.DateTimeFormat("en",{timeZone:s});return true;}catch{return false;}},"Некорректный часовой пояс").default("Asia/Krasnoyarsk") }).strict();
export const habitSchema = z.object({
 title,days:z.enum(["daily","weekdays"]),completed:z.array(day).max(10000).default([]),
 weekdays:z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(days=>new Set(days).size===days.length,"Дни не должны повторяться").nullable().optional(),
 period:z.enum(["anytime","morning","afternoon","evening"]).optional(),startDate:day.nullable().optional(),skipped:z.array(day).max(10000).optional(),
}).strict().superRefine((habit,context)=>{if(new Set(habit.completed).size!==habit.completed.length||new Set(habit.skipped||[]).size!==(habit.skipped||[]).length)context.addIssue({code:z.ZodIssueCode.custom,message:"Дата уже отмечена"});if((habit.skipped||[]).some(date=>habit.completed.includes(date)))context.addIssue({code:z.ZodIssueCode.custom,message:"Один день нельзя выполнить и пропустить одновременно"});});
export const edgeSchema = z.object({ projectId: id, from: id, to: id }).strict().refine(s => s.from !== s.to, "Выберите две разные задачи");
const sceneLink=z.string().max(3000).refine(s=>{try{return ['http:','https:'].includes(new URL(s,'https://planner.invalid').protocol);}catch{return false;}},'Некорректная ссылка');
const sceneElement=z.object({id:z.string().min(1).max(200),type:z.enum(['rectangle','diamond','ellipse','line','arrow','freedraw','text','image','frame','magicframe','embeddable','iframe']),x:z.number().finite(),y:z.number().finite(),link:sceneLink.nullable().optional()}).passthrough();
export const boardSchema=z.object({
  title,projectId:id.nullable().default(null),elements:z.array(sceneElement).max(5000).default([]),
  appState:z.object({viewBackgroundColor:z.string().max(40).default('#ffffff'),scrollX:z.number().finite().default(0),scrollY:z.number().finite().default(0),zoom:z.object({value:z.number().min(0.1).max(30)}).default({value:1})}).strict().default({}),
  files:z.record(z.string().min(1).max(200),id).default({}),
  references:z.array(z.object({kind:z.enum(['task','project','attachment']),id}).strict()).max(5000).default([]),
}).strict().refine(data=>new TextEncoder().encode(JSON.stringify(data)).length<=2*1024*1024,'Доска слишком большая: сохраните часть рисунка отдельным файлом');
export const attachmentSchema = z.object({ taskId: id.nullable().default(null), boardId:id.nullable().default(null), name: z.string().max(255), type: z.string().max(100), size: z.number().int().min(1).max(20*1024*1024), key: z.string().max(300) });
export const schemas = { project: projectSchema, task: taskSchema, session: sessionSchema, habit: habitSchema, edge: edgeSchema, board:boardSchema };
export type Project = z.infer<typeof projectSchema>; export type Task = z.infer<typeof taskSchema>; export type Session = z.infer<typeof sessionSchema>; export type Habit = z.infer<typeof habitSchema>; export type Edge = z.infer<typeof edgeSchema>; export type Attachment = z.infer<typeof attachmentSchema>;
export type Board=z.infer<typeof boardSchema>;
export type Kind = keyof typeof schemas | "attachment";
export type Entry<T = Project | Task | Session | Habit | Edge | Attachment | Board> = { id: string; kind: Kind; revision: number; updatedAt: string; data: T };
export function dateKey(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
export function sessionOccurrences(entry: Entry<Session>, from: Date, to: Date): { entry: Entry<Session>; start: Date }[] {
  const first = new Date(entry.data.start), out: { entry: Entry<Session>; start: Date }[] = [];
  if (entry.data.repeat === "none") return first >= from && first < to ? [{ entry, start: first }] : [];
  const zone=entry.data.timeZone||'Asia/Krasnoyarsk';
  const parts=(date:Date)=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);return Object.fromEntries(p.map(x=>[x.type,x.value]));};
  const initial=parts(first), begin=parts(from);
  const day=new Date(Date.UTC(Number(begin.year),Number(begin.month)-1,Number(begin.day)));
  for(let i=0;i<370;i++,day.setUTCDate(day.getUTCDate()+1)){
    const target=Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),day.getUTCDate(),Number(initial.hour),Number(initial.minute));let at=target;
    for(let j=0;j<4;j++){const p=parts(new Date(at));const observed=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));const delta=target-observed;if(!delta)break;at+=delta;}
    const candidate=new Date(at),dow=day.getUTCDay();if(candidate>=to)break;
    const eligible=entry.data.repeat==='daily'||entry.data.repeat==='weekdays'&&dow>0&&dow<6||entry.data.repeat==='mwf'&&[1,3,5].includes(dow);
    if(candidate>=first&&candidate>=from&&eligible)out.push({entry,start:candidate});
  }
  return out;
}
export function calendarExport(entries: Entry<Session>[]) {
  const escape = (s: string) => s.replace(/\\/g,"\\\\").replace(/\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const zonedStamp=(date:Date,zone:string)=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date);const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return p.year+p.month+p.day+'T'+p.hour+p.minute+p.second;};
  const zones=new Set(entries.filter(e=>e.data.repeat!=='none').map(e=>e.data.timeZone||'Asia/Krasnoyarsk'));
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MySpace//Planner//RU", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for(const zone of zones){
    const year=Math.min(new Date().getUTCFullYear(),...entries.map(e=>new Date(e.data.start).getUTCFullYear()))-1;
    const offset=(at:number)=>{const local=zonedStamp(new Date(at),zone),utc=Date.UTC(Number(local.slice(0,4)),Number(local.slice(4,6))-1,Number(local.slice(6,8)),Number(local.slice(9,11)),Number(local.slice(11,13)),Number(local.slice(13,15)));return Math.round((utc-at)/60000);};
    const label=(minutes:number)=>(minutes<0?'-':'+')+String(Math.floor(Math.abs(minutes)/60)).padStart(2,'0')+String(Math.abs(minutes)%60).padStart(2,'0');
    let previousAt=Date.UTC(year,0,1),previous=offset(previousAt);
    lines.push('BEGIN:VTIMEZONE','TZID:'+zone,'X-LIC-LOCATION:'+zone,'BEGIN:STANDARD','DTSTART:'+zonedStamp(new Date(previousAt),zone),'TZOFFSETFROM:'+label(previous),'TZOFFSETTO:'+label(previous),'END:STANDARD');
    for(let month=1;month<=144;month++) {const at=Date.UTC(year,month,1),next=offset(at);if(next!==previous){let low=previousAt,high=at;while(high-low>60000){const mid=Math.floor((low+high)/120000)*60000;if(offset(mid)===previous)low=mid;else high=mid;}const kind=next>previous?'DAYLIGHT':'STANDARD';const localBefore=new Date(high+previous*60000);lines.push('BEGIN:'+kind,'DTSTART:'+stamp(localBefore).replace(/Z$/,''),'TZOFFSETFROM:'+label(previous),'TZOFFSETTO:'+label(next),'END:'+kind);}previous=next;previousAt=at;}
    lines.push('END:VTIMEZONE');
  }
  for (const entry of entries) { const s = entry.data, start = new Date(s.start);
    lines.push("BEGIN:VEVENT", `UID:${entry.id}@my-space`, `DTSTAMP:${stamp(new Date())}`, s.repeat==='none'?`DTSTART:${stamp(start)}`:`DTSTART;TZID=${s.timeZone||'Asia/Krasnoyarsk'}:${zonedStamp(start,s.timeZone||'Asia/Krasnoyarsk')}`, s.repeat==='none'?`DTEND:${stamp(new Date(+start+s.duration*60000))}`:`DTEND;TZID=${s.timeZone||'Asia/Krasnoyarsk'}:${zonedStamp(new Date(+start+s.duration*60000),s.timeZone||'Asia/Krasnoyarsk')}`, `SUMMARY:${escape(s.title)}`);
    if(s.repeat !== "none") lines.push("RRULE:FREQ=DAILY" + (s.repeat === "weekdays" ? ";BYDAY=MO,TU,WE,TH,FR" : s.repeat === "mwf" ? ";BYDAY=MO,WE,FR" : ""));
    lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(s.title)}`, `TRIGGER:-PT${s.remind}M`, "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(line => { let result="", part=""; for(const char of line) { if(new TextEncoder().encode(part+char).length>73){ result+=part+"\r\n"; part=" "; } part+=char; } return result+part; }).join("\r\n")+"\r\n";
}
