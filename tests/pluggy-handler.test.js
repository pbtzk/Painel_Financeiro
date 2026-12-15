import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync,readdirSync} from 'node:fs';
import {handlePluggy,pluggyHandlerEncrypt,pluggyHandlerDecrypt} from '../worker/pluggy-handler.js';
import {todayBR,addDays} from '../web/finance.js';
const pID=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),pItem=pID(1),pAccount=pID(2),pBill=pID(3),pOrigin='https://example.com',pSecret='secret-never-return-this';
function pDB(){const sql=new DatabaseSync(':memory:');for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+f,'utf8'));return {_sql:sql,beforeBatch:null,prepare(query){let args=[];return {bind(...v){args=v;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},async run(){return sql.prepare(query).run(...args)},_all(){return {results:sql.prepare(query).all(...args)}}}},async batch(items){if(this.beforeBatch){const fn=this.beforeBatch;this.beforeBatch=null;fn(sql)}sql.exec('BEGIN');try{const result=items.map(s=>s._all());sql.exec('COMMIT');return result}catch(error){sql.exec('ROLLBACK');throw error}}}}
function pBucket(){const objects=new Map();return {objects,async put(k,v){objects.set(k,v)},async get(k){return objects.has(k)?{json:async()=>JSON.parse(objects.get(k))}:null},async delete(k){objects.delete(k)}}}
function pEnv(owner='alice'){return {DB:pDB(),BUCKET:pBucket(),PLUGGY_ENCRYPTION_KEY:'12'.repeat(32),PLUGGY_OWNER_USER_ID:owner,PLUGGY_CLIENT_ID:'client-test',PLUGGY_CLIENT_SECRET:pSecret,PLUGGY_ITEM_IDS:JSON.stringify([pItem])}}
function pReq(user,path='/status',body,headers={}){return new Request(pOrigin+'/api/pluggy'+path,{method:path==='/config'?'PUT':body===undefined?'GET':'POST',headers:{...(user?{'oai-authenticated-user-id':user}:{}),...(body!==undefined?{Origin:pOrigin,'Content-Type':'application/json'}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})})}
function pProvider({count=1,forecast=false}={}){
 const day=todayBR(),close=addDays(day,20),due=addDays(close,7);const data={amount:100,total:100,empty:false,denied:false,forecast,previous:false,wait:null,calls:[]};
 const accounts=Array.from({length:count},(_,i)=>({id:pID(2+i*10),itemId:pItem,type:'CREDIT',subtype:'CREDIT_CARD',name:i?'Itaú':'Nubank',number:i?'5678':'1234',currencyCode:'BRL'}));
 return {data,close,due,accounts,fetcher:async(url,options)=>{const u=new URL(url);data.calls.push(u.pathname);if(u.pathname==='/auth'){if(data.wait)await data.wait;if(data.denied)return Response.json({sensitive:'upstream-sensitive'},{status:401});return Response.json({apiKey:'not-returned-api-key'})}if(u.pathname==='/items/'+pItem)return Response.json({id:pItem,status:'UPDATED',executionStatus:'SUCCESS',lastUpdatedAt:new Date().toISOString(),connector:{name:'Nubank'}});if(u.pathname==='/accounts')return Response.json({page:1,totalPages:1,total:accounts.length,results:accounts});if(u.pathname==='/bills'){const account=u.searchParams.get('accountId'),i=accounts.findIndex(a=>a.id===account),bills=data.forecast?[]:[{id:pID(3+i*10),accountId:account,dueDate:due,billClosingDate:close,totalAmount:data.total,totalAmountCurrencyCode:'BRL'}];if(data.previous)bills.push({id:pID(9+i*10),accountId:account,dueDate:addDays(due,-30),billClosingDate:addDays(day,-1),totalAmount:0,totalAmountCurrencyCode:'BRL'});return Response.json({page:1,totalPages:1,total:bills.length,results:bills})}if(u.pathname==='/v2/transactions'){const account=u.searchParams.get('accountId'),i=accounts.findIndex(a=>a.id===account);return Response.json({results:data.empty?[]:[{id:pID(4+i*10),providerId:pID(4+i*10),accountId:account,date:day+'T15:00:00.000Z',description:'Mercado',amount:data.amount,type:'DEBIT',currencyCode:'BRL',status:'POSTED',creditCardMetadata:data.forecast?{billForecastDate:due.slice(0,7)}:{billId:pID(3+i*10),billForecastDate:due.slice(0,7)}}],next:null})}throw Error('Unexpected provider URL')}
 };
}
async function pCall(env,provider,user,path,body,headers){const response=await handlePluggy(pReq(user,path,body,headers),env,provider.fetcher);return {status:response.status,data:await response.json()}}
function pStatements(env,user='alice'){return env.DB._sql.prepare('SELECT data, version FROM cofre_statements WHERE user_id = ? ORDER BY id').all(user).map(r=>({...JSON.parse(r.data),version:r.version}))}
function pStoredStatement(id,extra={}){const day=todayBR();return {id,name:'CSV original',source:'original.csv',card:'Nubank',start:addDays(day,-1),closing:addDays(day,20),asOf:day,confirmed:true,archived:false,goal:8000,reserved:0,transactions:[{date:day,title:'Mercado',amount:100,category:'Mercado',essential:true}],...extra}}
function pInsert(env,s,user='alice'){env.DB._sql.prepare('INSERT INTO cofre_statements(user_id,id,data,version,updated_at) VALUES(?,?,?,1,?)').run(user,s.id,JSON.stringify(s),new Date().toISOString())}
async function pPreview(env,provider,user='alice'){const r=await pCall(env,provider,user,'/preview',{});assert.equal(r.status,200,JSON.stringify(r));return r.data}
function pSelection(group,extra={}){return {key:group.key,targetId:null,card:group.card,start:group.start,closing:group.closing,goal:8000,reserved:0,auto:true,...extra}}
async function pApply(env,provider,preview,selections){return pCall(env,provider,'alice','/apply',{previewId:preview.previewId,selections:selections||preview.groups.map(g=>pSelection(g))})}

