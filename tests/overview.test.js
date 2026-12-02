import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monthlyCardOverview} from '../web/overview.js';
import {estimateSpending} from '../web/projection.js';
import {newMonth} from '../web/monthly.js';
const overviewTestSettings={goal:99999,essentialDaily:50};
const overviewTestTx=(amount,date='2026-11-20',extra={})=>({date,title:'Loja',amount,category:'Compras',essential:false,...extra});
const overviewTestBill=(id,extra={})=>({id,name:id,source:'Pluggy',card:id,start:'2026-11-01',closing:'2026-11-30',asOf:'2026-11-20',confirmed:true,archived:false,goal:99999,reserved:0,transactions:[overviewTestTx(100)],pluggy:{accountId:id,dueDate:'2026-12-07'},...extra});
const overviewTestMonth=(extra={})=>({...newMonth('2026-12'),cardGoal:1000,...extra});

test('visão mensal soma projeções com o fechamento próprio de cada fatura, sem usar a fatura selecionada',()=>{
 const first=overviewTestBill('first',{closing:'2026-11-25',transactions:[overviewTestTx(200)]}),second=overviewTestBill('second',{start:'2026-11-10',closing:'2026-12-05',transactions:[overviewTestTx(110)]});
 const result=monthlyCardOverview([first,second],overviewTestMonth(),'2026-11-20',overviewTestSettings);
 assert.equal(result.actual,310);assert.equal(result.projected,250+260);assert.equal(result.projected,estimateSpending(first,'2026-11-20').projected+estimateSpending(second,'2026-11-20').projected);assert.equal(result.rows.find(row=>row.id==='first').closing,'2026-11-25');assert.equal(result.rows.find(row=>row.id==='second').closing,'2026-12-05');assert.equal(result.projectionComplete,true);
});
test('inclui todos os cartões do mês e ignora seleção manual do orçamento de salário',()=>{
 const rows=[overviewTestBill('a'),overviewTestBill('b'),overviewTestBill('archived',{archived:true,transactions:[overviewTestTx(999)]}),overviewTestBill('other-month',{pluggy:{accountId:'other',dueDate:'2027-01-07'}})];
 const result=monthlyCardOverview(rows,overviewTestMonth({selectionMode:'manual',statementIds:[]}), '2026-11-20',overviewTestSettings);
 assert.equal(result.cardCount,3);assert.equal(result.missingCardCount,1);assert.equal(result.statementCount,2);assert.equal(result.actual,200);assert.deepEqual(result.statementIds,['a','b']);assert.equal(result.cards.find(card=>card.accountId==='other').missing,true);
});
test('créditos reduzem o valor registrado e pagamentos de faturas não reduzem gastos',()=>{
 const bill=overviewTestBill('a',{transactions:[overviewTestTx(500),overviewTestTx(-20,'2026-11-19',{title:'Estorno'}),overviewTestTx(-1000,'2026-11-18',{title:'Pagamento recebido'})]});
 const result=monthlyCardOverview([bill],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.actual,480);assert.equal(result.cards[0].actual,480);assert.equal(result.progress,48);
});
test('não corta transações pelas datas do mês ou do ciclo',()=>{
 const bill=overviewTestBill('a',{transactions:[overviewTestTx(100,'2026-10-13'),overviewTestTx(50,'2026-12-13')]});
 const result=monthlyCardOverview([bill],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.actual,150);assert.equal(result.projected,225);assert.equal(result.daily.total,150);
});
test('mesmo cartão com faturas distintas mantém ambas as faturas sem misturar ou apagar IDs',()=>{
 const first=overviewTestBill('one',{card:'Nubank',pluggy:{accountId:'account',dueDate:'2026-12-05'},transactions:[overviewTestTx(100)]}),second=overviewTestBill('two',{card:'Nubank',pluggy:{accountId:'account',dueDate:'2026-12-20'},transactions:[overviewTestTx(250)]});
 const result=monthlyCardOverview([first,second],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.cardCount,1);assert.equal(result.statementCount,2);assert.equal(result.cards[0].invoiceCount,2);assert.deepEqual(result.cards[0].statementIds,['one','two']);assert.equal(result.cards[0].actual,350);assert.equal(result.actual,350);
});
test('faturas fechadas usam valor registrado; futuras e sem confirmação deixam projeção explicitamente incompleta',()=>{
 const closed=overviewTestBill('closed',{closing:'2026-11-10',asOf:'2026-11-12',reserved:500,transactions:[overviewTestTx(100,'2026-11-10')]}),future=overviewTestBill('future',{start:'2026-11-25',closing:'2026-12-20',transactions:[overviewTestTx(70)]}),unconfirmed=overviewTestBill('unconfirmed',{confirmed:false,closing:null,transactions:[overviewTestTx(50)]});
 const result=monthlyCardOverview([closed,future,unconfirmed],overviewTestMonth(),'2026-11-20',overviewTestSettings);
 assert.equal(result.actual,220);assert.equal(result.projected,220);assert.equal(result.reserved,0);assert.equal(result.closedCount,1);assert.equal(result.futureCount,1);assert.equal(result.unconfirmedCount,1);assert.equal(result.incompleteCount,2);assert.equal(result.projectedIncomplete,true);assert.equal(result.projectionComplete,false);assert.equal(result.daily,null);assert.equal(result.dailyReason,'unconfirmed_periods');assert.equal(result.rows.find(row=>row.id==='future').projectionReason,'future_period');assert.equal(result.rows.find(row=>row.id==='closed').projected,100);
});
test('CSV usa mês do fechamento e previsão bancária sem fechamento usa mês informado pelo banco',()=>{
 const csv=overviewTestBill('csv',{source:'file.csv',pluggy:undefined,closing:'2026-12-03'}),forecast=overviewTestBill('forecast',{confirmed:false,closing:null,pluggy:{accountId:'forecast',forecastMonth:'2026-12'}});
 const result=monthlyCardOverview([csv,forecast],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.statementCount,2);assert.equal(result.actual,200);assert.equal(result.incompleteCount,1);
});
test('sem meta mensal não inventa soma de metas individuais nem calcula limite diário',()=>{
 const result=monthlyCardOverview([overviewTestBill('a'),overviewTestBill('b')],newMonth('2026-12'),'2026-11-20',overviewTestSettings);assert.equal(result.goal,null);assert.equal(result.remaining,null);assert.equal(result.progress,null);assert.equal(result.daily,null);assert.equal(result.dailyReason,'goal_unset');assert.equal(result.actual,200);
});
test('limite diário é único entre cartões e usa união dos dias até o último fechamento',()=>{
 const a=overviewTestBill('a',{start:'2026-11-20',closing:'2026-11-21',transactions:[overviewTestTx(100,'2026-11-19')]}),b=overviewTestBill('b',{start:'2026-11-20',closing:'2026-11-23',transactions:[overviewTestTx(100,'2026-11-19')]});
 const result=monthlyCardOverview([a,b],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.latestOpenClosing,'2026-11-23');assert.equal(result.daily.daysLeft,4);assert.equal(result.daily.days.find(day=>day.phase==='today').available,200);assert.equal(result.daily.plannedNewSpending,800);assert.equal(result.daily.finalAtPlan,1000);assert.equal(result.daily.days.find(day=>day.date==='2026-11-23').available,200);assert.equal(result.daily.projectionWithoutAdjustment,result.projected);assert.deepEqual(result.daily.days.find(day=>day.date==='2026-11-21').eligibleStatementIds,['a','b']);assert.deepEqual(result.daily.days.find(day=>day.date==='2026-11-22').eligibleStatementIds,['b']);
});
test('excesso agregado de hoje zera o limite de hoje e redistribui os centavos restantes',()=>{
 const a=overviewTestBill('a',{start:'2026-11-19',closing:'2026-11-22',transactions:[overviewTestTx(100,'2026-11-19'),overviewTestTx(300)]}),b=overviewTestBill('b',{start:'2026-11-19',closing:'2026-11-23',transactions:[overviewTestTx(200)]});
 const result=monthlyCardOverview([a,b],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.actual,600);assert.equal(result.daily.days.find(day=>day.phase==='today').available,0);assert.equal(result.daily.plannedNewSpending,400);assert.equal(result.daily.finalAtPlan,1000);const future=result.daily.days.filter(day=>day.phase==='future');assert.equal(future[0].available,133.34);assert.equal(future.at(-1).available,133.33);
});
test('quando a meta global é atingida há apenas um teto essencial compartilhado, sem multiplicar por cartão',()=>{
 const a=overviewTestBill('a',{transactions:[overviewTestTx(500,'2026-11-02')]}),b=overviewTestBill('b',{transactions:[overviewTestTx(500,'2026-11-02')]});
 const result=monthlyCardOverview([a,b],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.daily.mode,'essential');assert.equal(result.daily.days.find(day=>day.phase==='today').available,12.5);assert.ok(result.daily.finalAtPlan>1000);assert.equal(result.cards.length,2);
});
test('reservas das abertas entram uma vez na projeção e no saldo da meta; reservas das fechadas não entram',()=>{
 const open=overviewTestBill('open',{reserved:50,transactions:[overviewTestTx(200)]}),closed=overviewTestBill('closed',{closing:'2026-11-10',reserved:500,transactions:[overviewTestTx(100)]});
 const result=monthlyCardOverview([open,closed],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.actual,300);assert.equal(result.reserved,50);assert.equal(result.projected,450);assert.equal(result.remaining,650);assert.equal(result.projectedRemaining,550);assert.equal(result.daily.finalAtPlan,1000);
});
test('dias observados antigos não ganham uma taxa menor por abrir a página depois',()=>{
 const bill=overviewTestBill('a',{asOf:'2026-11-10',transactions:[overviewTestTx(100,'2026-11-10')]});
 const result=monthlyCardOverview([bill],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.projected,300);assert.equal(result.staleCount,1);assert.equal(result.rows[0].stale,true);
});
test('todos encerrados não oferecem limite diário; resultados são puros e datas inválidas não geram uma projeção fictícia',()=>{
 const list=[overviewTestBill('closed',{closing:'2026-11-10'})],month=overviewTestMonth(),before=JSON.stringify({list,month});const result=monthlyCardOverview(list,month,'2026-11-20',overviewTestSettings);assert.equal(result.daily,null);assert.equal(result.dailyReason,'no_open_statements');assert.equal(result.projected,100);result.cards[0].rows[0].actual=999;assert.equal(JSON.stringify({list,month}),before);
 assert.equal(monthlyCardOverview(list,{month:'2026-13'},'2026-11-20'),null);assert.equal(monthlyCardOverview(list,month,'2026-02-30'),null);
});


