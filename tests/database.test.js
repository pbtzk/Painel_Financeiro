import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handleData} from '../worker/handler.js';
const origin='https://example.com';
function database(){const sql=new DatabaseSync(':memory:');for(const file of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));return {
 prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},_all(){return {results:sql.prepare(query).all(...args)}}}},
 async batch(items){sql.exec('BEGIN');try{const results=items.map(item=>item._all());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}
}}
const req=(user,path='/api/data',body,headers={})=>new Request(origin+path,{method:body?'PUT':'GET',headers:{...(user?{'oai-authenticated-user-id':user}:{}),Origin:origin,'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})});
const statement=(id='one')=>({id,name:'Fatura',source:'fatura.csv',card:'Nubank',start:'2026-10-01',closing:'2026-10-31',asOf:'2026-10-31',confirmed:true,archived:false,goal:1000,reserved:0,transactions:[{date:'2026-10-02',title:'Mercado',amount:100,category:'Mercado',essential:true}]});
test('D1 real: histórico persiste após nova leitura e isola contas',async()=>{const env={DB:database()};assert.equal((await handleData(req(null),env)).status,401);let r=await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:0}),env);assert.equal(r.status,200);assert.equal((await r.json()).version,1);const data=await (await handleData(req('alice'),env)).json();assert.equal(data.statements[0].transactions[0].amount,100);assert.equal(data.statements.length,1);assert.equal((await (await handleData(req('bob'),env)).json()).statements.length,0)});
test('D1 real: conflito de versões impede sobrescrita de outro dispositivo',async()=>{const env={DB:database()};await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:0}),env);assert.equal((await handleData(req('alice','/api/statements/one',{statement:{...statement(),reserved:50},expectedVersion:1}),env)).status,200);assert.equal((await handleData(req('alice','/api/statements/one',{statement:{...statement(),reserved:999},expectedVersion:1}),env)).status,409);const data=await (await handleData(req('alice'),env)).json();assert.equal(data.statements[0].reserved,50)});
test('D1 real: IDs diferentes preservam duas faturas com cartão e referência idênticos',async()=>{const env={DB:database()};assert.equal((await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:0}),env)).status,200);const second=statement('two');second.transactions[0].amount=250;assert.equal((await handleData(req('alice','/api/statements/two',{statement:second,expectedVersion:0}),env)).status,200);const rows=(await (await handleData(req('alice'),env)).json()).statements;assert.equal(rows.length,2);assert.equal(rows.find(s=>s.id==='one').transactions[0].amount,100);assert.equal(rows.find(s=>s.id==='two').transactions[0].amount,250)});
test('D1 real: arquivar é reversível e preserva os lançamentos',async()=>{const env={DB:database()};await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:0}),env);assert.equal((await handleData(req('alice','/api/statements/one',{statement:{...statement(),archived:true},expectedVersion:1}),env)).status,200);assert.equal((await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:2}),env)).status,200);const data=await (await handleData(req('alice'),env)).json();assert.equal(data.statements[0].archived,false);assert.equal(data.statements[0].transactions.length,1)});
test('D1 real: configurações, validação de origem e dados',async()=>{const env={DB:database()};const body={settings:{goal:8000,essentialDaily:40},expectedVersion:0};assert.equal((await handleData(req('alice','/api/settings',body,{Origin:'https://other.com'}),env)).status,403);assert.equal((await handleData(req('alice','/api/settings',{settings:{goal:0,essentialDaily:40},expectedVersion:0}),env)).status,400);assert.equal((await handleData(req('alice','/api/settings',body),env)).status,200);assert.deepEqual((await (await handleData(req('alice'),env)).json()).settings,body.settings);const invalid=statement();invalid.transactions[0].category='Inventada';assert.equal((await handleData(req('alice','/api/statements/one',{statement:invalid,expectedVersion:0}),env)).status,400)});
test('meta antiga é recuperada do armazenamento anterior sem perda',async()=>{const env={DB:database(),BUCKET:{get:async()=>({json:async()=>({goal:7500})})}};assert.equal((await (await handleData(req('alice'),env)).json()).settings.goal,7500)});

