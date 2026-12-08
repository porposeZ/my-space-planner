export const FINANCE_ZONE = 'Asia/Krasnoyarsk';
export const categories = ['Без категории','Продукты','Кафе и доставка','Транспорт','Дом','Здоровье','Связь и интернет','Кредит','Развлечения','Покупки','Другое'];
export function financeDay(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:FINANCE_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);}
export function addDay(day,n){return new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);}
export function validDay(day){return typeof day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&!Number.isNaN(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;}
export function monthDay(month,day){const [year,m]=month.split('-').map(Number);return `${month}-${String(Math.min(day,new Date(Date.UTC(year,m,0)).getUTCDate())).padStart(2,'0')}`;}
export function nextMonth(month,n=1){return new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7))-1+n,1)).toISOString().slice(0,7);}
export function moneyMinor(value){const text=String(value).trim().replace(',','.');if(!/^-?\d+(\.\d{1,2})?$/.test(text))throw new Error('Введите сумму с точностью до копеек.');const negative=text.startsWith('-'),[rub,kop='']=text.replace('-','').split('.');const result=(Number(rub)*100+Number(kop.padEnd(2,'0')))*(negative?-1:1);if(!Number.isSafeInteger(result)||Math.abs(result)>1e12)throw new Error('Слишком большая сумма.');return result;}
/** @returns {import('./finance-types').FinanceState} */
export function initialFinance(){return {settings:{incomes:[{id:'salary',title:'Основной доход',amount:3500000,day:4},{id:'extra',title:'Второй доход',amount:1000000,day:19}],bills:[{id:'credit',title:'Кредит',amount:2600000,day:null},{id:'mobile',title:'Сотовая связь',amount:30000,day:null},{id:'internet',title:'Интернет',amount:100000,day:null}],cushion:null,opening:null,startDay:null,paidReviewedMonth:null},transactions:[],bank:{lastSuccess:null,lastAttempt:null,error:null,statementBalance:null,balanceDay:null,accountLabel:null,scannedThrough:null},receipts:[]};}
/** @param {import('./finance-types').FinanceState} state */
export function activeTransactions(state){return state.transactions.filter(t=>!t.duplicateOf&&t.status!=='cancelled');}
/** @param {import('./finance-types').FinanceState} state */
export function schedule(state,today=financeDay(),days=62){const rows=[];const through=addDay(today,days),start=state.settings.startDay||today;const all=activeTransactions(state);for(let month=start.slice(0,7);month<=through.slice(0,7);month=nextMonth(month)){for(const [type,rules] of [['income',state.settings.incomes],['bill',state.settings.bills]])for(const rule of rules){if(!rule.day)continue;const day=monthDay(month,rule.day),key=rule.id+':'+month;if(day<start||day>through)continue;const matched=all.filter(t=>t.status==='posted'&&(type==='income'?t.kind==='income'&&t.incomeKey===key:t.kind==='expense'&&t.billKey===key));const paid=matched.reduce((n,t)=>n+t.amount-all.filter(r=>r.kind==='refund'&&r.status==='posted'&&r.linkedId===t.id).reduce((n,r)=>n+r.amount,0),0);rows.push({type,id:rule.id,key,title:rule.title,day,amount:rule.amount,paid,remaining:Math.max(0,rule.amount-paid)});}}return rows.sort((a,b)=>a.day.localeCompare(b.day)||a.type.localeCompare(b.type));}
/** @param {import('./finance-types').FinanceState} state */
export function budget(state,now=new Date()){
 const today=financeDay(now),s=state.settings,all=activeTransactions(state),rows=schedule(state,today),issues=[];
 if(!s.opening)issues.push('Укажите все доступные деньги на сейчас.');
 if(s.cushion===null)issues.push('Укажите неприкосновенную сумму — можно 0 ₽.');
 if(s.bills.some(b=>b.day===null))issues.push('Укажите даты обязательных платежей.');
 if(s.paidReviewedMonth!==today.slice(0,7))issues.push('Проверьте оплаченные счета этого месяца.');
 const unresolved=all.filter(t=>t.source==='alfa'&&!t.reviewed&&(t.kind==='income'||!t.merchant));
 if(unresolved.length)issues.push('Разберите входящие операции банка: доход, возврат или свой перевод.');
 const o=s.opening,uncovered=all.filter(t=>o&&!o.covered.includes(t.id)&&!t.includedInOpening);
 const historicBank=uncovered.filter(t=>t.source==='alfa'&&t.at<=o.at);
 if(historicBank.length)issues.push('После загрузки истории подтвердите текущий остаток, чтобы не учесть старые операции дважды.');
 const delta=uncovered.filter(t=>t.source!=='alfa'||t.at>o.at).reduce((n,t)=>n+(t.kind==='transfer'||t.status==='pending'&&t.kind!=='expense'?0:(t.kind==='expense'?-t.amount:t.amount)),0);
 const holdDelta=Object.entries(o?.pending||{}).reduce((sum,[id,prior])=>{const t=state.transactions.find(t=>t.id===id);if(!t)return sum;const active=t.status!=='cancelled'&&!t.duplicateOf;if(prior.kind==='expense')return sum+prior.amount-(active&&t.kind==='expense'?t.amount:0);return sum+(active&&t.status==='posted'&&['income','refund'].includes(t.kind)?t.amount:0);},0);
 const balance=o?o.amount+delta+holdDelta:null;
 const nextIncome=rows.find(r=>r.type==='income'&&r.remaining>0&&r.day>today)||null;
 const lateIncome=rows.filter(r=>r.type==='income'&&r.remaining>0&&r.day<=today);
 const until=nextIncome?.day||addDay(today,30),days=Math.max(1,Math.round((Date.parse(until)-Date.parse(today))/86400000));
 const reserve=rows.filter(r=>r.type==='bill'&&r.day<until).reduce((n,r)=>n+r.remaining,0);
 const futureBills=rows.filter(r=>r.type==='bill');
 // Future income is only a scenario, never part of the available balance. Reserve today's
 // contribution when later income cannot cover an upcoming bill; process bills before income.
 let future=-rows.filter(r=>r.type==='bill'&&r.day<today).reduce((n,r)=>n+r.remaining,0),needed=reserve;
 for(let d=today;d<=addDay(today,62);d=addDay(d,1)){
  const bills=futureBills.filter(r=>r.day===d).reduce((n,r)=>n+r.remaining,0);
  future-=bills;needed=Math.max(needed,-future);
  if(d>today)future+=rows.filter(r=>r.type==='income'&&r.day===d).reduce((n,r)=>n+r.remaining,0);
 }
 const protectedAmount=Math.max(reserve,needed),free=balance===null?null:balance-(s.cushion||0)-protectedAmount;
 const todayExpense=all.filter(t=>t.day===today&&t.kind==='expense').reduce((n,t)=>n+t.amount,0),todayRefund=all.filter(t=>t.day===today&&t.kind==='refund'&&t.status==='posted').reduce((n,t)=>n+t.amount,0);
 const discretionary=all.filter(t=>t.day===today&&t.kind==='expense'&&!t.billKey).reduce((n,t)=>n+t.amount,0)-all.filter(t=>t.day===today&&t.kind==='refund'&&t.status==='posted'&&!state.transactions.find(x=>x.id===t.linkedId)?.billKey).reduce((n,t)=>n+t.amount,0);
 const daily=issues.length?null:Math.max(0,Math.min(free,Math.floor((free+discretionary)/days)-discretionary));
 const missing=balance===null?null:Math.max(0,-free);
 const stale=!!state.bank.lastSuccess&&(+now-Date.parse(state.bank.lastSuccess)>6*3600000||state.bank.scannedThrough!==today);
 return {today,balance,reserve:protectedAmount,free,daily,todayExpense,todayRefund,nextIncome,lateIncome,days,issues,missing,stale,rows,unresolved:unresolved.length};
}
/** @param {import('./finance-types').FinanceState} state */
export function analysis(state,today=financeDay()){
 const all=activeTransactions(state).filter(t=>t.day<=today),month=today.slice(0,7),previous=nextMonth(month,-1),day=Number(today.slice(-2));
 const spend=t=>t.kind==='expense'?t.amount:t.kind==='refund'&&t.status==='posted'?-t.amount:0;
 const totals=Object.fromEntries(categories.map(c=>[c,all.filter(t=>t.day.startsWith(month)&&t.category===c).reduce((n,t)=>n+spend(t),0)]));
 const current=all.filter(t=>t.day.startsWith(month)).reduce((n,t)=>n+spend(t),0),before=all.filter(t=>t.day.startsWith(previous)&&Number(t.day.slice(-2))<=day).reduce((n,t)=>n+spend(t),0);
 const trend=Array.from({length:7},(_,i)=>{const date=addDay(today,i-6);return {day:date,amount:all.filter(t=>t.day===date).reduce((n,t)=>n+spend(t),0)};});
 const tips=[];for(const category of ['Кафе и доставка','Развлечения','Покупки'])if(totals[category]>0)tips.push({category,amount:totals[category],saving:Math.floor(totals[category]/5)});
 return {totals,current,before,trend,tips:tips.sort((a,b)=>b.amount-a.amount).slice(0,2)};
}
/** Stable IDs only: no heuristic collapse of two equal purchases. Manual corrections survive sync.
 * @param {import('./finance-types').FinanceTransaction[]} old
 * @param {import('./finance-types').FinanceTransaction[]} incoming */
export function mergeTransactions(old,incoming){const map=new Map(old.map(t=>[t.id,t]));for(const t of incoming){const prior=map.get(t.id);map.set(t.id,prior?{...t,category:prior.category,kind:prior.reviewed?prior.kind:t.kind,reviewed:prior.reviewed,note:prior.note,incomeKey:prior.incomeKey,billKey:prior.billKey,linkedId:prior.linkedId,duplicateOf:prior.duplicateOf,includedInOpening:prior.includedInOpening}:t);}return [...map.values()].sort((a,b)=>b.at.localeCompare(a.at)||a.id.localeCompare(b.id));}
