import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleData} from '../worker/handler.js';
import {validateStatement} from '../web/model.js';
import {preserveEdits} from '../web/finance.js';
const meta={accountId:'11111111-1111-4111-8111-111111111111',itemId:'22222222-2222-4222-8222-222222222222',groupKey:'pluggy:account:due:2026-10-21',dueDate:'2026-10-21',forecastMonth:'2026-10',billId:'bank-bill'};
const row={date:'2026-10-02',title:'Mercado',amount:100,category:'Mercado',essential:true,description:'Compra da semana',importId:'pluggy:account:transaction'};
const s=()=>({id:'linked',name:'Fatura',source:'Pluggy',card:'Nubank',start:'2026-10-01',closing:'2026-10-14',asOf:'2026-10-15',confirmed:true,archived:false,goal:1000,reserved:0,pluggy:structuredClone(meta),transactions:[{...row}]});
function database(){const sql=new DatabaseSync(':memory:');for(const file of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));return {prepare(q){let values=[];return {bind(...v){values=v;return this},async first(){return sql.prepare(q).get(...values)||null},async all(){return {results:sql.prepare(q).all(...values)}}}}}}
const req=(path,body)=>new Request('https://example.com'+path,{method:body?'PUT':'GET',headers:{'oai-authenticated-user-id':'owner',Origin:'https://example.com','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
test('edições em fatura preservam identificadores bancários e proveniência para clientes antigos',async()=>{
 const env={DB:database()},statement=s();assert.equal((await handleData(req('/api/statements/linked',{statement,expectedVersion:0}),env)).status,200);
 delete statement.pluggy;delete statement.transactions[0].importId;delete statement.transactions[0].description;statement.transactions[0].category='Alimentação';
 assert.equal((await handleData(req('/api/statements/linked',{statement,expectedVersion:1}),env)).status,200);
 const saved=(await (await handleData(req('/api/data'),env)).json()).statements[0];assert.deepEqual(saved.pluggy,meta);assert.equal(saved.transactions[0].importId,row.importId);assert.equal(saved.transactions[0].description,row.description);assert.equal(saved.transactions[0].category,'Alimentação');
});
test('CSV posterior mantém a identidade bancária das compras correspondentes',()=>{
 const incoming={...row};delete incoming.importId;delete incoming.description;const result=preserveEdits([incoming],[row]);assert.equal(result[0].importId,row.importId);assert.equal(result[0].description,row.description);
});
test('modelo rejeita metadados inválidos sem impedir faturas antigas ou novas sem integração',()=>{
 assert.equal(validateStatement(s()),true);const old=s();delete old.pluggy;delete old.transactions[0].importId;assert.equal(validateStatement(old),true);
 for(const patch of [{accountId:'invalid'},{dueDate:'2026-02-30'},{aliases:['x'.repeat(301)]},{forecastMonth:'2026-13'}])assert.equal(validateStatement({...s(),pluggy:{...meta,...patch}}),false);
 const invalid=s();invalid.transactions[0].importId='x'.repeat(301);assert.equal(validateStatement(invalid),false);
});