test('meta menor que um centavo é tratada como não informada, sem dividir por zero',()=>{
 const result=monthlyCardOverview([overviewTestBill('a')],overviewTestMonth({cardGoal:.001}),'2026-11-20',overviewTestSettings);assert.equal(result.goal,null);assert.equal(result.progress,null);assert.equal(result.daily,null);assert.equal(result.dailyReason,'goal_unset');
});


test('todos os quatro cartões conhecidos aparecem quando um ainda não tem fatura do mês',()=>{
 const received=[overviewTestBill('nubank',{card:'Nubank'}),overviewTestBill('mp',{card:'Mercado Pago'}),overviewTestBill('gold',{card:'Itaú Gold'})];
 const platinum=overviewTestBill('platinum-nov',{card:'Itaú Platinum',pluggy:{accountId:'platinum',dueDate:'2026-11-20'},transactions:[overviewTestTx(999)]});
 const records=[...received,platinum],before=JSON.stringify(records);
 const result=monthlyCardOverview(records,overviewTestMonth(),'2026-11-20',overviewTestSettings),missing=result.cards.find(card=>card.accountId==='platinum');
 assert.equal(result.cardCount,4);assert.equal(result.missingCardCount,1);assert.equal(result.statementCount,3);assert.equal(result.actual,300);assert.equal(result.projected,450);assert.equal(result.projectedIncomplete,true);assert.equal(result.projectionComplete,false);assert.equal(result.daily,null);assert.equal(result.dailyReason,'missing_card_statements');
 assert.equal(missing.missing,true);assert.equal(missing.actual,null);assert.equal(missing.projected,null);assert.equal(missing.reserved,null);assert.equal(missing.invoiceCount,0);assert.deepEqual(missing.rows,[]);assert.deepEqual(missing.statementIds,[]);assert.equal(missing.lastKnownMonth,'2026-11');assert.equal(JSON.stringify(records),before);
});
test('cartão ausente usa último nome conhecido e não cria placeholders para CSV de outro mês',()=>{
 const old=overviewTestBill('old',{card:'Nome antigo',asOf:'2026-11-10',pluggy:{accountId:'same-account',dueDate:'2026-11-20'}}),latest=overviewTestBill('latest',{card:'Itaú Platinum',asOf:'2026-11-20',pluggy:{accountId:'same-account',dueDate:'2026-11-20'}}),csv=overviewTestBill('csv',{card:'CSV antigo',source:'old.csv',pluggy:undefined,closing:'2026-10-30'});
 const archived=overviewTestBill('archived',{archived:true,card:'Cartão desativado',pluggy:{accountId:'archived-account',dueDate:'2026-11-20'}});
 const result=monthlyCardOverview([latest,old,csv,archived],overviewTestMonth(),'2026-11-20',overviewTestSettings);
 assert.equal(result.cardCount,1);assert.equal(result.missingCardCount,1);assert.equal(result.cards[0].card,'Itaú Platinum');assert.equal(result.cards[0].lastKnownStatementId,'latest');assert.equal(result.hasCards,true);assert.equal(result.hasStatements,false);assert.equal(result.actual,0);assert.equal(result.projected,0);assert.equal(result.projectionComplete,false);assert.equal(result.projectedIncomplete,true);assert.equal(result.daily,null);
});
test('conta com fatura recebida no mês não ganha placeholder mesmo com outras faturas conhecidas',()=>{
 const current=overviewTestBill('current',{card:'Itaú Platinum',pluggy:{accountId:'account',dueDate:'2026-12-07'}}),previous=overviewTestBill('previous',{card:'Nome antigo',asOf:'2026-11-10',pluggy:{accountId:'account',dueDate:'2026-11-07'}});
 const result=monthlyCardOverview([previous,current],overviewTestMonth(),'2026-11-20',overviewTestSettings);assert.equal(result.cardCount,1);assert.equal(result.missingCardCount,0);assert.equal(result.cards[0].missing,false);assert.equal(result.cards[0].invoiceCount,1);assert.equal(result.cards[0].card,'Itaú Platinum');assert.equal(result.projectionComplete,true);assert.ok(result.daily);
});
test('falta de fatura em um mês histórico também é explicitamente incompleta',()=>{
 const prior=overviewTestBill('nov',{closing:'2026-11-13',asOf:'2026-11-20',pluggy:{accountId:'one',dueDate:'2026-11-20'}}),newOnly=overviewTestBill('dec',{pluggy:{accountId:'two',dueDate:'2026-12-07'}});
 const result=monthlyCardOverview([prior,newOnly],{...newMonth('2026-11'),cardGoal:1000},'2026-11-20',overviewTestSettings);assert.equal(result.statementCount,1);assert.equal(result.cardCount,2);assert.equal(result.missingCardCount,1);assert.equal(result.actual,100);assert.equal(result.projected,100);assert.equal(result.projectedIncomplete,true);assert.equal(result.dailyReason,'missing_card_statements');
});

