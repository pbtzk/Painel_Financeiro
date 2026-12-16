import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {handlePluggy,pluggyHandlerCompactReport,pluggyHandlerDiagnostics} from '../worker/pluggy-handler.js';
import {todayBR,addDays,suggest,essentialSuggestion} from '../web/finance.js';

// Synthetic fixtures only. No connection identifiers or customer data.
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),itemId=id(1),accountId=id(2),billId=id(3),transactionId=id(4),origin='https://example.com';
function database(){
 const sql=new DatabaseSync(':memory:');for(const file of readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort())sql.exec(readFileSync('drizzle/'+file,'utf8'));
 return {_sql:sql,prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sql.prepare(query).get(...args)||null},async all(){return {results:sql.prepare(query).all(...args)}},async run(){return sql.prepare(query).run(...args)},_all(){return {results:sql.prepare(query).all(...args)}}}},async batch(statements){sql.exec('BEGIN');try{const results=statements.map(statement=>statement._all());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}}};
}
function fixture(){
 const day=todayBR(),start=addDays(day,-10),closing=addDays(day,5),due=addDays(day,12),title='Loja exemplo',category=suggest(title),row={date:day,title,amount:100,category,essential:essentialSuggestion(title,category),importId:'pluggy:'+accountId+':'+transactionId};
 const group={key:'pluggy:'+accountId+':due:'+due,accountId,itemId,card:'Cartão exemplo',dueDate:due,forecastMonth:null,billId,start,closing,asOf:day,transactions:[row],needsReview:false,rejected:false,unassigned:false,warnings:[]};
 const statement={id:'invoice-example',name:'Cartão exemplo · '+due,source:'Pluggy',card:'Cartão exemplo',start,closing,asOf:day,confirmed:true,archived:false,goal:1000,reserved:0,transactions:[{...row}],pluggy:{accountId,itemId,groupKey:group.key,dueDate:due,billId,aliases:[]}};
 const binding={accountId,itemId,groupKey:group.key,statementId:statement.id,dueDate:due,forecastMonth:null,billId,aliases:[],auto:true,manualForecastMonth:false};
 const snapshot={items:[{item:{id:itemId,status:'UPDATED',executionStatus:'SUCCESS',lastUpdatedAt:day+'T12:00:00.000Z',connector:{name:'MeuPluggy'}}}]};
 const env={DB:database(),PLUGGY_ENCRYPTION_KEY:'12'.repeat(32),PLUGGY_OWNER_USER_ID:'example-owner',PLUGGY_CLIENT_ID:'private-client',PLUGGY_CLIENT_SECRET:'private-secret',PLUGGY_ITEM_IDS:JSON.stringify([itemId])};
 const config={clientId:env.PLUGGY_CLIENT_ID,itemIds:[itemId],useEnvironment:true,bindings:[binding],disconnected:false};
 env.DB._sql.prepare('INSERT INTO cofre_pluggy(user_id,data,version,updated_at) VALUES(?,?,5,?)').run('example-owner',JSON.stringify(config),'2020-01-01T00:00:00Z');
 env.DB._sql.prepare('INSERT INTO cofre_statements(user_id,id,data,version,updated_at) VALUES(?,?,?,7,?)').run('example-owner',statement.id,JSON.stringify(statement),'2020-01-01T00:00:00Z');
 const fetcher=async(url)=>{const path=new URL(url).pathname;if(path==='/auth')return Response.json({apiKey:'private-api-key'});if(path==='/items/'+itemId)return Response.json(snapshot.items[0].item);if(path==='/accounts')return Response.json({page:1,totalPages:1,total:1,results:[{id:accountId,itemId,type:'CREDIT',subtype:'CREDIT_CARD',name:'Cartão exemplo',currencyCode:'BRL'}]});if(path==='/bills')return Response.json({page:1,totalPages:1,total:2,results:[{id:billId,accountId,dueDate:due,billClosingDate:closing,totalAmount:100,totalAmountCurrencyCode:'BRL'},{id:id(9),accountId,dueDate:addDays(due,-35),billClosingDate:addDays(start,-1),totalAmount:0,totalAmountCurrencyCode:'BRL'}]});if(path==='/v2/transactions')return Response.json({results:[{id:transactionId,providerId:transactionId,accountId,date:day+'T15:00:00Z',description:title,amount:100,type:'DEBIT',currencyCode:'BRL',status:'POSTED',creditCardMetadata:{billId}}],next:null});throw Error('Unexpected test URL')};
 return {day,env,group,statement,binding,snapshot,fetcher};
}

