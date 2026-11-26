import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spendingCalendar} from '../web/calendar.js';
import {analyze} from '../web/finance.js';
import {estimateSpending} from '../web/projection.js';
const settings={goal:1000,essentialDaily:50};
const tx=(date,amount,extra={})=>({date,title:'Loja',amount,category:'Compras',essential:false,...extra});
const bill=(transactions,extra={})=>({id:'calendar',card:'Nubank',name:'Fatura',source:'fatura.csv',start:'2026-11-01',closing:'2026-11-10',asOf:'2026-11-03',confirmed:true,archived:false,goal:1000,reserved:0,transactions,...extra});
const newSpending=result=>result.days.reduce((sum,day)=>sum+(day.available===null?0:Math.round(day.available*100)),0)/100;
test('projeção usa a mesma estimativa por categoria do painel, inclusive com saldo negativo em outra categoria',()=>{
 const statement=bill([tx('2026-11-01',1000,{category:'Mercado'}),tx('2026-11-01',-500,{category:'Tecnologia',title:'Estorno'})],{goal:6000,asOf:'2026-11-01'});
 const result=spendingCalendar(statement,settings,'2026-11-01');
 assert.equal(result.projectionWithoutAdjustment,9500);assert.equal(result.projectionWithoutAdjustment,estimateSpending(statement,'2026-11-01').projected);assert.equal(result.mode,'recovery');assert.equal(result.finalAtPlan,6000);
});

