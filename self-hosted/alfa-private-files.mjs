// Private configuration/key/passphrase files are never returned to a browser or logged.
import {open,lstat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
async function windowsAcl(path){try{const result=await run('powershell.exe',['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./check-alfa-permissions.ps1',import.meta.url)),'-AlfaPath',path],{windowsHide:true,timeout:10000,maxBuffer:4096});return result.stdout.trim()==='PRIVATE';}catch{return false;}}
export async function readPrivateFile(path,{platform=process.platform,checkWindowsAcl=windowsAcl}={}){
 if(typeof path!=='string'||!isAbsolute(path))throw new Error('file_path');
 let file;
 try{
  const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size>1048576)throw new Error('file_path');
  if(platform==='win32'){if(!await checkWindowsAcl(path))throw new Error('file_permissions');}
  else if(info.mode&0o077)throw new Error('file_permissions');
  file=await open(path,constants.O_RDONLY|(platform==='win32'?0:constants.O_NOFOLLOW));
  const actual=await file.stat();if(!actual.isFile()||actual.size>1048576||platform!=='win32'&&(actual.mode&0o077))throw new Error('file_permissions');
  return await file.readFile();
 }catch(e){throw new Error(e.message==='file_permissions'?'file_permissions':'file_path');}finally{await file?.close();}
}