test('compact report prioritizes recent blocked invoices and retains exact diagnostic counts',()=>{
 const f=fixture(),old={...f.statement,transactions:[{...f.statement.transactions[0],importId:'old',title:'Compra editada',description:'never-return-description',excludeFromGoal:true}]},diagnostics=pluggyHandlerDiagnostics(f.snapshot,[f.group],[old],[f.binding],1000,f.day);
 const report=pluggyHandlerCompactReport(diagnostics,'2026-01-01T12:00:00Z');
 assert.equal(report.primary.reason,'ANNOTATIONS_UNMATCHED');assert.equal(report.primary.unmatchedEdited,1);assert.equal(report.primary.fields.excludeFromGoal,1);assert.equal(report.primary.samples[0].candidateCounts.sameAmount,1);assert.equal(report.primary.providerTotal,100);assert.equal(report.primary.savedTotal,100);assert.deepEqual(report.reasonCounts,diagnostics.reasonCounts);assert.equal(report.at,'2026-01-01T12:00:00Z');
 const serialized=JSON.stringify(report);for(const forbidden of ['never-return-description','private-',itemId,accountId,billId,transactionId,'example-owner','importId','currentStatement'])assert.ok(!serialized.includes(forbidden),forbidden);
 const recentReview=diagnostics.groups[0],older={...recentReview,dueDate:'2000-01-21',forecastMonth:'2000-01',card:'Older blocked'},ordinary={...recentReview,reason:'AUTO_UPDATE_ELIGIBLE',action:'update',card:'Recent ordinary'},many=Array.from({length:12},(_,index)=>({...ordinary,card:'Other '+index}));
 const sorted=pluggyHandlerCompactReport({...diagnostics,totalGroups:15,groups:[older,ordinary,...many,recentReview]});assert.equal(sorted.primary.card,'Cartão exemplo');assert.equal(sorted.entries.length,8);assert.ok(!sorted.entries.some(entry=>entry.card==='Older blocked'));assert.equal(sorted.omittedGroups,7);
 const nextDate=new Date(diagnostics.month+'-01T12:00:00Z');nextDate.setUTCMonth(nextDate.getUTCMonth()+1);const nextMonth=nextDate.toISOString().slice(0,7),currentBlocked={...recentReview,dueDate:diagnostics.month+'-21',forecastMonth:null,card:'Current edited'},nextUnknown={...recentReview,dueDate:null,forecastMonth:nextMonth,reason:'CLOSING_UNKNOWN',currentStatement:null,card:'Future period'};
 assert.equal(pluggyHandlerCompactReport({...diagnostics,groups:[nextUnknown,currentBlocked]}).primary.card,'Current edited');
});

test('compact primary stays within the first truncated JSON prefix and samples are bounded',()=>{
 const sample={date:'2026-01-01',title:'Exemplo '.repeat(100),amount:1000000000,fields:['excludeFromGoal','emptyDescription','date','category','essential'],candidateCounts:{sameAmount:10000,sameTitle:10000,sameTitleAndAmount:10000},description:'must-not-appear',importId:'must-not-appear'};
 const row={card:'Card '.repeat(100),forecastMonth:'2026-01',reason:'ANNOTATIONS_UNMATCHED',action:'review',asOf:'2026-01-01',count:10000,total:1000000000,currentStatement:{asOf:'2026-01-01',count:10000,total:1000000000},reconciliation:{unmatchedEditedCount:10000,editedFieldCounts:{excludeFromGoal:10000,description:10000,date:10000,category:10000,essential:10000},unmatchedEdited:Array.from({length:20},()=>sample)}};
 const report=pluggyHandlerCompactReport({month:'2026-01',reasonCounts:{ANNOTATIONS_UNMATCHED:1},totalGroups:1,reviewGroups:1,changedUpdates:0,transactionUpdates:0,groups:[row]},'2026-01-01T12:00:00Z');
 assert.ok(new TextEncoder().encode(JSON.stringify(report.primary)).length<=1300);assert.ok(report.entries[0].samples.length<=3);assert.ok(report.primary.card.length<=80);assert.ok(report.entries[0].samples.every(value=>value.title.length<=64));assert.ok(!JSON.stringify(report).includes('must-not-appear'));
 const serialized=JSON.stringify({lastSyncReport:report,clientId:'private-client'});assert.ok(serialized.indexOf('"reasonCounts"')<1800);assert.ok(serialized.indexOf('ANNOTATIONS_UNMATCHED')<500);
});

