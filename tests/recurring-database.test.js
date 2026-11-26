import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleData} from '../worker/handler.js';

function database(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync('drizzle').filter(file=>file.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {_sql:sql,prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},_all(){return {results:sql.prepare(query).all(...args)}}}},
  async batch(items){sql.exec('BEGIN');try{const results=items.map(item=>item._all());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}
 };
}
const origin='https://example.com';
const request=(user,path='/api/data',body)=>new Request(origin+path,{method:body?'PUT':'GET',headers:{...(user?{'oai-authenticated-user-id':user}:{}),Origin:origin,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
const rule=(id='condo-rule',extra={})=>({id,changes:[{month:'2026-11',title:'Condomínio',amount:500,day:31,enabled:true}],...extra});
const bill=(id='condo-rule',extra={})=>({id:'bill-'+id,title:'Condomínio',amount:500,dueDate:'2026-11-30',paid:false,archived:false,statementId:null,recurring:true,recurrenceId:id,recurrenceDay:31,...extra});
const month=(extra={})=>({month:'2026-11',salary:10000,salaryDate:'2026-11-05',selectionMode:'auto',statementIds:[],bills:[bill()],...extra});
const payload=(extra={})=>({month:month(),expectedVersion:0,recurrenceUpdates:[{rule:rule(),expectedVersion:0}],...extra});
const get=async(env,user='alice')=>(await handleData(request(user),env)).json();
const put=(env,body,user='alice')=>handleData(request(user,'/api/months/'+body.month.month,body),env);

test('recorrência D1: grava mês e regra atomicamente e recupera os metadados completos',async()=>{
 const env={DB:database()},response=await put(env,payload());assert.equal(response.status,200);
 const saved=await response.json();assert.equal(saved.version,1);assert.deepEqual(saved.recurrences,[{id:'condo-rule',version:1}]);
 const data=await get(env);assert.equal(data.months.length,1);assert.equal(data.recurrences.length,1);assert.equal(data.months[0].bills[0].recurring,true);assert.equal(data.months[0].bills[0].recurrenceId,'condo-rule');assert.equal(data.months[0].bills[0].recurrenceDay,31);assert.equal(data.recurrences[0].version,1);assert.deepEqual(data.recurrences[0].changes,rule().changes);
});

test('recorrência D1: reenvio da mesma criação não duplica mês, regra ou ocorrência',async()=>{
 const env={DB:database()};assert.equal((await put(env,payload())).status,200);assert.equal((await put(env,payload())).status,409);
 const before=await get(env);assert.equal(before.months.length,1);assert.equal(before.recurrences.length,1);assert.equal(before.months[0].bills.length,1);assert.equal(before.months[0].version,1);assert.equal(before.recurrences[0].version,1);
 assert.equal((await put(env,payload({expectedVersion:1,recurrenceUpdates:[{rule:rule(),expectedVersion:1}]}))).status,200);
 const after=await get(env);assert.equal(after.months.length,1);assert.equal(after.recurrences.length,1);assert.equal(after.months[0].bills.length,1);assert.equal(after.months[0].version,2);assert.equal(after.recurrences[0].version,2);
});

test('recorrência D1: conflito da regra não altera o mês que seria salvo junto',async()=>{
 const env={DB:database()};await put(env,payload());
 const updatedRule=rule('condo-rule',{changes:[...rule().changes,{month:'2026-12',title:'Condomínio reajustado',amount:550,day:31,enabled:true}]});
 assert.equal((await put(env,payload({month:month({month:'2026-12',salaryDate:'2026-12-05',bills:[]}),recurrenceUpdates:[{rule:updatedRule,expectedVersion:1}]}))).status,200);
 const before=await get(env);
 const response=await put(env,payload({month:month({salary:123}),expectedVersion:1,recurrenceUpdates:[{rule:rule('condo-rule',{changes:[{...rule().changes[0],amount:999}]}),expectedVersion:1}]}));assert.equal(response.status,409);
 assert.deepEqual(await get(env),before);
});

test('recorrência D1: conflito da versão mensal não altera a regra nem cria regras adicionais',async()=>{
 const env={DB:database()};await put(env,payload());
 assert.equal((await put(env,payload({month:month({salary:11000}),expectedVersion:1,recurrenceUpdates:[]}))).status,200);
 const before=await get(env);
 const response=await put(env,payload({month:month({salary:999}),expectedVersion:1,recurrenceUpdates:[{rule:rule('condo-rule',{changes:[{...rule().changes[0],amount:700}]}),expectedVersion:1},{rule:rule('service-rule'),expectedVersion:0}]}));assert.equal(response.status,409);
 assert.deepEqual(await get(env),before);
});

test('recorrência D1: usuário não vê nem referencia regras de outra conta',async()=>{
 const env={DB:database()};await put(env,payload());const bob=await get(env,'bob');assert.equal(bob.months.length,0);assert.equal(bob.recurrences.length,0);
 assert.equal((await put(env,payload({recurrenceUpdates:[]}),'bob')).status,400);
 assert.equal((await put(env,payload(),'bob')).status,200);
 const alice=await get(env),savedBob=await get(env,'bob');assert.equal(alice.recurrences.length,1);assert.equal(savedBob.recurrences.length,1);assert.equal(alice.recurrences[0].version,1);assert.equal(savedBob.recurrences[0].version,1);assert.notEqual(alice.accountId,savedBob.accountId);
});

test('recorrência D1: várias regras são atualizadas juntas uma única vez',async()=>{
 const env={DB:database()},rules=[rule(),rule('service-rule',{changes:[{month:'2026-11',title:'Serviço',amount:200,day:10,enabled:true}]})];
 assert.equal((await put(env,payload({month:month({bills:[bill(),bill('service-rule',{id:'service-bill',title:'Serviço',amount:200,dueDate:'2026-11-10',recurrenceDay:10})]}),recurrenceUpdates:rules.map(r=>({rule:r,expectedVersion:0}))}))).status,200);
 const before=await get(env);assert.equal(before.recurrences.length,2);assert.ok(before.recurrences.every(r=>r.version===1));
 const changes=rules.map(r=>({...r,changes:[...r.changes,{...r.changes[0],month:'2026-12',amount:r.changes[0].amount+50}]}));
 const response=await put(env,payload({month:month({salary:12000,bills:before.months[0].bills}),expectedVersion:1,recurrenceUpdates:changes.map(r=>({rule:r,expectedVersion:1}))}));assert.equal(response.status,200);
 const saved=await response.json();assert.equal(saved.recurrences.length,2);assert.ok(saved.recurrences.every(r=>r.version===2));const after=await get(env);assert.equal(after.months[0].version,2);assert.ok(after.recurrences.every(r=>r.version===2&&r.changes.length===2));
});

test('recorrência D1: falha ao escrever regra reverte a alteração mensal da mesma transação',async()=>{
 const env={DB:database()};env.DB._sql.exec("CREATE TRIGGER fail_recurrence BEFORE INSERT ON cofre_recurrences BEGIN SELECT RAISE(ABORT, 'test rule failure'); END");
 await assert.rejects(()=>put(env,payload()),/test rule failure/);
 const data=await get(env);assert.equal(data.months.length,0);assert.equal(data.recurrences.length,0);
});

test('recorrência D1: meses antigos sem metadados continuam válidos e não criam regras',async()=>{
 const env={DB:database()},oldBill={id:'old',title:'Internet',amount:100,dueDate:'2026-11-10',paid:false,archived:false,statementId:null};
 const response=await put(env,{month:month({bills:[oldBill]}),expectedVersion:0});assert.equal(response.status,200);
 const data=await get(env);assert.equal(data.months[0].bills[0].title,'Internet');assert.equal(data.months[0].bills[0].recurring,false);assert.equal(data.months[0].bills[0].recurrenceId,null);assert.equal(data.recurrences.length,0);
});

test('recorrência D1: cliente antigo que omite metadados não apaga vínculo já salvo',async()=>{
 const env={DB:database()};await put(env,payload());
 const oldBill={id:'bill-condo-rule',title:'Condomínio pago',amount:500,dueDate:'2026-11-30',paid:true,archived:false,statementId:null};
 assert.equal((await put(env,{month:month({bills:[oldBill]}),expectedVersion:1})).status,200);
 const data=await get(env);assert.equal(data.months[0].bills[0].paid,true);assert.equal(data.months[0].bills[0].recurring,true);assert.equal(data.months[0].bills[0].recurrenceId,'condo-rule');assert.equal(data.recurrences[0].version,1);
});