test('gasto excessivo de ontem reduz os próximos tetos e ainda fecha exatamente na meta',()=>{
 const normal=spendingCalendar(bill([tx('2026-11-01',100),tx('2026-11-02',100)]),settings,'2026-11-03');
 const excessive=spendingCalendar(bill([tx('2026-11-01',100),tx('2026-11-02',400)]),settings,'2026-11-03');
 assert.equal(normal.mode,'target');assert.equal(excessive.mode,'recovery');
 assert.equal(normal.baselineDaily,100);assert.ok(excessive.days.find(day=>day.date==='2026-11-04').available<normal.days.find(day=>day.date==='2026-11-04').available);
 assert.equal(excessive.finalAtPlan,1000);assert.equal(excessive.plannedNewSpending,500);assert.equal(newSpending(excessive),500);assert.equal(excessive.days[1].spent,400);assert.equal(excessive.days[1].available,null);
});
test('gasto alto hoje zera consumo adicional hoje e redistribui cada centavo entre os dias futuros',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',100),tx('2026-11-03',500)]),settings,'2026-11-03');
 const today=result.days.find(day=>day.date==='2026-11-03'),future=result.days.filter(day=>day.phase==='future');
 assert.equal(today.spent,500);assert.equal(today.available,0);assert.equal(today.limit,112.5);
 assert.equal(future.length,7);assert.equal(future[0].available,57.15);assert.equal(future.at(-1).available,57.14);assert.equal(newSpending(result),400);assert.equal(result.finalAtPlan,1000);
});
test('no fechamento de hoje o saldo restante pode ser consumido hoje, sem dividir por zero',()=>{
 const result=spendingCalendar(bill([tx('2026-11-02',600),tx('2026-11-10',100)],{asOf:'2026-11-10'}),settings,'2026-11-10');
 assert.equal(result.daysLeft,1);assert.equal(result.days.at(-1).available,300);assert.equal(result.days.at(-1).limit,400);assert.equal(result.plannedNewSpending,300);assert.equal(result.finalAtPlan,1000);
});
test('saldo de centavos, estorno e pagamento recebido mantêm a soma exata do plano',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',20),tx('2026-11-02',-.01,{title:'Estorno'}),tx('2026-11-02',-999,{title:'Pagamento recebido'})],{goal:100.01,reserved:.03}),settings,'2026-11-03');
 assert.equal(result.total,19.99);assert.equal(result.days[1].spent,-.01);assert.equal(result.plannedNewSpending,79.99);assert.equal(newSpending(result),79.99);assert.equal(result.finalAtPlan,100.01);
});
test('gastos previstos que já comprometem o saldo não prometem recuperação para a meta',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',800)],{reserved:300}),settings,'2026-11-03');
 assert.equal(result.mode,'committed');assert.equal(result.remaining,-100);assert.equal(result.plannedNewSpending,0);assert.equal(result.finalAtPlan,1100);assert.ok(result.days.filter(day=>day.phase!=='past').every(day=>day.available===0));
});
test('meta atingida usa o mesmo essencial disponível de hoje e reduz limites futuros progressivamente',()=>{
 const statement=bill([tx('2026-11-02',1000),tx('2026-11-03',2,{category:'Mercado',essential:true})]);
 const result=spendingCalendar(statement,settings,'2026-11-03'),analysis=analyze(statement,settings,'2026-11-03');
 const today=result.days.find(day=>day.phase==='today'),future=result.days.filter(day=>day.phase==='future');
 assert.equal(result.mode,'essential');assert.equal(today.available,analysis.availableToday);assert.equal(today.essentialSpent,2);assert.ok(future[0].limit<today.limit);assert.ok(future.at(-1).limit<future[0].limit);assert.ok(result.finalAtPlan>result.goal);assert.equal(result.finalAtPlan,Math.round((result.total+result.reserved+newSpending(result))*100)/100);
});
test('teto de alimentação cai mais quando a meta foi atingida cedo no ciclo',()=>{
 const early=spendingCalendar(bill([tx('2026-11-01',1000)],{asOf:'2026-11-09'}),settings,'2026-11-09');
 const late=spendingCalendar(bill([tx('2026-11-09',1000)],{asOf:'2026-11-09'}),settings,'2026-11-09');
 assert.equal(early.mode,'essential');assert.ok(early.days.find(day=>day.phase==='today').available<late.days.find(day=>day.phase==='today').available);assert.ok(early.finalAtPlan>1000);assert.ok(late.finalAtPlan>1000);
});
test('essencial já conhecido em uma data futura não é somado de novo ao plano',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',1000),tx('2026-11-04',50,{category:'Mercado',essential:true})]),settings,'2026-11-03');
 const future=result.days.find(day=>day.date==='2026-11-04');
 assert.equal(result.total,1050);assert.equal(future.essentialSpent,50);assert.equal(future.available,0);assert.equal(result.finalAtPlan,Math.round((1050+newSpending(result))*100)/100);
});
test('CSV antigo mantém projeção no ritmo da data coberta e dias sem cobertura ficam sinalizados',()=>{
 const statement=bill([tx('2026-11-01',400)],{asOf:'2026-11-02'}),result=spendingCalendar(statement,settings,'2026-11-06');
 assert.equal(result.stale,true);assert.equal(result.asOf,'2026-11-02');assert.equal(result.projectionWithoutAdjustment,2000);assert.equal(result.days.find(day=>day.date==='2026-11-02').covered,true);assert.equal(result.days.find(day=>day.date==='2026-11-03').covered,false);assert.equal(result.days.find(day=>day.date==='2026-11-06').phase,'today');assert.equal(result.finalAtPlan,1000);
});
test('datas corrigidas determinam o dia e csvDate não substitui a correção',()=>{
 const result=spendingCalendar(bill([tx('2026-11-03',100,{csvDate:'2026-11-02'})]),settings,'2026-11-03');
 assert.equal(result.days.find(day=>day.date==='2026-11-02').spent,0);assert.equal(result.days.find(day=>day.date==='2026-11-03').spent,100);
});
test('faturas sobrepostas continuam independentes e todos os lançamentos contam no total',()=>{
 const first=spendingCalendar(bill([tx('2026-10-31',100),tx('2026-11-03',50),tx('2026-11-11',20)]),settings,'2026-11-03');
 const second=spendingCalendar(bill([tx('2026-11-03',30)],{id:'other',start:'2026-11-03',closing:'2026-11-12'}),settings,'2026-11-03');
 assert.equal(first.total,170);assert.equal(first.outsideCycleSpent,120);assert.equal(first.outsideCycleCount,2);assert.equal(first.days.find(day=>day.date==='2026-11-03').spent,50);assert.equal(second.total,30);assert.equal(second.days[0].spent,30);assert.equal(first.finalAtPlan,1000);assert.equal(second.finalAtPlan,1000);
});
test('fatura fechada exibe dados reais sem plano novo nem previsão adicional',()=>{
 const result=spendingCalendar(bill([tx('2026-11-02',600)],{reserved:300}),settings,'2026-11-11');
 assert.equal(result.mode,'closed');assert.equal(result.state,'closed');assert.equal(result.daysLeft,0);assert.equal(result.finalAtPlan,600);assert.equal(result.projectionWithoutAdjustment,600);assert.equal(result.plannedNewSpending,0);assert.ok(result.days.every(day=>day.available===null&&day.limit===null));
});
test('período não confirmado, inválido ou futuro não gera calendário',()=>{
 assert.equal(spendingCalendar(bill([],{confirmed:false,closing:null}),settings,'2026-11-03'),null);
 assert.equal(spendingCalendar(bill([]),settings,'2026-10-31'),null);
 assert.equal(spendingCalendar(bill([],{start:'2026-02-30'}),settings,'2026-11-03'),null);
 assert.equal(spendingCalendar(bill([],{goal:0}),settings,'2026-11-03'),null);
});


