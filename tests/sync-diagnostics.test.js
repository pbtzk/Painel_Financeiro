import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handlePluggy,pluggyHandlerDiagnostics} from '../worker/pluggy-handler.js';
import {todayBR,addDays,suggest,essentialSuggestion} from '../web/finance.js';

// Synthetic fixtures only. No financial accounts or production credentials.
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),itemId=id(1),accountId=id(2),billId=id(3),transactionId=id(4),origin='https://example.com';
function database(){
 const sql=new DatabaseSync(':memory:');for(const file of readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {_sql:sql,prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},async run(){return sql.prepare(query).run(...args)},_all(){return {results:sql.prepare(query).all(...args)}}}},async batch(statements){sql.exec('BEGIN');try{const rows=statements.map(statement=>statement._all());sql.exec('COMMIT');return rows}catch(error){sql.exec('ROLLBACK');throw error}}};
}
function fixture(){
 const day=todayBR(),closing=addDays(day,5),due=addDays(day,12),start=addDays(day,-29),title='Loja exemplo',category=suggest(title);
 const transaction={date:day,title,amount:100,category,essential:essentialSuggestion(title,category),importId:'pluggy:'+accountId+':'+transactionId};
 const group={key:'pluggy:'+accountId+':due:'+due,accountId,itemId,card:'Cartão exemplo',dueDate:due,forecastMonth:null,billId,start,closing,asOf:day,transactions:[transaction],needsReview:false,rejected:false,unassigned:false,warnings:[]};
 const statement={id:'invoice-example',name:'Cartão exemplo · '+due,source:'Pluggy',card:'Cartão exemplo',start,closing,asOf:day,confirmed:true,archived:false,goal:1000,reserved:0,transactions:[{...transaction}],pluggy:{accountId,itemId,groupKey:group.key,dueDate:due,billId,aliases:[]}};
 const binding={accountId,itemId,groupKey:group.key,statementId:statement.id,dueDate:due,forecastMonth:null,billId,aliases:[],auto:true,manualForecastMonth:false};
 const snapshot={items:[{item:{id:itemId,status:'UPDATED',executionStatus:'SUCCESS',lastUpdatedAt:day+'T12:00:00.000Z',connector:{name:'MeuPluggy'},clientId:'never-return-client',secret:'never-return-item-secret'}}]};
 const env={DB:database(),PLUGGY_ENCRYPTION_KEY:'12'.repeat(32),PLUGGY_OWNER_USER_ID:'example-owner',PLUGGY_CLIENT_ID:'never-return-client',PLUGGY_CLIENT_SECRET:'never-return-secret',PLUGGY_ITEM_IDS:JSON.stringify([itemId]),BUCKET:{objects:new Map(),async delete(key){this.objects.delete(key)}}};
 const config={clientId:env.PLUGGY_CLIENT_ID,itemIds:[itemId],useEnvironment:true,bindings:[binding],previewId:'existing-preview',previewExpiresAt:'2000-01-01T00:00:00Z',lastSyncAt:'2020-01-01T00:00:00Z',lastError:'Saved warning',disconnected:false};
 env.DB._sql.prepare('INSERT INTO cofre_pluggy(user_id,data,version,updated_at) VALUES(?,?,5,?)').run('example-owner',JSON.stringify(config),'2020-01-01T00:00:00Z');
 env.DB._sql.prepare('INSERT INTO cofre_statements(user_id,id,data,version,updated_at) VALUES(?,?,?,7,?)').run('example-owner',statement.id,JSON.stringify(statement),'2020-01-01T00:00:00Z');
 const provider={amount:100,total:100,consentExpired:false};
 const fetcher=async(url)=>{const parsed=new URL(url);if(parsed.pathname==='/auth')return Response.json({apiKey:'never-return-api-key'});if(parsed.pathname==='/items/'+itemId)return Response.json({...snapshot.items[0].item,...(provider.consentExpired?{consentExpiresAt:'2000-01-01T00:00:00Z'}:{})});if(parsed.pathname==='/accounts')return Response.json({page:1,totalPages:1,total:1,results:[{id:accountId,itemId,type:'CREDIT',subtype:'CREDIT_CARD',name:'Cartão exemplo',currencyCode:'BRL'}]});if(parsed.pathname==='/bills')return Response.json({page:1,totalPages:1,total:2,results:[{id:billId,accountId,dueDate:due,billClosingDate:closing,totalAmount:provider.total,totalAmountCurrencyCode:'BRL'},{id:id(9),accountId,dueDate:addDays(due,-35),billClosingDate:addDays(start,-1),totalAmount:0,totalAmountCurrencyCode:'BRL'}]});if(parsed.pathname==='/v2/transactions')return Response.json({results:[{id:transactionId,providerId:transactionId,accountId,date:day+'T15:00:00Z',description:title,amount:provider.amount,type:'DEBIT',currencyCode:'BRL',status:'POSTED',creditCardMetadata:{billId}}],next:null});throw Error('Unexpected test URL')};
 return {env,group,statement,binding,snapshot,provider,fetcher,day};
}
function request(path='/automation?diagnostics=1',user=null,body={},extraHeaders={}){return new Request(origin+'/api/pluggy'+path,{method:'POST',headers:{'Content-Type':'application/json',...(user?{'oai-authenticated-user-id':user,Origin:origin}:{}),...extraHeaders},body:JSON.stringify(body)})}
async function call(fixture,path,user,body,headers){const response=await handlePluggy(request(path,user,body,headers),fixture.env,fixture.fetcher);return {status:response.status,data:await response.json()}}
function records(env){return {config:env.DB._sql.prepare('SELECT * FROM cofre_pluggy').all(),statements:env.DB._sql.prepare('SELECT * FROM cofre_statements').all()}}