test('normal sync persists report first without changing identical invoice or leaking credentials in report',async()=>{
 const f=fixture(),before=f.env.DB._sql.prepare('SELECT * FROM cofre_statements').get(),request=new Request(origin+'/api/pluggy/automation',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 const response=await handlePluggy(request,f.env,f.fetcher);assert.equal(response.status,200,await response.clone().text());assert.equal((await response.json()).unchanged,1);
 const saved=f.env.DB._sql.prepare('SELECT data FROM cofre_pluggy').get().data;assert.ok(saved.startsWith('{"lastSyncReport":'));const report=JSON.parse(saved).lastSyncReport;assert.equal(report.primary.reason,'AUTO_UPDATE_ELIGIBLE');assert.equal(report.primary.providerTotal,100);assert.equal(report.primary.savedTotal,100);assert.equal(report.changedUpdates,0);assert.equal(report.reasonCounts.AUTO_UPDATE_ELIGIBLE,1);assert.deepEqual(f.env.DB._sql.prepare('SELECT * FROM cofre_statements').get(),before);
 for(const forbidden of ['private-',itemId,accountId,billId,transactionId,'example-owner','ciphertext','clientId','encrypted'])assert.ok(!JSON.stringify(report).includes(forbidden),forbidden);
 const status=await handlePluggy(new Request(origin+'/api/pluggy/status',{headers:{'oai-authenticated-user-id':'example-owner'}}),f.env,f.fetcher);assert.deepEqual((await status.json()).lastSyncReport,report);
});

test('actual due month promotes one forecast binding despite a stale forecast month',async()=>{
 const f=fixture(),correctMonth=f.group.dueDate.slice(0,7),previous=new Date(correctMonth+'-01T12:00:00Z');previous.setUTCMonth(previous.getUTCMonth()-1);const wrongMonth=previous.toISOString().slice(0,7),forecastKey='pluggy:'+accountId+':forecast:'+correctMonth;
 const old={...f.statement,confirmed:false,closing:null,pluggy:{accountId,itemId,groupKey:forecastKey,dueDate:null,forecastMonth:correctMonth,aliases:[]}},binding={...f.binding,groupKey:forecastKey,billId:null,dueDate:null,forecastMonth:correctMonth,manualForecastMonth:true};
 f.env.DB._sql.prepare('UPDATE cofre_statements SET data = ?').run(JSON.stringify(old));const config=JSON.parse(f.env.DB._sql.prepare('SELECT data FROM cofre_pluggy').get().data);config.bindings=[binding];f.env.DB._sql.prepare('UPDATE cofre_pluggy SET data = ?').run(JSON.stringify(config));
 const fetcher=async(url,options)=>{const response=await f.fetcher(url,options);if(new URL(url).pathname!=='/v2/transactions')return response;const body=await response.json();body.results[0].creditCardMetadata.billForecastDate=wrongMonth;return Response.json(body)};
 const response=await handlePluggy(new Request(origin+'/api/pluggy/automation',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),f.env,fetcher);assert.equal(response.status,200,await response.clone().text());const result=await response.json();assert.equal(result.updated,1);assert.equal(result.imported,0);assert.equal(result.needsReview,0);
 const rows=f.env.DB._sql.prepare('SELECT * FROM cofre_statements').all();assert.equal(rows.length,1);assert.equal(rows[0].id,f.statement.id);const saved=JSON.parse(rows[0].data);assert.equal(saved.confirmed,true);assert.equal(saved.closing,f.group.closing);assert.equal(saved.pluggy.dueDate,f.group.dueDate);
 const report=JSON.parse(f.env.DB._sql.prepare('SELECT data FROM cofre_pluggy').get().data).lastSyncReport;assert.equal(report.primary.month,correctMonth);assert.equal(report.primary.reason,'AUTO_UPDATE_ELIGIBLE');
});

test('next forecast eligibility compares against actual bound due month rather than stale forecasts',()=>{
 const f=fixture(),dueMonth=f.group.dueDate.slice(0,7),date=new Date(dueMonth+'-01T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+1);const nextMonth=date.toISOString().slice(0,7);date.setUTCMonth(date.getUTCMonth()+1);const staleMonth=date.toISOString().slice(0,7);
 const binding={...f.binding,forecastMonth:staleMonth},group={...f.group,key:'pluggy:'+accountId+':forecast:'+nextMonth,billId:null,dueDate:null,forecastMonth:nextMonth,closing:null,unassigned:true,needsReview:true,warnings:['A instituição informou apenas o mês previsto. Confirme a fatura e o período.','O banco não informou o fechamento desta fatura. Confirme o período manualmente.']};
 const diagnostic=pluggyHandlerDiagnostics(f.snapshot,[group],[f.statement],[binding],1000,f.day);assert.equal(diagnostic.groups[0].reason,'AUTO_FORECAST_ELIGIBLE');assert.equal(diagnostic.groups[0].action,'create');assert.equal(diagnostic.eligibleImports,1);
});
