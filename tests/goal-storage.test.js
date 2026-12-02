import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleData} from '../worker/handler.js';
import {validateStatement} from '../web/model.js';
import {reconcilePluggyRows} from '../worker/pluggy-import.js';

// Synthetic fixtures only; no bank connections or imported customer records.
const row=(extra={})=>({date:'2026-10-02',title:'Mercado exemplo',amount:120,category:'Mercado',essential:true,...extra});
const statement=(transactions=[row()])=>({id:'example',name:'Fatura exemplo',source:'exemplo.csv',card:'Cartão exemplo',start:'2026-10-01',closing:'2026-10-31',asOf:'2026-10-31',confirmed:true,archived:false,goal:1000,reserved:0,transactions});
function database(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync('drizzle').filter(file=>file.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}}}}};
}
const request=(body,user='example-user')=>new Request('https://example.com'+(body?'/api/statements/example':'/api/data'),{
 method:body?'PUT':'GET',headers:{'oai-authenticated-user-id':user,Origin:'https://example.com','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})
});
const read=async(env,user)=>((await (await handleData(request(undefined,user),env)).json()).statements);

test('goal exclusion is optional and accepts only booleans in statements and backups',()=>{
 assert.equal(validateStatement(statement()),true);
 for(const excludeFromGoal of [true,false])assert.equal(validateStatement(statement([row({excludeFromGoal})])),true);
 for(const excludeFromGoal of [null,0,1,'true','false',{},[]])assert.equal(validateStatement(statement([row({excludeFromGoal})])),false);
 const backup=JSON.parse(JSON.stringify({statements:[statement([row({excludeFromGoal:true}),row({excludeFromGoal:false}),row()])]}));
 assert.equal(validateStatement(backup.statements[0]),true);
 assert.deepEqual(backup.statements[0].transactions.map(t=>t.excludeFromGoal),[true,false,undefined]);
});

test('D1 persists goal exclusion across reads, legacy updates and explicit unmarking',async()=>{
 const env={DB:database()},original=statement([row({excludeFromGoal:true}),row({excludeFromGoal:false}),row({title:'Outra compra'})]);
 assert.equal((await handleData(request({statement:original,expectedVersion:0}),env)).status,200);
 assert.deepEqual((await read(env))[0].transactions,original.transactions);
 assert.deepEqual(await read(env,'other-user'),[]);
 const legacy=statement(original.transactions.map(({excludeFromGoal,...transaction})=>transaction));
 assert.equal((await handleData(request({statement:legacy,expectedVersion:1}),env)).status,200);
 assert.deepEqual((await read(env))[0].transactions,original.transactions);
 const unmarked=statement([row({excludeFromGoal:false}),row(),row({title:'Outra compra'})]);
 assert.equal((await handleData(request({statement:unmarked,expectedVersion:2}),env)).status,200);
 const saved=(await read(env))[0];
 assert.deepEqual(saved.transactions.map(t=>t.excludeFromGoal),[false,false,undefined]);
 assert.equal(saved.transactions.reduce((sum,t)=>sum+t.amount,0),360);
 assert.equal(saved.version,3);
});

test('D1 rejects invalid exclusion and stale writes without changing saved state',async()=>{
 const env={DB:database()},original=statement([row({excludeFromGoal:true})]);
 assert.equal((await handleData(request({statement:original,expectedVersion:0}),env)).status,200);
 for(const excludeFromGoal of [null,'false',1,{}]){
  const invalid=statement([row({excludeFromGoal})]);
  assert.equal((await handleData(request({statement:invalid,expectedVersion:1}),env)).status,400);
 }
 assert.equal((await handleData(request({statement:statement(),expectedVersion:0}),env)).status,409);
 const saved=(await read(env))[0];assert.equal(saved.version,1);assert.deepEqual(saved.transactions,original.transactions);
});

test('Pluggy preserves exclusion by stable identity even when provider dates and amount change',()=>{
 const old=[row({importId:'pluggy:example:first',excludeFromGoal:true}),row({importId:'pluggy:example:second',excludeFromGoal:false})];
 const incoming=[row({importId:'pluggy:example:second',amount:125,date:'2026-10-03'}),row({importId:'pluggy:example:first',amount:130,date:'2026-10-04'})];
 const before=JSON.stringify({old,incoming}),result=reconcilePluggyRows(incoming,old);
 assert.deepEqual(result.transactions.map(t=>t.excludeFromGoal),[false,true]);
 assert.deepEqual(result.transactions.map(t=>t.amount),[125,130]);
 assert.equal(result.unmatchedEditedCount,0);assert.equal(JSON.stringify({old,incoming}),before);
});

test('Pluggy fallback matches duplicate purchases once and flags missing excluded purchases',()=>{
 const old=[row({excludeFromGoal:true}),row({excludeFromGoal:false}),row({title:'Compra removida',category:'Outros',essential:false,excludeFromGoal:true})];
 const result=reconcilePluggyRows([row(),row(),row()],old);
 assert.deepEqual(result.transactions.map(t=>t.excludeFromGoal),[true,false,undefined]);
 assert.equal(result.unmatchedEditedCount,1);
 assert.equal(reconcilePluggyRows([],[row({excludeFromGoal:false}),row()]).unmatchedEditedCount,0);
});