test('diagnostics reads provider and saved invoice without changing any records or previews',async()=>{
 const f=fixture(),before=records(f.env);f.env.BUCKET.objects.set('existing-preview','must-remain');
 const response=await call(f);assert.equal(response.status,200,JSON.stringify(response));const result=response.data;
 assert.equal(result.readOnly,true);assert.equal(result.eligibleUpdates,1);assert.equal(result.changedUpdates,0);assert.equal(result.transactionUpdates,0);assert.equal(result.groups[0].reason,'AUTO_UPDATE_ELIGIBLE');assert.equal(result.groups[0].dataChanged,false);assert.equal(result.groups[0].currentStatement.total,100);assert.equal(result.groups[0].reconciliation.matchedById,1);
 assert.deepEqual(records(f.env),before);assert.equal(f.env.BUCKET.objects.get('existing-preview'),'must-remain');
 const serialized=JSON.stringify(result);for(const forbidden of ['never-return',itemId,accountId,billId,transactionId,'example-owner','ciphertext','clientSecret','encrypted'])assert.ok(!serialized.includes(forbidden),forbidden);
 assert.deepEqual(Object.keys(result.providers[0]).sort(),['connector','executionStatus','lastUpdatedAt','status']);
});

test('diagnostics keeps owner, signed-in user, origin and automation body protections',async()=>{
 const f=fixture(),before=records(f.env);assert.equal((await call(f,'/automation?diagnostics=1','different-user')).status,401);assert.equal((await call(f,'/sync?diagnostics=1')).status,401);assert.equal((await call(f,'/automation?diagnostics=1',null,{userId:'different-user'})).status,400);assert.equal((await call(f,'/automation?diagnostics=1',null,{}, {Origin:'https://attacker.test'})).status,403);assert.equal((await call(f,'/sync?diagnostics=1','example-owner')).status,200);assert.deepEqual(records(f.env),before);
});

test('expired provider consent during diagnostics does not overwrite last error or saved financial data',async()=>{
 const f=fixture(),before=records(f.env);f.provider.consentExpired=true;const response=await call(f);assert.equal(response.status,409);assert.equal(response.data.code,'CONSENT_EXPIRED');assert.deepEqual(records(f.env),before);
});

test('diagnostics identifies unmatched edits and returns bounded samples without description contents',()=>{
 const f=fixture(),old={...f.statement,transactions:Array.from({length:12},(_,index)=>({...f.statement.transactions[0],importId:'old-'+index,title:'Old title '+index,description:index?'private-description':'',excludeFromGoal:true}))};
 const result=pluggyHandlerDiagnostics(f.snapshot,[f.group],[old],[f.binding],1000,f.day),row=result.groups[0];
 assert.equal(row.reason,'ANNOTATIONS_UNMATCHED');assert.equal(row.action,'review');assert.equal(row.reconciliation.unmatchedEditedCount,12);assert.equal(row.reconciliation.unmatchedEdited.length,10);assert.equal(row.reconciliation.omittedEditedSamples,2);assert.equal(row.reconciliation.editedFieldCounts.excludeFromGoal,12);assert.equal(row.reconciliation.editedFieldCounts.emptyDescription,undefined);assert.equal(row.reconciliation.editedFieldCounts.description,11);assert.equal(row.reconciliation.unmatchedEdited[0].candidateCounts.sameAmount,1);assert.ok(!JSON.stringify(result).includes('private-description'));
});