test('Pluggy handler: autenticação, origem e fallback de ambiente só para proprietário',async()=>{
 const env=pEnv(),provider=pProvider();assert.equal((await pCall(env,provider,null,'/status')).status,401);const owner=await pCall(env,provider,'alice','/status'),other=await pCall(env,provider,'bob','/status');assert.equal(owner.data.configured,true);assert.equal(owner.data.environment,true);assert.equal(other.data.configured,false);assert.ok(!JSON.stringify(owner).includes(pSecret));assert.equal((await pCall(env,provider,'alice','/preview',{}, {Origin:'https://attacker.test'})).status,403);assert.equal(provider.data.calls.length,0);
});
test('Pluggy handler: segredo usa AES-GCM por usuário e nunca retorna em status',async()=>{
 const env=pEnv(),provider=pProvider();let r=await pCall(env,provider,'alice','/config',{clientId:'client-test',clientSecret:pSecret,itemIds:[pItem],expectedVersion:0});assert.equal(r.status,200);assert.equal(r.data.hasSecret,true);const row=env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice'),data=JSON.parse(row.data);assert.ok(!row.data.includes(pSecret));assert.equal(await pluggyHandlerDecrypt(data.encrypted,'alice',env),pSecret);await assert.rejects(()=>pluggyHandlerDecrypt(data.encrypted,'bob',env));const encrypted=await pluggyHandlerEncrypt(pSecret,'alice',env);assert.notDeepEqual(encrypted,data.encrypted);
 r=await pCall(env,provider,'alice','/config',{clientId:'client-test',clientSecret:'',itemIds:[pItem],expectedVersion:r.data.version});assert.equal(r.status,200);assert.ok(!JSON.stringify(r).includes(pSecret));assert.equal((await pCall(env,provider,'alice','/config',{clientId:'different-client',itemIds:[pItem],expectedVersion:r.data.version})).status,400);
});
test('Pluggy handler: prévia é somente leitura, não expõe transações nem segredos e substitui blob anterior',async()=>{
 const env=pEnv(),provider=pProvider();const first=await pPreview(env,provider);assert.equal(first.groups.length,1);assert.equal(first.groups[0].count,1);assert.equal(first.groups[0].total,100);assert.equal(first.groups[0].transactions,undefined);assert.equal(pStatements(env).length,0);assert.equal(env.BUCKET.objects.size,1);assert.ok(![...env.BUCKET.objects.values()][0].includes(pSecret));const second=await pPreview(env,provider);assert.notEqual(second.previewId,first.previewId);assert.equal(env.BUCKET.objects.size,1);assert.equal((await pApply(env,provider,first)).status,400);
});
test('Pluggy handler: aplicar cria fatura com import IDs e sincronização mantém quantidade e anotações',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);const applied=await pApply(env,provider,preview);assert.equal(applied.status,200,JSON.stringify(applied));assert.equal(applied.data.imported,1);assert.equal(env.BUCKET.objects.size,0);let rows=pStatements(env);assert.equal(rows.length,1);assert.ok(rows[0].transactions[0].importId.startsWith('pluggy:'));const edited=rows[0];edited.transactions[0].description='Anotação pessoal';edited.transactions[0].category='Outros';env.DB._sql.prepare('UPDATE cofre_statements SET data=?,version=version+1 WHERE id=?').run(JSON.stringify(edited),edited.id);
 provider.data.amount=150;provider.data.total=150;const synced=await pCall(env,provider,'alice','/sync',{});assert.equal(synced.status,200,JSON.stringify(synced));assert.equal(synced.data.updated,1,JSON.stringify(synced));rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].transactions[0].amount,150);assert.equal(rows[0].transactions[0].description,'Anotação pessoal');assert.equal(rows[0].transactions[0].category,'Outros');
});
test('Pluggy handler: fatura modificada depois da prévia impede aplicação parcial',async()=>{
 const env=pEnv(),provider=pProvider({count:2});pInsert(env,pStoredStatement('existing'));const preview=await pPreview(env,provider);env.DB._sql.prepare('UPDATE cofre_statements SET version=2 WHERE id=?').run('existing');const selections=preview.groups.map((g,i)=>pSelection(g,{targetId:i===0?'existing':null}));const applied=await pApply(env,provider,preview,selections);assert.equal(applied.status,409);assert.equal(pStatements(env).length,1);assert.equal(pStatements(env)[0].version,2);
});
test('Pluggy handler: CAS dentro do batch protege todas as faturas quando há corrida entre dispositivos',async()=>{
 const env=pEnv(),provider=pProvider({count:2});pInsert(env,pStoredStatement('first'));pInsert(env,pStoredStatement('second',{card:'Itaú'}));const preview=await pPreview(env,provider);const selections=preview.groups.map((g,i)=>pSelection(g,{targetId:i?'second':'first'}));env.DB.beforeBatch=sql=>sql.prepare('UPDATE cofre_statements SET version=version+1 WHERE id=?').run('second');const applied=await pApply(env,provider,preview,selections);assert.equal(applied.status,409,JSON.stringify(applied));const rows=pStatements(env);assert.equal(rows.find(s=>s.id==='first').version,1);assert.equal(rows.find(s=>s.id==='second').version,2);assert.equal(JSON.parse(env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice').data).bindings.length,0);
});
test('Pluggy handler: dados vazios, divergência financeira e erro do provedor preservam fatura salva',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);assert.equal((await pApply(env,provider,preview)).status,200);const original=pStatements(env);provider.data.empty=true;let r=await pCall(env,provider,'alice','/sync',{});assert.equal(r.status,200);assert.equal(r.data.updated,0);assert.deepEqual(pStatements(env),original);provider.data.empty=false;provider.data.amount=50;provider.data.total=100;r=await pCall(env,provider,'alice','/sync',{});assert.equal(r.status,200);assert.equal(r.data.updated,0);assert.ok(r.data.needsReview>0);assert.deepEqual(pStatements(env),original);provider.data.denied=true;r=await pCall(env,provider,'alice','/sync',{});assert.equal(r.status,502);assert.deepEqual(pStatements(env),original);assert.ok(!JSON.stringify(r).includes('upstream-sensitive'));assert.ok(!JSON.stringify(r).includes(pSecret));
});
test('Pluggy handler: alterações sem correspondência exigem cópia de preservação explícita',async()=>{
 const env=pEnv(),provider=pProvider();const source=pStoredStatement('original');source.transactions[0]={...source.transactions[0],title:'Outra compra',description:'Não perder'};pInsert(env,source);const preview=await pPreview(env,provider);let applied=await pApply(env,provider,preview,[pSelection(preview.groups[0],{targetId:'original'})]);assert.equal(applied.status,409);assert.equal(pStatements(env).length,1);applied=await pApply(env,provider,preview,[pSelection(preview.groups[0],{targetId:'original',preserveOriginal:true})]);assert.equal(applied.status,200,JSON.stringify(applied));const rows=pStatements(env);assert.equal(rows.length,2);assert.equal(rows.find(s=>s.id==='original').archived,false);assert.equal(rows.find(s=>s.id!=='original').archived,true);assert.equal(rows.find(s=>s.id!=='original').transactions[0].description,'Não perder');
});
test('Pluggy handler: lease bloqueia duas sincronizações simultâneas e é liberado no fim',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);assert.equal((await pApply(env,provider,preview)).status,200);let release,entered;const started=new Promise(r=>entered=r);provider.data.wait=new Promise(r=>release=r);const original=provider.fetcher;provider.fetcher=async(...args)=>{if(new URL(args[0]).pathname==='/auth')entered();return original(...args)};const first=pCall(env,provider,'alice','/sync',{});await started;const second=await pCall(env,provider,'alice','/sync',{});assert.equal(second.status,409);assert.equal(second.data.code,'SYNC_LOCKED');release();assert.equal((await first).status,200);assert.equal(env.DB._sql.prepare('SELECT lock_token FROM cofre_pluggy WHERE user_id=?').get('alice').lock_token,null);
});
test('Pluggy handler: automação só usa proprietário fixo, não aceita origem externa ou IDs no corpo',async()=>{
 const env=pEnv(),provider=pProvider();assert.equal((await pCall(env,provider,'bob','/automation',{})).status,401);assert.equal((await pCall(env,provider,null,'/automation',{}, {Origin:'https://attacker.test'})).status,403);assert.equal((await pCall(env,provider,null,'/automation',{userId:'bob'})).status,400);const r=await pCall(env,provider,null,'/automation',{});assert.equal(r.status,200);assert.equal(r.data.updated,0);assert.equal(pStatements(env,'bob').length,0);
});
test('Pluggy handler: bootstrap usa apenas plano de ambiente, preserva CSV e mantém forecast sem datas inventadas',async()=>{
 const env=pEnv(),provider=pProvider({forecast:true});const source=pStoredStatement('csv-original');source.transactions[0].description='Anotação original';pInsert(env,source);const month=provider.due.slice(0,7),key='pluggy:'+pAccount+':forecast:'+month;env.PLUGGY_BOOTSTRAP_PLAN=JSON.stringify([{key,targetId:'csv-original',card:'Nubank',start:source.start,closing:source.closing,goal:6000,reserved:0,auto:true,preserveOriginal:true}]);const result=await pCall(env,provider,null,'/automation',{});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.archived,1);let rows=pStatements(env);assert.equal(rows.length,2);assert.equal(rows.find(s=>s.id==='csv-original').goal,6000);assert.ok(rows.find(s=>s.id!=='csv-original').archived);assert.equal(rows.find(s=>s.id!=='csv-original').transactions[0].description,'Anotação original');provider.data.amount=120;let updated=await pCall(env,provider,null,'/automation',{});assert.equal(updated.status,200,JSON.stringify(updated));assert.equal(updated.data.updated,1);assert.equal(pStatements(env).length,2);
 const other=pEnv(),pre=await pPreview(other,provider),unconfirmed=await pApply(other,provider,pre,[pSelection(pre.groups[0],{confirmed:false,closing:null})]);assert.equal(unconfirmed.status,200,JSON.stringify(unconfirmed));rows=pStatements(other);assert.equal(rows[0].confirmed,false);assert.equal(rows[0].closing,null);const unchanged=await pCall(other,provider,'alice','/sync',{});assert.equal(unchanged.data.updated,0);assert.equal(unchanged.data.unchanged,1);
});
test('Pluggy handler: desconectar remove acesso automático e preserva todo histórico financeiro',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);await pApply(env,provider,preview);const before=pStatements(env);const r=await pCall(env,provider,'alice','/disconnect',{});assert.equal(r.status,200);assert.deepEqual(pStatements(env),before);assert.equal((await pCall(env,provider,'alice','/status')).data.configured,false);assert.equal((await pCall(env,provider,'alice','/sync',{})).status,409);
});

