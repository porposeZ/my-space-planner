"use client";
import {useEffect,useRef,useState} from "react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {requestJSON} from "@/lib/offline-planner";

type BankState={state:"configured"|"server-configured"|"disconnected"|"unavailable",accountLast4?:string};
const endpoint="/api/settings/alfa";
export function AlfaSettings(){
  const [bank,setBank]=useState<BankState|null>(null),[busy,setBusy]=useState(false);
  const [number,setNumber]=useState(""),[token,setToken]=useState("");
  const [message,setMessage]=useState(""),[error,setError]=useState("");
  const cert=useRef<HTMLInputElement>(null),key=useRef<HTMLInputElement>(null);
  useEffect(()=>{requestJSON(endpoint).then(setBank).catch(()=>setError("Не удалось загрузить состояние подключения."));},[]);
  function clear(){setNumber("");setToken("");if(cert.current)cert.current.value="";if(key.current)key.current.value="";}
  async function run(kind:"check"|"save"|"remove"){
    setBusy(true);setMessage("");setError("");
    try{
      if(kind==="remove"){setBank(await requestJSON(endpoint,{method:"DELETE"}));clear();setMessage("Доступ к банку отключён. Ранее импортированные записи не удалены.");return;}
      const certFile=cert.current?.files?.[0],keyFile=key.current?.files?.[0];
      if(!certFile||!keyFile||certFile.size>20000||keyFile.size>20000)throw new Error("Выберите сертификат и закрытый ключ в PEM (до 20 КБ каждый).");
      const payload={accountNumber:number,apiKey:token,cert:await certFile.text(),key:await keyFile.text()};
      const result=await requestJSON(kind==="check"?endpoint+"/check":endpoint,{method:kind==="check"?"POST":"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      if(kind==="check")setMessage("Формат, срок сертификата и соответствие ключа проверены. Запрос в банк не отправлен.");
      else {setBank(result);clear();setMessage("Подключение сохранено. Разрешения банка проверятся при чтении выписки.");}
    } catch(e){setError(e instanceof Error?e.message:"Не удалось изменить настройку.");}
    finally {setBusy(false);}
  }
  return <section className="surface setting" aria-labelledby="integrations-alfa">
    <h2 id="integrations-alfa">Финансы · Альфа-Банк</h2>
    <p>Только выписки по счёту юридического лица или ИП: операции и остаток. Платежей и переводов нет.</p>
    <p>{bank?.state==="configured"?"Сохранено · счёт •"+bank.accountLast4:bank?.state==="server-configured"?"Задано на сервере":bank?.state==="unavailable"?"Не удалось прочитать сохранённые настройки":bank?"Не подключено":"Загрузка…"}</p>
    <form onSubmit={e=>{e.preventDefault();void run("save");}} autoComplete="off">
      <label className="field"><span>Номер счёта (20 цифр)</span><Input inputMode="numeric" pattern="[0-9]{20}" maxLength={20} required value={number} onChange={e=>setNumber(e.target.value)}/></label>
      <label className="field"><span>Ключ Alfa API</span><Input type="password" autoComplete="new-password" minLength={12} maxLength={512} required value={token} onChange={e=>setToken(e.target.value)}/></label>
      <label className="field"><span>TLS-сертификат PEM</span><Input type="file" accept=".pem,.crt" ref={cert} required/></label>
      <label className="field"><span>Закрытый TLS-ключ PEM без пароля</span><Input type="file" accept=".pem,.key" ref={key} required/></label>
      <div className="connection-buttons"><Button type="button" variant="outline" disabled={busy} onClick={()=>void run("check")}>Проверить настройки</Button><Button type="submit" disabled={busy}>{bank?.state==="configured"||bank?.state==="server-configured"?"Заменить":"Сохранить"}</Button></div>
    </form>
    {bank&&bank.state!=="disconnected"&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>void run("remove")}>Отключить доступ</Button>}
    <small>Ключи хранятся зашифрованными на сервере. Для проверки доступов банка используйте чтение выписки в разделе «Финансы».</small>
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
  </section>;
}
export function ServerOnlySettings(){
  type Provisioning={telegramConfigured:boolean,assistantConfigured:boolean,pushProvisioned:boolean,googleInboxProvisioned:boolean};
  const [status,setStatus]=useState<Provisioning|null>(null),[error,setError]=useState("");
  useEffect(()=>{requestJSON("/api/settings/integrations").then(setStatus).catch(()=>setError("Не удалось прочитать состояние серверных подключений."));},[]);
  const label=(flag:boolean|undefined)=>flag===undefined?"Состояние неизвестно":flag?"Задано на сервере":"Не настроено";
  return <section className="surface setting"><h2>Напоминания, ассистент и календарь</h2>
    {error&&<p role="alert">{error}</p>}
    <details><summary>Telegram · {label(status?.telegramConfigured)}</summary>
      <p>Укажите собственный <code>PLANNER_TELEGRAM_BOT_TOKEN</code> и <code>PLANNER_TELEGRAM_CHAT_ID</code> в закрытой конфигурации сервера, затем переподнимите свой контейнер. Приложение показывает наличие настроек, но не подтверждает доставку.</p>
    </details>
    <details><summary>Внешний ассистент · {label(status?.assistantConfigured)}</summary>
      <p><code>PLANNER_ASSISTANT_API_KEY</code> выдаёт внешнему клиенту доступ к API задач и событий. Это не ключ OpenAI. Используйте отдельный случайный токен, передавайте его только доверенному клиенту и отзывайте заменой либо удалением параметра с переподключением контейнера.</p>
    </details>
    <details><summary>Web Push · {label(status?.pushProvisioned)}</summary>
      <p>Серверные ключи создаёт мастер установки. Разрешение запрашивается только когда вы сами подключаете устройство в карточке уведомлений. Параметры сервера не означают, что устройство подписано.</p>
    </details>
    <details><summary>Входящие из Google · {label(status?.googleInboxProvisioned)}</summary>
      <p>Задайте ID собственной таблицы и секрет в закрытой конфигурации своего сервера. Используйте отдельную карточку «Входящие» для получения настроек Apps Script и проверки импорта.</p>
    </details>
    <details><summary>Календарь · экспорт файла</summary>
      <p>Откройте «Моя неделя» и экспортируйте файл .ics для импорта в календарь. Прямой синхронизации с Google Calendar или Outlook нет.</p>
    </details>
    <small>Значения секретов не возвращаются из настроек. Имена параметров приведены в <code>.env.example</code>.</small>
  </section>;
}
