import assert from 'node:assert/strict';
import test from 'node:test';
import {fetchAlfaSnapshot} from '../self-hosted/alfa-readonly.mjs';
import {sandboxRequestSpec,SANDBOX_CALLBACK} from '../self-hosted/alfa-sandbox-client.mjs';

const account='00000000000000000000',day='2026-10-22';
const config={environment:'sandbox',accountNumber:account,statementDate:day,clientId:'00000000-0000-4000-8000-000000000000',redirectUri:SANDBOX_CALLBACK};

test('bank statements start on page 1 and preserve later pages',async()=>{
 const requested=[];
 const result=await fetchAlfaSnapshot(config,{from:day,to:day,request:async(path,query)=>{
  if(path.endsWith('/summary'))return {closingBalance:{amount:10,currencyName:'RUR'}};
  assert.ok(query.page>=1,'Alfa API rejects page 0');requested.push(query.page);
  return {transactions:[],_links:query.page===1?[{rel:'next',href:'https://untrusted.example/ignored?page=2'}]:[]};
 }});
 assert.deepEqual(requested,[1,2]);assert.equal(result.balance,1000);
});

test('sandbox refuses page 0 before making a bank request',()=>{
 assert.throws(()=>sandboxRequestSpec(config,{path:'/api/jp/v1/statement/transactions',query:{accountNumber:account,statementDate:day,page:0},token:'fixture'}),/sandbox_query/);
 const valid=sandboxRequestSpec(config,{path:'/api/jp/v1/statement/transactions',query:{accountNumber:account,statementDate:day,page:1},token:'fixture'});
 assert.equal(valid.url.searchParams.get('page'),'1');
});

test('a next link to page 0 is rejected',async()=>{
 await assert.rejects(()=>fetchAlfaSnapshot(config,{from:day,to:day,request:async()=>({transactions:[],_links:[{rel:'next',href:'?page=0'}]})}),/pagination/);
});