test('Pluggy handler: previsão sem período é promovida ao fechamento informado sem duplicar fatura',async()=>{
 const env=pEnv(),provider=pProvider({forecast:true}),preview=await pPreview(env,provider),applied=await pApply(env,provider,preview,[pSelection(preview.groups[0],{confirmed:false,closing:null})]);assert.equal(applied.status,200,JSON.stringify(applied));const original=pStatements(env)[0];assert.equal(original.confirmed,false);provider.data.forecast=false;provider.data.previous=true;const synced=await pCall(env,provider,'alice','/sync',{});assert.equal(synced.status,200,JSON.stringify(synced));assert.equal(synced.data.updated,1,JSON.stringify(synced));const rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].id,original.id);assert.equal(rows[0].confirmed,true);assert.equal(rows[0].closing,provider.close);assert.ok(rows[0].pluggy.aliases.includes(original.pluggy.groupKey));
});
test('Pluggy handler: erro interno com code e status não expõe detalhes nem controla resposta',async()=>{
 const env=pEnv(),provider=pProvider();env.DB.prepare=()=>{throw Object.assign(new Error('SQL secret upstream-details'),{code:'SQLITE_SECRET',status:418})};const response=await pCall(env,provider,'alice','/status');assert.equal(response.status,503);assert.equal(response.data.code,'INTEGRATION_FAILED');assert.ok(!JSON.stringify(response).includes('SQL'));assert.ok(!JSON.stringify(response).includes('upstream-details'));
});
test('Pluggy handler: prévia de outro usuário não pode ser aplicada',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);const configured=await pCall(env,provider,'bob','/config',{clientId:'client-test',clientSecret:pSecret,itemIds:[pItem],expectedVersion:0});assert.equal(configured.status,200);const response=await pCall(env,provider,'bob','/apply',{previewId:preview.previewId,selections:preview.groups.map(g=>pSelection(g))});assert.equal(response.status,400);assert.equal(pStatements(env,'alice').length,0);assert.equal(pStatements(env,'bob').length,0);
});
test('Pluggy handler: limite de faturas impede inserção e vínculo parcial',async()=>{
 const env=pEnv(),provider=pProvider();for(let i=0;i<200;i++)pInsert(env,pStoredStatement('quota-'+i));const preview=await pPreview(env,provider),response=await pApply(env,provider,preview);assert.equal(response.status,422,JSON.stringify(response));assert.equal(response.data.code,'LIMIT_EXCEEDED');assert.equal(pStatements(env).length,200);assert.equal(JSON.parse(env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice').data).bindings.length,0);
});

test('Pluggy handler: pagamento primeiro e bill sem previsão preservam vínculo pelo mês do vencimento',async()=>{
 const env=pEnv(),provider=pProvider({forecast:true}),preview=await pPreview(env,provider);assert.equal((await pApply(env,provider,preview,[pSelection(preview.groups[0],{confirmed:false,closing:null})])).status,200);const original=pStatements(env)[0];provider.data.forecast=false;provider.data.previous=true;const base=provider.fetcher;provider.fetcher=async(...args)=>{const response=await base(...args);if(new URL(args[0]).pathname!=='/v2/transactions')return response;const payload=await response.json(),purchase=payload.results[0];delete purchase.creditCardMetadata.billForecastDate;payload.results.unshift({...purchase,id:pID(99),providerId:pID(99),description:'Pagamento recebido',operationType:'PAGAMENTO_FATURA',amount:-100,type:'CREDIT',creditCardMetadata:{billId:pBill}});return Response.json(payload)};let result=await pCall(env,provider,'alice','/sync',{});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.updated,1,JSON.stringify(result));assert.equal(result.data.imported,0);let rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].id,original.id);assert.equal(rows[0].confirmed,true);assert.equal(rows[0].closing,provider.close);assert.equal(rows[0].transactions.length,2);assert.ok(rows[0].pluggy.aliases.includes(original.pluggy.groupKey));assert.equal(rows[0].pluggy.forecastMonth,undefined);
 // The same month also matches an older binding which only records its due date.
 const record=env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice'),config=JSON.parse(record.data);config.bindings[0].aliases=[];env.DB._sql.prepare('UPDATE cofre_pluggy SET data=?,version=version+1 WHERE user_id=?').run(JSON.stringify(config),'alice');provider.fetcher=base;provider.data.forecast=true;provider.data.previous=false;result=await pCall(env,provider,'alice','/sync',{});assert.equal(result.data.updated,1,JSON.stringify(result));rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].id,original.id);
});
test('Pluggy handler: mês ambíguo exige revisão e correspondência exata tem prioridade',async()=>{
 const env=pEnv(),provider=pProvider({forecast:true}),preview=await pPreview(env,provider);assert.equal((await pApply(env,provider,preview,[pSelection(preview.groups[0],{confirmed:false,closing:null})])).status,200);const first=pStatements(env)[0],day=todayBR();pInsert(env,pStoredStatement('same-month',{start:addDays(day,-30),closing:addDays(day,-5)}));first.start=addDays(day,-30);first.closing=addDays(day,-10);first.confirmed=true;env.DB._sql.prepare('UPDATE cofre_statements SET data=?,version=version+1 WHERE id=?').run(JSON.stringify(first),first.id);let config=JSON.parse(env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice').data);config.bindings.push({...config.bindings[0],statementId:'same-month',groupKey:'another-bank-bill',aliases:[]});env.DB._sql.prepare('UPDATE cofre_pluggy SET data=?,version=version+1 WHERE user_id=?').run(JSON.stringify(config),'alice');provider.data.forecast=false;provider.data.previous=true;const before=pStatements(env);let result=await pCall(env,provider,'alice','/sync',{});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.updated,0);assert.equal(result.data.imported,0);assert.ok(result.data.needsReview>0);assert.deepEqual(pStatements(env),before);
 config=JSON.parse(env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice').data);config.bindings[0].aliases=['pluggy:'+pAccount+':due:'+provider.due];env.DB._sql.prepare('UPDATE cofre_pluggy SET data=?,version=version+1 WHERE user_id=?').run(JSON.stringify(config),'alice');result=await pCall(env,provider,'alice','/sync',{});assert.equal(result.data.updated,1,JSON.stringify(result));assert.equal(result.data.imported,0);assert.equal(pStatements(env).length,2);
});

test('Pluggy handler: faturas bancárias distintas no mesmo mês não são vinculadas automaticamente',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);assert.equal((await pApply(env,provider,preview)).status,200);const before=pStatements(env),base=provider.fetcher,newDue=addDays(provider.due,Number(provider.due.slice(-2))<27?1:-1),newBill=pID(55);assert.equal(newDue.slice(0,7),provider.due.slice(0,7));provider.data.previous=true;provider.fetcher=async(...args)=>{const response=await base(...args),path=new URL(args[0]).pathname;if(!['/bills','/v2/transactions'].includes(path))return response;const payload=await response.json();if(path==='/bills'){payload.results[0].id=newBill;payload.results[0].dueDate=newDue}else{payload.results[0].creditCardMetadata={billId:newBill}}return Response.json(payload)};const result=await pCall(env,provider,'alice','/sync',{});assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.updated,0);assert.equal(result.data.imported,0);assert.ok(result.data.needsReview>0);assert.deepEqual(pStatements(env),before);
});

