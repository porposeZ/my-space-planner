import { readFile, rename, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes, X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';

const failure = (status, message) => Object.assign(new Error(message), {status});
const invalid = () => failure(400, 'Проверьте номер счёта, ключ API и пару PEM-сертификат/закрытый ключ.');
export function validateAlfaSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const fields = ['accountNumber','apiKey','cert','key'];
  if (Object.keys(input).length !== fields.length || fields.some(field => typeof input[field] !== 'string')) throw invalid();
  const {accountNumber, apiKey, cert, key} = Object.fromEntries(fields.map(field => [field,input[field].trim()]));
  if (!/^\d{20}$/.test(accountNumber) || !/^[\x21-\x7e]{12,512}$/.test(apiKey) || cert.length > 20000 || key.length > 20000 || !cert.startsWith('-----BEGIN CERTIFICATE-----') || !/^-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(key)) throw invalid();
  try {
    const leaf = new X509Certificate(cert);
    const now = Date.now();
    if (!(Date.parse(leaf.validFrom) <= now && now <= Date.parse(leaf.validTo))) throw invalid();
    createSecureContext({cert,key});
  } catch { throw invalid(); }
  return {accountNumber,apiKey,cert,key};
}

export function createAlfaSettings(dir, sessionKey, serverConfig) {
  const path = join(dir,'alfa-settings.v1');
  const encryptionKey = createHash('sha256').update('planner-alfa-settings-v1\0').update(sessionKey).digest();
  const aad = Buffer.from('planner-alfa-settings-v1');
  let queue = Promise.resolve();
  async function read() {
    let raw;
    try { raw=await readFile(path); } catch (err) { if(err.code==='ENOENT')return null; throw err; }
    if(raw.length < 29 || raw.length > 100000 || raw[0]!==1) throw new Error('Bad settings envelope');
    const decipher=createDecipheriv('aes-256-gcm',encryptionKey,raw.subarray(1,13));
    decipher.setAAD(aad);decipher.setAuthTag(raw.subarray(13,29));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(29)),decipher.final()]).toString('utf8'));
  }
  async function write(record) {
    const work=queue.then(async()=>{
      const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey,nonce);
      cipher.setAAD(aad);
      const body=Buffer.concat([cipher.update(JSON.stringify(record)),cipher.final()]);
      const temp=path+'.'+randomBytes(12).toString('hex');
      try {await writeFile(temp,Buffer.concat([Buffer.from([1]),nonce,cipher.getAuthTag(),body]),{mode:0o600,flag:'wx'});await rename(temp,path);}
      finally {await unlink(temp).catch(()=>{});}
    });
    queue=work.catch(()=>{});return work;
  }
  function state(record) {
    if (record?.value) return {state:'configured',source:'app',accountLast4:record.value.accountNumber.slice(-4)};
    return !record?.disabled && serverConfig ? {state:'server-configured',source:'server'} : {state:'disconnected',source:null};
  }
  return {
    async status(){try{return state(await read());}catch{return {state:'unavailable',source:'app'};}},
    check(input){ const value=validateAlfaSettings(input); return {valid:true,accountLast4:value.accountNumber.slice(-4),bankContacted:false};},
    async save(input){ const value=validateAlfaSettings(input);const record={value};await write(record);return state(record);},
    async remove(){const record={disabled:true};await write(record);return state(record);},
    async forRead(legacy){const record=await read();return record?.value ? record.value : record?.disabled ? null : await legacy();},
  };
}
