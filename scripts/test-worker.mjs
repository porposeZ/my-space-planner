import {createRequire} from 'node:module';import {readdir,readFile} from 'node:fs/promises';import {resolve,relative} from 'node:path';import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),wrequire=createRequire(require.resolve('wrangler/package.json')),{Miniflare}=wrequire('miniflare'),root=resolve('dist/server');
async function walk(dir){const out=[];for(const item of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,item.name);if(item.isDirectory())out.push(...await walk(path));else if(/\.m?js$/.test(item.name))out.push(path);}return out;}
const files=await walk(root),index=resolve(root,'index.js'),modules=[index,...files.filter(f=>f!==index)].map(path=>({type:'ESModule',path}));const mf=new Miniflare({modules,modulesRoot:root,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],r2Buckets:['BUCKET'],cf:false});
try{
 const db=await mf.getD1Database('DB');for(const file of (await readdir('drizzle')).filter(s=>s.endsWith('.sql')).sort()){for(const sql of (await readFile('drizzle/'+file,'utf8')).split('--> statement-breakpoint'))if(sql.trim())await db.prepare(sql).run();}
 const headers={'oai-authenticated-user-id':'worker-test-owner','oai-authenticated-user-email':'test@example.test'};
 const rootResponse=await mf.dispatchFetch('https://planner.test/',{headers}),html=await rootResponse.text();assert.equal(rootResponse.status,200);assert.ok(html.includes('Моё пространство'));assert.ok(html.includes('data-planner-owner="worker-test-owner"'));
 const get=await mf.dispatchFetch('https://planner.test/api/entries',{headers});assert.equal(get.status,200);assert.equal((await get.json()).userId,'worker-test-owner');
 const id=crypto.randomUUID();const save=await mf.dispatchFetch('https://planner.test/api/entries',{method:'POST',headers:{...headers,origin:'https://planner.test','Content-Type':'application/json'},body:JSON.stringify({id,kind:'task',revision:0,operationId:crypto.randomUUID(),data:{title:'Production Worker save'}})});assert.equal(save.status,200);const saved=await save.json();assert.equal(saved.entry.data.title,'Production Worker save');
 const second=await mf.dispatchFetch('https://planner.test/api/entries',{headers});assert.equal((await second.json()).entries.length,1);
 console.log('PASS: production Worker SSR, authenticated HTML marker, compiled API, D1 migration and saved/read task');
}finally{await mf.dispose();}