test('diagnostics reserves stable identity before duplicate exact matches and reports true update changes',()=>{
 const f=fixture(),old={...f.statement,transactions:[{...f.statement.transactions[0],description:'do not return'},{...f.statement.transactions[0],importId:undefined,essential:true}]},group={...f.group,transactions:[{...f.group.transactions[0],importId:'new-identity'},f.group.transactions[0]]};
 const result=pluggyHandlerDiagnostics(f.snapshot,[group],[old],[f.binding],1000,f.day),row=result.groups[0];assert.equal(row.reconciliation.matchedById,1);assert.equal(row.reconciliation.matchedExact,1);assert.equal(row.reconciliation.unmatchedEditedCount,0);assert.equal(row.reason,'AUTO_UPDATE_ELIGIBLE');assert.equal(row.transactionsChanged,true);assert.equal(result.changedUpdates,1);
});

test('diagnostics mirrors rejection, review, stale snapshot, missing bindings and ambiguous targets',()=>{
 const f=fixture(),check=(group=f.group,statements=[f.statement],bindings=[f.binding])=>pluggyHandlerDiagnostics(f.snapshot,[group],statements,bindings,1000,f.day).groups[0].reason;
 assert.equal(check({...f.group,rejected:true}),'GROUP_REJECTED');assert.equal(check({...f.group,needsReview:true,warnings:['Unknown financial inconsistency']}),'GROUP_REVIEW');assert.equal(check({...f.group,unassigned:true}),'GROUP_UNASSIGNED');assert.equal(check({...f.group,asOf:addDays(f.day,-1)}),'SNAPSHOT_OLDER');assert.equal(check(f.group,[],[f.binding]),'BINDING_TARGET_MISSING');assert.equal(check(f.group,[f.statement],[]),'BINDING_MISSING');assert.equal(check(f.group,[f.statement],[{...f.binding,auto:false}]),'MANUAL_ONLY');assert.equal(check(f.group,[f.statement],[f.binding,{...f.binding,statementId:'another-invoice'}]),'BINDING_CONFLICT');
});

test('normal repeated sync reports unchanged and leaves invoice version stable until provider data changes',async()=>{
 const f=fixture();const first=await call(f,'/automation');assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.data.updated,0);assert.equal(first.data.unchanged,1);assert.equal(records(f.env).statements[0].version,7);
 const second=await call(f,'/automation');assert.equal(second.data.updated,0);assert.equal(second.data.unchanged,1);assert.equal(records(f.env).statements[0].version,7);
 f.provider.amount=135;f.provider.total=135;const changed=await call(f,'/automation');assert.equal(changed.data.updated,1);assert.equal(changed.data.unchanged,0);const saved=records(f.env).statements;assert.equal(saved.length,1);assert.equal(saved[0].id,f.statement.id);assert.equal(saved[0].version,8);assert.equal(JSON.parse(saved[0].data).transactions[0].amount,135);
});

test('semantic equality ignores property order and top-level version metadata without ignoring edits',()=>{
 const f=fixture(),reordered=JSON.parse(JSON.stringify(f.statement, Object.keys(f.statement).reverse()));
 const shuffled={};for(const key of Object.keys(f.statement).reverse())shuffled[key]=f.statement[key];shuffled.version=99;shuffled.updatedAt='2000-01-01T00:00:00Z';
 const same=pluggyHandlerDiagnostics(f.snapshot,[f.group],[shuffled],[f.binding],1000,f.day);assert.equal(same.changedUpdates,0);
 const changed={...f.statement,reserved:25},different=pluggyHandlerDiagnostics(f.snapshot,[f.group],[changed],[f.binding],1000,f.day);assert.equal(different.changedUpdates,0);assert.equal(different.groups[0].currentStatement.total,100);assert.ok(reordered);
});
