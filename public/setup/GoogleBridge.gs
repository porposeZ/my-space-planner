/* Моё пространство — личный мост Google Sheets и фоновых напоминаний.
   1. Вставьте содержимое скачанного my-space-connection.json ниже вместо {}.
   2. В SHEET_IDS добавьте ID разрешённых таблиц (из URL /spreadsheets/d/ID/).
   3. Запустите configure() вручную и разрешите доступ.
   4. Разверните как веб-приложение: выполнять от своего имени, доступ «Все».
   5. Вставьте URL /exec в настройки приложения. Запросы защищены HMAC.
   Файл конфигурации содержит ключи доступа. Не публикуйте его и код с ключами.
*/
function configure() {
  var config = {};
  if (!config.SITE_URL || !config.SITE_SERVICE_TOKEN || !config.BRIDGE_KEY || !Array.isArray(config.SHEET_IDS)) throw new Error('Вставьте JSON конфигурации вместо {}');
  var properties = {};
  Object.keys(config).forEach(function(key) { properties[key] = typeof config[key] === 'string' ? config[key] : JSON.stringify(config[key]); });
  PropertiesService.getScriptProperties().setProperties(properties);
  ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()==='runReminders';}).forEach(function(t){ScriptApp.deleteTrigger(t);});
  ScriptApp.newTrigger('runReminders').timeBased().everyMinutes(1).create();
  runReminders();
}
function properties_(){return PropertiesService.getScriptProperties().getProperties();}
function signature_(key, text){return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text,key,Utilities.Charset.UTF_8)).replace(/=+$/,'');}
function equal_(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;var different=0;for(var i=0;i<a.length;i++)different|=a.charCodeAt(i)^b.charCodeAt(i);return different===0;}
function envelope_(action,key){var timestamp=Date.now(),nonce=Utilities.getUuid(),payload=JSON.stringify(action);return {timestamp:timestamp,nonce:nonce,payload:payload,signature:signature_(key,timestamp+'\n'+nonce+'\n'+payload)};}
function output_(data){return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);}
function doGet(){return output_({ok:false,error:'Используйте приложение для доступа к таблицам.'});}
function doPost(e){
 var lock=LockService.getScriptLock();
 try{
  var p=properties_(),message=JSON.parse(e.postData.contents);
  if(!p.BRIDGE_KEY||typeof message.payload!=='string'||message.payload.length>20000||Math.abs(Date.now()-message.timestamp)>120000||typeof message.nonce!=='string'||!equal_(message.signature,signature_(p.BRIDGE_KEY,message.timestamp+'\n'+message.nonce+'\n'+message.payload)))throw new Error('Запрос не авторизован');
  lock.waitLock(15000);var cache=CacheService.getScriptCache();if(cache.get('nonce:'+message.nonce))throw new Error('Повторный запрос');cache.put('nonce:'+message.nonce,'1',180);
  var data=JSON.parse(message.payload),ids=JSON.parse(p.SHEET_IDS||'[]');
  if(data.action==='ping')return output_({ok:true,version:2,sheetIds:ids});
  if(ids.indexOf(data.spreadsheetId)===-1)throw new Error('Добавьте ID этой таблицы в SHEET_IDS и снова запустите configure()');
  if(!Number.isInteger(data.row)||data.row<1||data.row>100000||!Number.isInteger(data.column)||data.column<1||data.column>26)throw new Error('Некорректная строка или колонка');
  var sheet=SpreadsheetApp.openById(data.spreadsheetId).getSheetByName(data.sheetName);if(!sheet)throw new Error('Лист не найден');
  if(data.row>sheet.getMaxRows()||data.column>sheet.getMaxColumns())throw new Error('Строка или колонка вне таблицы');
  var cell=sheet.getRange(data.row,data.column),value=cell.getDisplayValue();
  if(data.action==='read')return output_({ok:true,value:value,values:sheet.getRange(data.row,1,1,Math.min(sheet.getLastColumn(),26)).getDisplayValues()[0]});
  if(data.action!=='write'||typeof data.value!=='string'||data.value.length>180||typeof data.expectedValue!=='string'||typeof data.requestId!=='string')throw new Error('Некорректное действие');
  // Durable per-task fence: a delayed older request cannot revert a newer status.
  var parsed=/^([a-f0-9-]{36}):(\d+)$/i.exec(data.requestId),taskId=data.taskId||(parsed&&parsed[1]),revision=data.revision||(parsed&&Number(parsed[2]));
  if(typeof taskId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(taskId)||!Number.isInteger(revision)||revision<1||revision>1000000000)throw new Error('Некорректная версия задачи');
  var store=PropertiesService.getScriptProperties(),marker='task:'+taskId,previous=store.getProperty(marker),old=previous?JSON.parse(previous):null;
  if(old&&old.revision>revision)return output_({ok:false,code:409,error:'У задачи уже сохранён более новый статус. Обновите приложение.'});
  if(old&&old.revision===revision){if(old.spreadsheetId!==data.spreadsheetId||old.sheetName!==data.sheetName||old.row!==data.row||old.column!==data.column||(old.requestedValue||old.value)!==data.value)return output_({ok:false,code:409,error:'Изменились параметры записи. Сохраните карточку заново.'});return output_({ok:true,value:old.value,unchanged:true});}
  if(value!==data.expectedValue&&value!==data.value)return output_({ok:false,code:409,error:'Ячейка изменена в Google. Прочитайте строку заново перед синхронизацией.'});
  if(value!==data.value){cell.setValue(/^[=+@-]/.test(data.value)?"'"+data.value:data.value);SpreadsheetApp.flush();}
  store.setProperty(marker,JSON.stringify({revision:revision,spreadsheetId:data.spreadsheetId,sheetName:data.sheetName,row:data.row,column:data.column,value:cell.getDisplayValue(),requestedValue:data.value}));
  return output_({ok:true,value:cell.getDisplayValue()});
 }catch(error){return output_({ok:false,error:error.message});}finally{if(lock.hasLock())lock.releaseLock();}
}
function runReminders(){
 var p=properties_();if(!p.SITE_URL||!p.BRIDGE_KEY||!p.SITE_SERVICE_TOKEN)throw new Error('Сначала запустите configure()');
 var response=UrlFetchApp.fetch(p.SITE_URL+'/api/reminders/tick',{method:'post',contentType:'application/json',payload:JSON.stringify(envelope_({action:'tick'},p.BRIDGE_KEY)),headers:{'OAI-Sites-Authorization':'Bearer '+p.SITE_SERVICE_TOKEN},muteHttpExceptions:true});
 if(response.getResponseCode()!==200)throw new Error('Проверка напоминаний: '+response.getResponseCode());
 var result=JSON.parse(response.getContentText());if(!result.ok)throw new Error(result.error||'Проверка не завершена');
}