test('fora da meta mantém a obrigação total e limita apenas os gastos incluídos, com fechamentos individuais',()=>{
 const first=overviewTestBill('card-a',{closing:'2026-11-25',transactions:[overviewTestTx(200),overviewTestTx(900,'2026-11-20',{excludeFromGoal:true}),overviewTestTx(-20,'2026-11-20',{title:'Estorno especial',excludeFromGoal:true})]});
 const second=overviewTestBill('card-b',{start:'2026-11-10',closing:'2026-12-05',transactions:[overviewTestTx(110),overviewTestTx(50,'2026-11-19',{excludeFromGoal:true})]});
 const result=monthlyCardOverview([first,second],overviewTestMonth(),'2026-11-20',overviewTestSettings);
 assert.equal(result.actual,1240);assert.equal(result.goalActual,310);assert.equal(result.excludedTotal,930);
 assert.equal(result.goalProjected,510);assert.equal(result.projected,1440);assert.equal(result.remaining,690);assert.equal(result.projectedRemaining,490);assert.equal(result.progress,31);assert.equal(result.projectedProgress,51);
 assert.equal(result.cards.find(card=>card.card==='card-a').goalActual,200);assert.equal(result.cards.find(card=>card.card==='card-a').excludedTotal,880);assert.equal(result.cards.find(card=>card.card==='card-a').projected,1130);
 assert.equal(result.rows.find(row=>row.id==='card-b').goalProjected,260);assert.equal(result.rows.find(row=>row.id==='card-b').projected,310);
 assert.equal(result.daily.mode,'target');assert.equal(result.daily.total,310);assert.equal(result.daily.actualTotal,1240);assert.equal(result.daily.excludedTotal,930);assert.equal(result.daily.projectionWithoutAdjustment,510);assert.equal(result.daily.finalAtPlan,1000);assert.equal(result.daily.plannedNewSpending,690);
 const today=result.daily.days.find(day=>day.phase==='today');assert.equal(today.spent,310);assert.equal(today.excludedSpent,880);
});