test('hoje com estorno líquido usa saldo atual sem um teto negativo nem perder centavos',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',200),tx('2026-11-03',-50,{title:'Estorno'})]),settings,'2026-11-03');
 const today=result.days.find(day=>day.phase==='today');
 assert.equal(today.spent,-50);assert.equal(today.available,106.25);assert.equal(result.finalAtPlan,1000);assert.equal(newSpending(result),850);
});
test('previstos que comprometem exatamente a meta não são tratados como excesso já inevitável',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',800)],{reserved:200}),settings,'2026-11-03');
 assert.equal(result.mode,'committed');assert.equal(result.remaining,0);assert.equal(result.finalAtPlan,1000);assert.equal(result.plannedNewSpending,0);
});
test('dia com compra e estorno compensados mantém indicação de registros mesmo com líquido zero',()=>{
 const result=spendingCalendar(bill([tx('2026-11-03',10),tx('2026-11-03',-10,{title:'Estorno'})],{asOf:'2026-11-02'}),settings,'2026-11-03');
 const today=result.days.find(day=>day.phase==='today');
 assert.equal(today.spent,0);assert.equal(today.transactionCount,2);assert.equal(today.covered,false);assert.equal(result.days[0].transactionCount,0);assert.equal(result.days[0].limit,null);
});

test('conexão bancária atualizada no dia 20 não confirma gasto zero no dia 19 sem lançamentos recebidos',()=>{
 const source=bill([tx('2026-11-16',30.00),tx('2026-11-17',90.00),tx('2026-11-18',20.00)],{start:'2026-11-14',closing:'2026-12-13',asOf:'2026-11-20',goal:6000,source:'Pluggy',pluggy:{accountId:'nubank'}});
 const result=spendingCalendar(source,settings,'2026-11-20');
 assert.equal(result.bankData,true);assert.equal(result.latestTransactionDate,'2026-11-18');
 const missing=result.days.find(day=>day.date==='2026-11-19');
 assert.equal(missing.spent,0);assert.equal(missing.transactionCount,0);assert.equal(missing.covered,true);assert.equal(missing.recordStatus,'not_received');
 assert.equal(result.days.find(day=>day.date==='2026-11-20').recordStatus,'not_received');assert.equal(result.days.find(day=>day.date==='2026-11-21').recordStatus,'future');
 assert.equal(result.days.find(day=>day.date==='2026-11-16').recordStatus,'received');assert.equal(result.days.find(day=>day.date==='2026-11-16').spent,30.00);
 assert.equal(result.total,140.00);assert.equal(result.finalAtPlan,6000);
});
test('dia bancário com compra e estorno compensados é recebido, não ausência de dados',()=>{
 const result=spendingCalendar(bill([tx('2026-11-03',10),tx('2026-11-03',-10,{title:'Estorno'})],{source:'Pluggy',asOf:'2026-11-02'}),settings,'2026-11-03');
 const today=result.days.find(day=>day.phase==='today');assert.equal(result.bankData,true);assert.equal(today.spent,0);assert.equal(today.transactionCount,2);assert.equal(today.covered,false);assert.equal(today.recordStatus,'received');assert.equal(result.latestTransactionDate,'2026-11-03');
});
test('CSV preserva distinção entre vazio coberto, sem atualização e dias futuros',()=>{
 const result=spendingCalendar(bill([tx('2026-11-01',100)],{source:'nubank.csv',asOf:'2026-11-02'}),settings,'2026-11-03');
 assert.equal(result.bankData,false);assert.equal(result.latestTransactionDate,'2026-11-01');assert.equal(result.days[0].recordStatus,'received');assert.equal(result.days[1].recordStatus,'covered');assert.equal(result.days[2].recordStatus,'not_updated');assert.equal(result.days[3].recordStatus,'future');
});
test('último lançamento recebido ignora pagamentos e compras com data futura, sem fabricar data',()=>{
 const result=spendingCalendar(bill([tx('2026-11-02',50),tx('2026-11-03',-100,{title:'Pagamento recebido'}),tx('2026-11-04',100)],{source:'Pluggy'}),settings,'2026-11-03');
 assert.equal(result.latestTransactionDate,'2026-11-02');assert.equal(result.days.find(day=>day.date==='2026-11-03').recordStatus,'not_received');assert.equal(result.days.find(day=>day.date==='2026-11-04').recordStatus,'received');
 const paymentOnly=spendingCalendar(bill([tx('2026-11-03',-100,{title:'Pagamento recebido'})],{source:'Pluggy'}),settings,'2026-11-03');assert.equal(paymentOnly.latestTransactionDate,null);
});
test('metadados de recebimento não alteram o plano financeiro nem as datas dos lançamentos',()=>{
 const base=bill([tx('2026-11-01',100),tx('2026-11-03',400)],{reserved:50});
 const csv=spendingCalendar(base,settings,'2026-11-03'),bank=spendingCalendar({...base,source:'Pluggy',pluggy:{accountId:'nubank'}},settings,'2026-11-03');
 const financial=result=>({mode:result.mode,total:result.total,remaining:result.remaining,finalAtPlan:result.finalAtPlan,plannedNewSpending:result.plannedNewSpending,projection:result.projectionWithoutAdjustment,days:result.days.map(({date,spent,essentialSpent,available,limit})=>({date,spent,essentialSpent,available,limit}))});
 assert.deepEqual(financial(bank),financial(csv));
});