const monthData=(extra={})=>({month:'2026-11',salary:10000,salaryDate:'2026-11-05',selectionMode:'auto',statementIds:[],bills:[{id:'condo',title:'Condomínio',amount:500,dueDate:'2026-11-10',paid:false,archived:false,statementId:null}],...extra});
test('D1 real: salário e contas extras persistem por mês e ficam isolados por conta',async()=>{const env={DB:database()};const r=await handleData(req('alice','/api/months/2026-11',{month:monthData(),expectedVersion:0}),env);assert.equal(r.status,200);const a=await (await handleData(req('alice'),env)).json(),b=await (await handleData(req('bob'),env)).json();assert.equal(a.months[0].salary,10000);assert.equal(a.months[0].bills[0].title,'Condomínio');assert.equal(a.months[0].version,1);assert.equal(b.months.length,0)});
test('D1 real: atualização de um mês não apaga outros meses',async()=>{const env={DB:database()};await handleData(req('alice','/api/months/2026-11',{month:monthData(),expectedVersion:0}),env);const december=monthData({month:'2026-12',salary:12000,salaryDate:'2026-12-05',bills:[]});assert.equal((await handleData(req('alice','/api/months/2026-12',{month:december,expectedVersion:0}),env)).status,200);assert.equal((await handleData(req('alice','/api/months/2026-11',{month:monthData({salary:10500}),expectedVersion:1}),env)).status,200);const a=await (await handleData(req('alice'),env)).json();assert.equal(a.months.length,2);assert.equal(a.months.find(m=>m.month==='2026-12').salary,12000)});
test('D1 real: conflito de versões protege salários e contas de outro dispositivo',async()=>{const env={DB:database()};await handleData(req('alice','/api/months/2026-11',{month:monthData(),expectedVersion:0}),env);await handleData(req('alice','/api/months/2026-11',{month:monthData({salary:11000}),expectedVersion:1}),env);assert.equal((await handleData(req('alice','/api/months/2026-11',{month:monthData({salary:99999}),expectedVersion:1}),env)).status,409);assert.equal((await (await handleData(req('alice'),env)).json()).months[0].salary,11000)});
test('D1 real: rejeita origem inválida, dados inválidos e vínculos com faturas de outra conta',async()=>{const env={DB:database()};assert.equal((await handleData(req('alice','/api/months/2026-11',{month:monthData(),expectedVersion:0},{Origin:'https://other.com'}),env)).status,403);assert.equal((await handleData(req('alice','/api/months/2026-11',{month:monthData({salary:-5}),expectedVersion:0}),env)).status,400);await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:0}),env);const linked=monthData();linked.bills[0].statementId='one';assert.equal((await handleData(req('bob','/api/months/2026-11',{month:linked,expectedVersion:0}),env)).status,400);assert.equal((await handleData(req('alice','/api/months/2026-11',{month:linked,expectedVersion:0}),env)).status,200)});

test('D1 real: faturas que compartilham dia 13 salvam seus próprios lançamentos fora da referência',async()=>{
 const env={DB:database()};
 const first={...statement('past'),start:'2026-09-14',closing:'2026-10-13',asOf:'2026-10-14',transactions:[{...statement().transactions[0],date:'2026-10-13',amount:100},{...statement().transactions[0],date:'2026-10-14',amount:50}]};
 const next={...statement('next'),start:'2026-10-13',closing:'2026-11-13',asOf:'2026-10-14',transactions:[{...statement().transactions[0],date:'2026-10-13',amount:200},{...statement().transactions[0],date:'2026-10-12',amount:25},{...statement().transactions[0],date:'2026-10-15',amount:5}]};
 assert.equal((await handleData(req('alice','/api/statements/past',{statement:first,expectedVersion:0}),env)).status,200);
 assert.equal((await handleData(req('alice','/api/statements/next',{statement:next,expectedVersion:0}),env)).status,200);
 const rows=(await (await handleData(req('alice'),env)).json()).statements;
 assert.deepEqual(rows.find(s=>s.id==='past').transactions,first.transactions);
 assert.deepEqual(rows.find(s=>s.id==='next').transactions,next.transactions);
});

