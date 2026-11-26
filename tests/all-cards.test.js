import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allCardsView} from '../web/all-cards.js';
import {monthlyCardOverview} from '../web/overview.js';
import {spendingCalendar} from '../web/calendar.js';
import {newMonth} from '../web/monthly.js';
import {net} from '../web/finance.js';

const allCardsToday='2026-11-20';
const allCardsSettings={goal:99999,essentialDaily:50};
const allCardsMonth=extra=>({...newMonth('2026-12'),cardGoal:1000,...extra});
const allCardsTx=(amount,date='2026-11-19',extra={})=>({date,title:'Compra',amount,category:'Mercado',essential:true,...extra});
const allCardsInvoice=(id,extra={})=>({id,name:id,source:'Pluggy',card:id,start:'2026-11-20',closing:'2026-11-23',asOf:allCardsToday,confirmed:true,archived:false,goal:1000,reserved:0,pluggy:{accountId:id,dueDate:'2026-12-07'},transactions:[allCardsTx(100)],...extra});
function deepFreeze(value){if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))deepFreeze(child)}return value}

test('consolidado reutiliza exatamente o plano mensal único, sem somar limites individuais',()=>{
 const statements=[allCardsInvoice('a',{closing:'2026-11-21'}),allCardsInvoice('b')],month=allCardsMonth(),view=allCardsView(statements,month,allCardsToday,allCardsSettings),expected=monthlyCardOverview(statements,month,allCardsToday,allCardsSettings);
 assert.strictEqual(view.plan,view.summary.daily);assert.strictEqual(view.dailyToday,view.plan.days.find(day=>day.date===allCardsToday));assert.deepEqual(view.plan,expected.daily);assert.equal(view.dailyToday.available,200);
 const individual=statements.reduce((sum,statement)=>sum+spendingCalendar(statement,allCardsSettings,allCardsToday).days.find(day=>day.date===allCardsToday).available,0);assert.notEqual(view.dailyToday.available,individual);assert.equal(view.statement.goal,1000);assert.equal(view.statement.reserved,0);assert.equal(view.reason,'');
});
test('display copia lançamentos integralmente e mantém atribuição à origem sem mutar as fontes',()=>{
 const source=deepFreeze([allCardsInvoice('a',{transactions:[allCardsTx(100,'2026-10-01',{description:'Nota original',metadata:{tag:'preservar'}}),allCardsTx(-20,'2026-12-25',{title:'Estorno'})]}),allCardsInvoice('b',{transactions:[allCardsTx(50),allCardsTx(-500,'2026-11-10',{title:'Pagamento recebido'})]})]),month=deepFreeze(allCardsMonth()),before=JSON.stringify({source,month});
 const view=allCardsView(source,month,allCardsToday,allCardsSettings);assert.equal(view.statement.transactions.length,4);assert.equal(net(view.statement.transactions),130);assert.equal(view.summary.actual,130);assert.equal(view.statement.transactions[0].sourceStatementId,'a');assert.equal(view.statement.transactions[0].sourceTransactionIndex,0);assert.equal(view.statement.transactions[0].sourceCard,'a');assert.notStrictEqual(view.statement.transactions[0],source[0].transactions[0]);
 view.statement.transactions[0].description='Mudança só no display';view.statement.transactions[0].metadata.tag='Outra';assert.throws(()=>{view.statement.transactions[0].sourceStatementId='troca'});assert.equal(JSON.stringify({source,month}),before);
});
test('período exibido usa datas conhecidas; abertas definem o último fechamento e reservas de fechadas não entram',()=>{
 const open=allCardsInvoice('open',{start:'2026-11-15',closing:'2026-11-25',asOf:'2026-11-19',reserved:50}),closed=allCardsInvoice('closed',{start:'2026-10-15',closing:'2026-11-10',asOf:'2026-11-12',reserved:500,transactions:[allCardsTx(200,'2026-11-10')]}),view=allCardsView([open,closed],allCardsMonth(),allCardsToday,allCardsSettings);
 assert.equal(view.statement.start,'2026-10-15');assert.equal(view.statement.closing,'2026-11-25');assert.equal(view.statement.asOf,'2026-11-12');assert.equal(view.statement.confirmed,true);assert.equal(view.statement.reserved,50);assert.equal(view.summary.actual,300);assert.equal(view.statement.source,'Pluggy');assert.equal(view.allClosed,false);
});
test('sem meta não recorre a metas individuais nem inventa disponível zero',()=>{
 const statements=[allCardsInvoice('a',{goal:2000}),allCardsInvoice('b',{goal:3000})],view=allCardsView(statements,newMonth('2026-12'),allCardsToday,allCardsSettings);
 assert.equal(view.statement.goal,null);assert.equal(view.plan,null);assert.equal(view.dailyToday,null);assert.ok(view.reason.includes('meta mensal'));assert.equal(view.summary.actual,200);
});
test('cartão sem fatura do mês deixa o consolidado incompleto e sem limite diário',()=>{
 const received=allCardsInvoice('received'),missing=allCardsInvoice('prior',{pluggy:{accountId:'missing',dueDate:'2026-11-07'}}),view=allCardsView([received,missing],allCardsMonth(),allCardsToday,allCardsSettings);
 assert.equal(view.summary.missingCardCount,1);assert.equal(view.statement.transactions.length,1);assert.equal(view.statement.transactions[0].sourceStatementId,'received');assert.equal(view.plan,null);assert.equal(view.dailyToday,null);assert.equal(view.allClosed,false);assert.ok(view.reason.includes('sem fatura recebida'));
});
test('sem período conhecido não inventa fechamento ou snapshot e não calcula plano',()=>{
 const unconfirmed=allCardsInvoice('forecast',{start:null,closing:null,asOf:null,confirmed:false,pluggy:{accountId:'forecast',forecastMonth:'2026-12'}}),view=allCardsView([unconfirmed],allCardsMonth(),allCardsToday,allCardsSettings);
 assert.equal(view.statement.start,'2026-12-01');assert.equal(view.statement.closing,null);assert.equal(view.statement.asOf,null);assert.equal(view.statement.confirmed,false);assert.equal(view.plan,null);assert.equal(view.dailyToday,null);assert.ok(view.reason.includes('Confirme o período'));assert.equal(view.summary.actual,100);
});
test('faturas futuras e datas inválidas explicam ausência de limite sem criar uma estimativa',()=>{
 const future=allCardsView([allCardsInvoice('future',{start:'2026-11-25',closing:'2026-12-20'})],allCardsMonth(),allCardsToday,allCardsSettings);assert.equal(future.plan,null);assert.equal(future.dailyToday,null);assert.ok(future.reason.includes('ainda não iniciado'));assert.equal(future.statement.closing,'2026-12-20');
 const invalid=allCardsView([allCardsInvoice('invalid',{asOf:'2026-11-25'})],allCardsMonth(),allCardsToday,allCardsSettings);assert.equal(invalid.plan,null);assert.equal(invalid.statement.confirmed,false);assert.ok(invalid.reason.includes('Confira as datas'));
});
test('todas fechadas mantêm seus gastos registrados e não oferecem limite diário',()=>{
 const source=[allCardsInvoice('a',{start:'2026-10-20',closing:'2026-11-10',asOf:'2026-11-12'}),allCardsInvoice('b',{start:'2026-10-20',closing:'2026-11-15',asOf:'2026-11-18'})],view=allCardsView(source,allCardsMonth(),allCardsToday,allCardsSettings);
 assert.equal(view.summary.actual,200);assert.equal(view.allClosed,true);assert.equal(view.plan,null);assert.equal(view.dailyToday,null);assert.equal(view.statement.closing,'2026-11-15');assert.ok(view.reason.includes('encerradas'));
});
test('registros arquivados e de outro mês não entram nos lançamentos consolidados',()=>{
 const keep=allCardsInvoice('keep',{source:'arquivo.csv',pluggy:undefined,closing:'2026-12-03'}),archive=allCardsInvoice('archive',{archived:true}),other=allCardsInvoice('other',{pluggy:{accountId:'other',dueDate:'2027-01-07'}}),view=allCardsView([keep,archive,other],allCardsMonth(),allCardsToday,allCardsSettings);
 assert.equal(view.statement.id,'all-cards-2026-12');assert.equal(view.statement.card,'Todos os cartões');assert.equal(view.statement.source,'Consolidado');assert.equal(view.statement.archived,false);assert.deepEqual(view.statement.transactions.map(t=>t.sourceStatementId),['keep']);assert.equal(view.summary.actual,100);
});
test('mês ou data inválida retorna ausência explícita de display e de plano',()=>{
 for(const view of [allCardsView([],newMonth('2026-13'),allCardsToday),allCardsView([],allCardsMonth(),'2026-02-30')]){assert.equal(view.summary,null);assert.equal(view.statement,null);assert.equal(view.plan,null);assert.equal(view.dailyToday,null);assert.equal(view.allClosed,false);assert.ok(view.reason.includes('Confira o mês'))}
});