test('faturas fechadas e sem período conservam separados os valores fora da meta sem extrapolação',()=>{
 const closed=overviewTestBill('closed',{closing:'2026-11-10',reserved:500,transactions:[overviewTestTx(100,'2026-11-10'),overviewTestTx(450,'2026-11-10',{excludeFromGoal:true})]}),unconfirmed=overviewTestBill('unconfirmed',{confirmed:false,closing:null,transactions:[overviewTestTx(20),overviewTestTx(75,'2026-11-20',{excludeFromGoal:true})]});
 const result=monthlyCardOverview([closed,unconfirmed],overviewTestMonth(),'2026-11-20',overviewTestSettings);
 assert.equal(result.actual,645);assert.equal(result.projected,645);assert.equal(result.goalActual,120);assert.equal(result.goalProjected,120);assert.equal(result.excludedTotal,525);assert.equal(result.remaining,880);assert.equal(result.projectedRemaining,880);assert.equal(result.progress,12);assert.equal(result.daily,null);assert.equal(result.projectedIncomplete,true);
});

test('cartão sem fatura conserva valor desconhecido também na parcela da meta',()=>{
 const old=overviewTestBill('missing',{pluggy:{accountId:'missing-account',dueDate:'2026-11-20'}});
 const result=monthlyCardOverview([old],overviewTestMonth(),'2026-11-20',overviewTestSettings),card=result.cards[0];
 assert.equal(card.missing,true);assert.equal(card.goalActual,null);assert.equal(card.goalProjected,null);assert.equal(card.excludedTotal,null);
});
