import {z} from 'zod';
export const utf8=(s:string)=>new TextEncoder().encode(s);
export function b64(bytes:Uint8Array){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
export function unb64(s:string){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
export const concat=(...arrays:Uint8Array[])=>{const out=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let offset=0;for(const a of arrays){out.set(a,offset);offset+=a.length;}return out;};
export async function hmac(key:Uint8Array,data:Uint8Array){const k=await crypto.subtle.importKey('raw',key as BufferSource,{name:'HMAC',hash:'SHA-256'},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',k,data as BufferSource));}
const validKey=(s:string,size:number,point=false)=>{try{const bytes=unb64(s);return bytes.length===size&&(!point||bytes[0]===4);}catch{return false;}};
export const subscriptionSchema=z.object({endpoint:z.string().url().max(3000).refine(s=>{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&['fcm.googleapis.com','web.push.apple.com','updates.push.services.mozilla.com'].includes(u.hostname)&&(!u.port||u.port==='443');}),keys:z.object({p256dh:z.string().regex(/^[A-Za-z0-9_-]+$/).refine(s=>validKey(s,65,true)),auth:z.string().regex(/^[A-Za-z0-9_-]+$/).refine(s=>validKey(s,16))})});
export type Subscription=z.infer<typeof subscriptionSchema>;
export async function encryptPush(message:Uint8Array,subscription:Subscription,fixed?:{key:CryptoKeyPair;salt:Uint8Array;recordSize?:number}){
 if(message.length>3993)throw new Error('Push payload too long');
 const ua=unb64(subscription.keys.p256dh),receiver=await crypto.subtle.importKey('raw',ua as BufferSource,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const key=fixed?.key||await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);const server=new Uint8Array(await crypto.subtle.exportKey('raw',key.publicKey));
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:receiver},key.privateKey,256));
 const prkKey=await hmac(unb64(subscription.keys.auth),shared),ikm=await hmac(prkKey,concat(utf8('WebPush: info\0'),ua,server,new Uint8Array([1])));
 const salt=fixed?.salt||crypto.getRandomValues(new Uint8Array(16)),prk=await hmac(salt,ikm),cek=(await hmac(prk,concat(utf8('Content-Encoding: aes128gcm\0'),new Uint8Array([1])))).slice(0,16),nonce=(await hmac(prk,concat(utf8('Content-Encoding: nonce\0'),new Uint8Array([1])))).slice(0,12);
 const aes=await crypto.subtle.importKey('raw',cek as BufferSource,'AES-GCM',false,['encrypt']);const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce as BufferSource},aes,concat(message,new Uint8Array([2])) as BufferSource));
 const header=new Uint8Array(5);new DataView(header.buffer).setUint32(0,fixed?.recordSize||4096);header[4]=65;return concat(salt,header,server,cipher);
}
export async function sendPush(subscription:Subscription,payload:unknown,config:{privateKey:string;publicKey:string;siteURL:string},transport:typeof fetch=fetch){
 subscription=subscriptionSchema.parse(subscription);const jwtHeader=b64(utf8(JSON.stringify({typ:'JWT',alg:'ES256'}))),claims=b64(utf8(JSON.stringify({aud:new URL(subscription.endpoint).origin,exp:Math.floor(Date.now()/1000)+43200,sub:config.siteURL}))),unsigned=jwtHeader+'.'+claims;
 const key=await crypto.subtle.importKey('jwk',JSON.parse(config.privateKey),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);const signature=b64(new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,utf8(unsigned) as BufferSource)));
 const body=await encryptPush(utf8(JSON.stringify(payload)),subscription);
 const response=await transport(subscription.endpoint,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm',TTL:'900',Urgency:'high',Authorization:`vapid t=${unsigned}.${signature}, k=${config.publicKey}`},body:body as BodyInit,signal:AbortSignal.timeout(12000)});return response.status;
}
