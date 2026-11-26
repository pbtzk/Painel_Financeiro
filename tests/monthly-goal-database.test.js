import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleData} from '../worker/handler.js';
import {newMonth} from '../web/monthly.js';

function goalDatabase(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync('drizzle').filter(file=>file.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},_all(){return {results:sql.prepare(query).all(...args)}}}},async batch(items){sql.exec('BEGIN');try{const results=items.map(item=>item._all());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}};
}
const goalOrigin='https://example.com';
function goalRequest(user,body,headers={}){return new Request(goalOrigin+(body?'/api/months/'+body.month.month:'/api/data'),{method:body?'PUT':'GET',headers:{...(user?{'oai-authenticated-user-id':user}:{}),Origin:goalOrigin,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})})}
const goalBill=()=>({id:'condo',title:'Condomínio',amount:500,dueDate:'2026-12-10',paid:false,archived:false,statementId:null});
const goalMonth=(extra={})=>({...newMonth('2026-12'),salary:10000,salaryDate:'2026-12-05',cardGoal:6000.55,bills:[goalBill()],...extra});
const goalSave=(env,month,expectedVersion=0,user='alice',extra={})=>handleData(goalRequest(user,{month,expectedVersion,...extra}),env);
const goalRead=async(env,user='alice')=>(await handleData(goalRequest(user),env)).json();

test('meta mensal D1: nova requisição recupera meta, salário e contas salvos em outro dispositivo',async()=>{
 const env={DB:goalDatabase()},source=goalMonth();assert.equal((await goalSave(env,source)).status,200);
 const otherDevice=await goalRead({DB:env.DB});assert.equal(otherDevice.months[0].cardGoal,6000.55);assert.equal(otherDevice.months[0].salary,10000);assert.equal(otherDevice.months[0].salaryDate,'2026-12-05');assert.equal(otherDevice.months[0].bills[0].amount,500);assert.equal(otherDevice.months[0].version,1);
 const january=goalMonth({month:'2027-01',salaryDate:'2027-01-05',cardGoal:7000,bills:[]});assert.equal((await goalSave(env,january)).status,200);const data=await goalRead(env);assert.equal(data.months.find(m=>m.month==='2026-12').cardGoal,6000.55);assert.equal(data.months.find(m=>m.month==='2027-01').cardGoal,7000);
});

test('meta mensal D1: cliente antigo preserva meta e recorrência; null explícito remove só a meta',async()=>{
 const env={DB:goalDatabase()},rule={id:'condo-rule',changes:[{month:'2026-12',title:'Condomínio',amount:500,day:10,enabled:true}]},recurring={...goalBill(),recurring:true,recurrenceId:rule.id,recurrenceDay:10};
 assert.equal((await goalSave(env,goalMonth({bills:[recurring]}),0,'alice',{recurrenceUpdates:[{rule,expectedVersion:0}]})).status,200);
 const {cardGoal,...legacy}=goalMonth({salary:11000,bills:[{...goalBill(),paid:true}]});assert.equal((await goalSave(env,legacy,1)).status,200);
 let saved=await goalRead(env);assert.equal(saved.months[0].cardGoal,6000.55);assert.equal(saved.months[0].salary,11000);assert.equal(saved.months[0].bills[0].paid,true);assert.equal(saved.months[0].bills[0].recurrenceId,rule.id);assert.equal(saved.months[0].bills[0].recurring,true);assert.deepEqual(saved.recurrences[0].changes,rule.changes);assert.equal(saved.recurrences[0].version,1);
 assert.equal((await goalSave(env,{...saved.months[0],cardGoal:null},2)).status,200);saved=await goalRead(env);assert.equal(saved.months[0].cardGoal,null);assert.equal(saved.months[0].salary,11000);assert.equal(saved.months[0].bills[0].paid,true);assert.equal(saved.recurrences[0].version,1);
});

test('meta mensal D1: versões, conta e origem protegem meta e orçamento existentes',async()=>{
 const env={DB:goalDatabase()};assert.equal((await goalSave(env,goalMonth())).status,200);assert.equal((await goalSave(env,goalMonth({cardGoal:7500}),1)).status,200);const before=await goalRead(env);
 assert.equal((await goalSave(env,goalMonth({cardGoal:1,salary:1}),1)).status,409);assert.deepEqual(await goalRead(env),before);assert.equal((await goalRead(env,'bob')).months.length,0);
 assert.equal((await handleData(goalRequest('alice',{month:goalMonth({cardGoal:1}),expectedVersion:2},{Origin:'https://attacker.test'}),env)).status,403);assert.equal((await goalSave(env,goalMonth({cardGoal:1}),2,'bob')).status,409);assert.deepEqual(await goalRead(env),before);assert.equal((await handleData(goalRequest(null,{month:goalMonth(),expectedVersion:2}),env)).status,401);
});

test('meta mensal D1: valores inválidos não sobrescrevem meta e mês antigo começa sem meta',async()=>{
 const env={DB:goalDatabase()},legacy=goalMonth();delete legacy.cardGoal;assert.equal((await goalSave(env,legacy)).status,200);assert.equal((await goalRead(env)).months[0].cardGoal,null);assert.equal((await goalSave(env,goalMonth(),1)).status,200);const before=await goalRead(env);
 for(const cardGoal of [0,-1,1.234,1e9+.01,'6000',false,{},[]])assert.equal((await goalSave(env,goalMonth({cardGoal}),2)).status,400,String(cardGoal));assert.deepEqual(await goalRead(env),before);
});