test('Pluggy handler: correção do vencimento do mesmo billId atualiza a fatura vinculada sem criar cópia',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);
 assert.equal((await pApply(env,provider,preview)).status,200);
 const original=pStatements(env)[0];original.goal=7500;original.reserved=250;original.transactions[0].description='Preservar anotação';
 env.DB._sql.prepare('UPDATE cofre_statements SET data=?,version=version+1 WHERE id=?').run(JSON.stringify(original),original.id);
 const base=provider.fetcher,newDue=addDays(provider.due,32),newClosing=addDays(provider.close,32);
 assert.notEqual(newDue.slice(0,7),provider.due.slice(0,7));provider.data.previous=true;
 provider.fetcher=async(...args)=>{
  const response=await base(...args),path=new URL(args[0]).pathname;
  if(!['/bills','/v2/transactions'].includes(path))return response;
  const payload=await response.json();
  if(path==='/bills'){const bill=payload.results.find(bill=>bill.id===pBill);bill.dueDate=newDue;bill.billClosingDate=newClosing}
  else payload.results[0].creditCardMetadata.billForecastDate=newDue.slice(0,7);
  return Response.json(payload);
 };
 const result=await pCall(env,provider,'alice','/sync',{});
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.imported,0,JSON.stringify(result));assert.equal(result.data.updated,1);
 const rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].id,original.id);
 assert.equal(rows[0].goal,7500);assert.equal(rows[0].reserved,250);assert.equal(rows[0].transactions[0].description,'Preservar anotação');
 assert.equal(rows[0].pluggy.dueDate,newDue);assert.ok(rows[0].pluggy.aliases.includes(original.pluggy.groupKey));
 const repeated=await pCall(env,provider,'alice','/sync',{});assert.equal(repeated.data.imported,0);assert.equal(pStatements(env).length,1);
});

