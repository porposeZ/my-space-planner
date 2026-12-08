/**
 * @OnlyCurrentDoc
 * Входящая информация: Google Sheets → личное приложение.
 * Скрипт читает лист «Входящие» и присваивает ID новым строкам.
 * Статусы задач и личные заметки приложения в таблицу не записываются.
 */
function onOpen(){SpreadsheetApp.getUi().createMenu('Моё пространство').addItem('Подключить приложение','connectPlanner').addItem('Отправить сейчас','syncInbox').addItem('Проверить состояние','showImportState').addToUi();}
function connectPlanner(){
 var ui=SpreadsheetApp.getUi(),answer=ui.prompt('Подключение приложения','Вставьте JSON из настроек серверной версии приложения',ui.ButtonSet.OK_CANCEL);
 if(answer.getSelectedButton()!==ui.Button.OK)return;
 var config=JSON.parse(answer.getResponseText()),book=SpreadsheetApp.getActiveSpreadsheet();
 if(typeof config.url!=='string'||!/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/.test(config.url)||typeof config.secret!=='string'||!/^[A-Za-z0-9_-]{32,}$/.test(config.secret)||config.spreadsheetId!==book.getId())throw new Error('Проверьте конфигурацию и адрес HTTPS');
 PropertiesService.getScriptProperties().setProperties({PLANNER_URL:config.url,IMPORT_SECRET:config.secret});
 installInbox();
}
function installInbox(){
 var properties=PropertiesService.getScriptProperties();if(!properties.getProperty('PLANNER_URL')||!properties.getProperty('IMPORT_SECRET'))throw new Error('Сначала подключите приложение через меню «Моё пространство»');
 // Verify delivery before enabling a recurring job.
 syncInbox();
 ScriptApp.getProjectTriggers().filter(function(t){return t.getHandlerFunction()==='syncInbox';}).forEach(function(t){ScriptApp.deleteTrigger(t);});
 ScriptApp.newTrigger('syncInbox').timeBased().everyMinutes(1).create();
}
function digest_(text){return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text,Utilities.Charset.UTF_8)).replace(/=+$/,'');}
function send_(config,batch){
 var timestamp=Date.now(),nonce=Utilities.getUuid(),payload=JSON.stringify(batch),signature=Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(timestamp+'\n'+nonce+'\n'+payload,config.secret,Utilities.Charset.UTF_8)).replace(/=+$/,'');
 var response=UrlFetchApp.fetch(config.url+'/api/google/inbound',{method:'post',contentType:'application/json',payload:JSON.stringify({timestamp:timestamp,nonce:nonce,payload:payload,signature:signature}),muteHttpExceptions:true,followRedirects:false});
 if(response.getResponseCode()!==200)throw new Error('Сервер не принял импорт: HTTP '+response.getResponseCode());var result=JSON.parse(response.getContentText());if(!result.ok||!Array.isArray(result.results))throw new Error('Некорректный ответ приложения');return result;
}
function syncInbox(){
 var lock=LockService.getScriptLock();if(!lock.tryLock(1000))return;
 var properties=PropertiesService.getScriptProperties(),errors=[];
 try{
  var config={url:properties.getProperty('PLANNER_URL'),secret:properties.getProperty('IMPORT_SECRET')};if(!config.url||!config.secret)throw new Error('Приложение ещё не подключено');
  var book=SpreadsheetApp.getActiveSpreadsheet(),sheet=book&&book.getSheetByName('Входящие');if(!sheet)throw new Error('Лист «Входящие» не найден');
  var headers=sheet.getRange(1,1,1,6).getDisplayValues()[0];if(JSON.stringify(headers)!==JSON.stringify(['ID','Название','Информация','Ссылка','Проект','Метки']))throw new Error('Не меняйте заголовки A1:F1');
  if(sheet.getLastRow()>2001)throw new Error('В этой версии поддерживается до 2000 строк входящей информации');
  var count=Math.max(0,sheet.getLastRow()-1),values=count?sheet.getRange(2,1,count,6).getDisplayValues():[],ids={},pending=[];
  values.forEach(function(r){if(r[0])ids[r[0]]=(ids[r[0]]||0)+1;});
  for(var index=0;index<values.length;index++){
   var r=values[index];if(!r[1].trim()&&!r[2].trim())continue;
   if(r[0]&&ids[r[0]]>1){errors.push('Повторяющийся ID в строке '+(index+2));continue;}
   if(!r[0]){var current=sheet.getRange(index+2,1,1,6).getDisplayValues()[0];if(JSON.stringify(current)!==JSON.stringify(r))continue;r[0]=Utilities.getUuid();sheet.getRange(index+2,1).setValue(r[0]);}
   var row={id:r[0],title:r[1],content:r[2],url:r[3],project:r[4],tags:r[5].split(',').map(function(t){return t.trim();}).filter(Boolean)},fingerprint=digest_(JSON.stringify(row));
   if(properties.getProperty('ack:'+row.id)!==fingerprint)pending.push({row:row,fingerprint:fingerprint});
  }
  for(var start=0;start<pending.length;){var items=[],bytes=0;while(start<pending.length&&items.length<25){var size=Utilities.newBlob(JSON.stringify(pending[start].row)).getBytes().length;if(size>450000){errors.push('Слишком длинная запись '+pending[start].row.id);start++;continue;}if(items.length&&bytes+size>450000)break;items.push(pending[start++]);bytes+=size;}
   if(!items.length)continue;var result=send_(config,{spreadsheetId:book.getId(),sheetName:sheet.getName(),sheetId:sheet.getSheetId(),rows:items.map(function(i){return i.row;})});
   result.results.forEach(function(r){var item=items.find(function(i){return i.row.id===r.id;});if(!item)return;if(['created','updated','unchanged','removed'].indexOf(r.status)!==-1)properties.setProperty('ack:'+r.id,item.fingerprint);else errors.push(r.id+': '+(r.error||'Будет повторено'));});
  }
  // Heartbeat also verifies an empty or unchanged input sheet.
  send_(config,{spreadsheetId:book.getId(),sheetName:sheet.getName(),sheetId:sheet.getSheetId(),rows:[]});
  properties.setProperties({LAST_SUCCESS:new Date().toISOString(),LAST_ERROR:errors.join('\n').slice(0,5000)});
  if(errors.length)throw new Error(errors.join('\n').slice(0,1000));
 }catch(error){properties.setProperty('LAST_ERROR',error.message);throw error;}finally{lock.releaseLock();}
}
function showImportState(){var p=PropertiesService.getScriptProperties();SpreadsheetApp.getUi().alert('Последняя проверка: '+(p.getProperty('LAST_SUCCESS')||'ещё не выполнялась')+'\n'+(p.getProperty('LAST_ERROR')||'Ошибок нет'));}