test('D1 real: alterar referência ou restaurar uma fatura não substitui outra nem muda vínculos mensais',async()=>{
 const env={DB:database()};const first=statement('one'),second={...statement('two'),start:'2026-10-13',closing:'2026-11-13',asOf:'2026-10-31'};second.transactions[0].amount=250;
 await handleData(req('alice','/api/statements/one',{statement:first,expectedVersion:0}),env);
 await handleData(req('alice','/api/statements/two',{statement:second,expectedVersion:0}),env);
 const month=monthData({selectionMode:'manual',statementIds:['one'],bills:[{...monthData().bills[0],statementId:'one'}]});
 assert.equal((await handleData(req('alice','/api/months/2026-11',{month,expectedVersion:0}),env)).status,200);
 const edited={...first,start:second.start,closing:second.closing,asOf:second.asOf};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:edited,expectedVersion:1}),env)).status,200);
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:{...edited,archived:true},expectedVersion:2}),env)).status,200);
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:edited,expectedVersion:3}),env)).status,200);
 const data=await (await handleData(req('alice'),env)).json();
 assert.deepEqual(data.statements.find(s=>s.id==='one').transactions,first.transactions);
 assert.deepEqual(data.statements.find(s=>s.id==='two').transactions,second.transactions);
 assert.equal(data.statements.find(s=>s.id==='two').version,1);
 assert.deepEqual(data.months[0].statementIds,['one']);assert.equal(data.months[0].bills[0].statementId,'one');
});

test('D1 real: conserva datas efetiva e original, incluindo retorno explícito ao CSV',async()=>{
 const env={DB:database()},s=statement();
 s.transactions=[
  {...s.transactions[0],date:'2026-10-01',csvDate:'2026-10-02'},
  {...s.transactions[0],csvDate:'2026-10-02'},
  {...s.transactions[0],date:'2026-10-03'}
 ];
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env)).status,200);
 const data=await (await handleData(req('alice'),env)).json();
 assert.deepEqual(data.statements[0].transactions,s.transactions);
 assert.ok(!Object.hasOwn(data.statements[0].transactions[2],'csvDate'));
 const restored={...s,transactions:s.transactions.map(t=>t.csvDate?{...t,date:t.csvDate}:t)};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:restored,expectedVersion:1}),env)).status,200);
 assert.deepEqual((await (await handleData(req('alice'),env)).json()).statements[0].transactions,restored.transactions);
});

test('D1 real: rejeita data original inválida sem alterar a fatura existente',async()=>{
 const env={DB:database()},s=statement();
 await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env);
 for(const csvDate of [null,'2026-02-30','02/10/2026',123]){
  const invalid={...s,transactions:[{...s.transactions[0],csvDate}]};
  assert.equal((await handleData(req('alice','/api/statements/one',{statement:invalid,expectedVersion:1}),env)).status,400);
 }
 const data=await (await handleData(req('alice'),env)).json();
 assert.equal(data.statements[0].version,1);
 assert.deepEqual(data.statements[0].transactions,s.transactions);
});

test('D1 real: descrição persiste após recarregar e pode ser limpa explicitamente',async()=>{
 const env={DB:database()},s=statement();
 s.transactions=[
  {...s.transactions[0],date:'2026-10-01',csvDate:'2026-10-02',description:'Compras da semana\nAlmoço e mercado'},
  {...s.transactions[0],description:'a'.repeat(1000)},
  {...s.transactions[0]}
 ];
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env)).status,200);
 let saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 assert.deepEqual(saved.transactions,s.transactions);
 assert.ok(!Object.hasOwn(saved.transactions[2],'description'));
 const cleared={...s,transactions:s.transactions.map((t,i)=>i===0?{...t,description:''}:t)};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:cleared,expectedVersion:1}),env)).status,200);
 saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 assert.deepEqual(saved.transactions,cleared.transactions);
 assert.equal(saved.transactions[0].description,'');
 assert.equal(saved.transactions[0].title,'Mercado');
 assert.equal(saved.transactions[0].csvDate,'2026-10-02');
});

test('D1 real: rejeita descrição inválida sem sobrescrever dados existentes',async()=>{
 const env={DB:database()},s=statement();
 s.transactions[0].description='Descrição salva';
 await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env);
 for(const description of [null,123,false,{},[],'a'.repeat(1001)]){
  const invalid={...s,transactions:[{...s.transactions[0],description}]};
  assert.equal((await handleData(req('alice','/api/statements/one',{statement:invalid,expectedVersion:1}),env)).status,400);
 }
 const saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 assert.equal(saved.version,1);
 assert.deepEqual(saved.transactions,s.transactions);
});