test('Pluggy handler: mudança de IDs do provedor mantém a mesma fatura pelo vencimento',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);
 await pApply(env,provider,preview);const original=pStatements(env)[0];original.transactions[0].description='Manter anotação';
 env.DB._sql.prepare('UPDATE cofre_statements SET data=?,version=version+1 WHERE id=?').run(JSON.stringify(original),original.id);
 const base=provider.fetcher;provider.data.previous=true;
 provider.fetcher=async(...args)=>{
  const response=await base(...args),path=new URL(args[0]).pathname;
  if(!['/bills','/v2/transactions'].includes(path))return response;
  const payload=await response.json();
  if(path==='/bills')payload.results.find(bill=>bill.id===pBill).id=pID(55);
  else{payload.results[0].id=pID(56);payload.results[0].providerId=pID(56);payload.results[0].creditCardMetadata.billId=pID(55)}
  return Response.json(payload);
 };
 const result=await pCall(env,provider,'alice','/sync',{});
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.updated,1);assert.equal(result.data.imported,0);
 const rows=pStatements(env);assert.equal(rows.length,1);assert.equal(rows[0].id,original.id);
 assert.equal(rows[0].pluggy.billId,pID(55));assert.equal(rows[0].transactions[0].description,'Manter anotação');
});

test('Pluggy handler: billId vinculado a destinos ambíguos não cria terceira fatura em outro mês',async()=>{
 const env=pEnv(),provider=pProvider(),preview=await pPreview(env,provider);await pApply(env,provider,preview);
 const original=pStatements(env)[0],other={...original,id:'ambiguous-bill',pluggy:{...original.pluggy,groupKey:'pluggy:'+pAccount+':due:'+addDays(provider.due,-30)}};
 pInsert(env,other);
 const config=JSON.parse(env.DB._sql.prepare('SELECT data FROM cofre_pluggy WHERE user_id=?').get('alice').data);
 config.bindings.push({...config.bindings[0],statementId:other.id,groupKey:other.pluggy.groupKey,dueDate:addDays(provider.due,-30),aliases:[]});
 env.DB._sql.prepare('UPDATE cofre_pluggy SET data=?,version=version+1 WHERE user_id=?').run(JSON.stringify(config),'alice');
 const base=provider.fetcher,newDue=addDays(provider.due,32);provider.data.previous=true;
 provider.fetcher=async(...args)=>{
  const response=await base(...args),path=new URL(args[0]).pathname;if(!['/bills','/v2/transactions'].includes(path))return response;
  const payload=await response.json();
  if(path==='/bills'){const bill=payload.results.find(bill=>bill.id===pBill);bill.dueDate=newDue;bill.billClosingDate=addDays(provider.close,32)}
  else payload.results[0].creditCardMetadata.billForecastDate=newDue.slice(0,7);
  return Response.json(payload);
 };
 const before=pStatements(env),result=await pCall(env,provider,'alice','/sync',{});
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.updated,0);assert.equal(result.data.imported,0);assert.ok(result.data.needsReview>0);
 assert.deepEqual(pStatements(env),before);
});