test('D1 real: cliente antigo conserva descrições por ocorrência sem restaurar compras ou outros campos',async()=>{
 const env={DB:database()},s=statement(),base=s.transactions[0];
 s.transactions=[
  {...base,date:'2026-10-01',csvDate:base.date,description:'Primeira compra',category:'Outros',essential:false},
  {...base,description:'Segunda compra'},
  {...base,description:''},
  {...base,date:'2026-10-03',description:'Outro dia'},
  {...base,title:'Compra removida',description:'Não restaurar'}
 ];
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env)).status,200);
 const incoming={...s,reserved:50,transactions:[{...base},{...base},{...base},{...base,date:'2026-10-03'},{...base,date:'2026-10-04'}]};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:incoming,expectedVersion:1}),env)).status,200);
 const saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 const descriptions=['Primeira compra','Segunda compra','','Outro dia'];
 assert.deepEqual(saved.transactions,incoming.transactions.map((t,i)=>i<descriptions.length?{...t,description:descriptions[i]}:t));
 assert.equal(saved.reserved,50);
 assert.equal(saved.transactions.length,5);
 assert.ok(!Object.hasOwn(saved.transactions[0],'csvDate'));
 assert.ok(!Object.hasOwn(saved.transactions[4],'description'));
});

test('D1 real: limpeza explícita consome a duplicata correspondente e preserva a próxima nota',async()=>{
 const env={DB:database()},s=statement(),base=s.transactions[0];
 s.transactions=[{...base,description:'Primeira'},{...base,description:'Segunda'}];
 await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env);
 const incoming={...s,transactions:[{...base,description:''},{...base}]};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:incoming,expectedVersion:1}),env)).status,200);
 const saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 assert.deepEqual(saved.transactions,[{...base,description:''},{...base,description:'Segunda'}]);
});

test('D1 real: compatibilidade de descrições protege versão e conta e não preenche fatura nova',async()=>{
 const env={DB:database()},alice=statement(),bob=statement();
 alice.transactions[0].description='Nota Alice';bob.transactions[0].description='Nota Bob';
 await handleData(req('alice','/api/statements/one',{statement:alice,expectedVersion:0}),env);
 await handleData(req('bob','/api/statements/one',{statement:bob,expectedVersion:0}),env);
 const updated={...alice,transactions:[{...alice.transactions[0],description:'Alice atualizou'}]};
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:updated,expectedVersion:1}),env)).status,200);
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:statement(),expectedVersion:1}),env)).status,409);
 assert.equal((await handleData(req('bob','/api/statements/one',{statement:statement(),expectedVersion:2}),env)).status,409);
 assert.equal((await handleData(req('bob','/api/statements/one',{statement:statement(),expectedVersion:1}),env)).status,200);
 assert.equal((await handleData(req('bob','/api/statements/missing',{statement:statement('missing'),expectedVersion:1}),env)).status,409);
 assert.equal((await handleData(req('bob','/api/statements/two',{statement:statement('two'),expectedVersion:0}),env)).status,200);
 const savedAlice=(await (await handleData(req('alice'),env)).json()).statements[0];
 const savedBob=(await (await handleData(req('bob'),env)).json()).statements;
 assert.equal(savedAlice.transactions[0].description,'Alice atualizou');
 assert.equal(savedBob.find(s=>s.id==='one').transactions[0].description,'Nota Bob');
 assert.ok(!Object.hasOwn(savedBob.find(s=>s.id==='two').transactions[0],'description'));
});

test('D1 real: limite de tamanho também considera descrições preservadas após o merge',async()=>{
 const env={DB:database()},s=statement(),base=s.transactions[0];
 s.transactions=Array.from({length:1300},(_,i)=>({...base,title:'M',amount:i+1,description:'a'.repeat(1000)}));
 assert.equal((await handleData(req('alice','/api/statements/one',{statement:s,expectedVersion:0}),env)).status,200);
 const incoming={...s,transactions:s.transactions.map(({description,...t})=>({...t,title:' '.repeat(499)+'M'}))};
 const response=await handleData(req('alice','/api/statements/one',{statement:incoming,expectedVersion:1}),env);
 assert.equal(response.status,413);
 assert.equal((await response.json()).error,'Fatura muito grande. Máximo de 1,8 MB após processamento.');
 const saved=(await (await handleData(req('alice'),env)).json()).statements[0];
 assert.equal(saved.version,1);
 assert.deepEqual(saved.transactions,s.transactions);
});
