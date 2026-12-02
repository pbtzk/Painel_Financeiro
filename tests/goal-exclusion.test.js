import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze,goalNet,excludedNet,net,historyData,insights,parseCSV,preserveEdits,fingerprint} from '../web/finance.js';
import {estimateSpending} from '../web/projection.js';
import {spendingCalendar} from '../web/calendar.js';
import {monthlySummary,newMonth} from '../web/monthly.js';
const settings={goal:1000,essentialDaily:50};
const tx=(date,amount,extra={})=>({date,title:'Compra fictícia',amount,category:'Compras',essential:false,...extra});
const bill=(transactions,extra={})=>({id:'goal-test',card:'Cartão de teste',name:'Fatura de teste',source:'test.csv',start:'2026-11-01',closing:'2026-11-10',asOf:'2026-11-03',confirmed:true,archived:false,goal:1000,reserved:0,transactions,...extra});

test('fora da meta mantém obrigação integral sem consumir saldo, média ou limite diário',()=>{
 const rows=[tx('2026-11-01',100),tx('2026-11-03',20),tx('2026-11-02',1000,{excludeFromGoal:true}),tx('2026-11-03',30,{category:'Mercado',essential:true,excludeFromGoal:true}),tx('2026-11-03',-50,{title:'Estorno fictício',excludeFromGoal:true}),tx('2026-11-03',-8000,{title:'Pagamento recebido',excludeFromGoal:true})];
 const s=bill(rows,{reserved:30}),a=analyze(s,settings,'2026-11-03');
 assert.equal(net(rows),1100);assert.equal(goalNet(rows),120);assert.equal(excludedNet(rows),980);
 assert.equal(a.total,1100);assert.equal(a.goalTotal,120);assert.equal(a.excludedTotal,980);assert.equal(a.remaining,850);assert.equal(a.rate,40);assert.equal(a.projection,430);assert.equal(a.hitDate,null);assert.equal(a.essentialCap,null);assert.equal(a.spentToday,20);assert.equal(a.availableToday,88.75);
 const plan=spendingCalendar(s,settings,'2026-11-03'),day=plan.days.find(d=>d.phase==='today');
 assert.equal(plan.total,120);assert.equal(plan.actualTotal,1100);assert.equal(plan.excludedTotal,980);assert.equal(plan.finalAtPlan,1000);assert.equal(plan.plannedNewSpending,850);assert.equal(plan.projectionWithoutAdjustment,430);
 assert.equal(day.spent,20);assert.equal(day.excludedSpent,-20);assert.equal(day.actualSpent,0);assert.equal(day.transactionCount,3);assert.equal(day.available,88.75);
});

test('compra essencial fora da meta não antecipa atingimento nem reduz teto essencial',()=>{
 const included=[tx('2026-11-09',1000),tx('2026-11-09',2,{category:'Mercado',essential:true})];
 const extras=[tx('2026-11-01',4000,{excludeFromGoal:true}),tx('2026-11-09',50,{category:'Mercado',essential:true,excludeFromGoal:true})];
 const s=bill([...included,...extras],{asOf:'2026-11-09'}),base=analyze(bill(included,{asOf:'2026-11-09'}),settings,'2026-11-09'),a=analyze(s,settings,'2026-11-09');
 for(const key of ['remaining','rate','hitDate','essentialCap','availableToday','spentToday','projection'])assert.equal(a[key],base[key],key);
 assert.equal(a.hitDate,'2026-11-09');assert.equal(a.total,5052);assert.equal(a.goalTotal,1002);
 const plan=spendingCalendar(s,settings,'2026-11-09');
 assert.equal(plan.mode,'essential');assert.equal(plan.days.find(d=>d.phase==='today').essentialSpent,2);assert.equal(plan.days.find(d=>d.phase==='today').available,base.availableToday);
});

test('estimativa adiciona excluídos uma vez sem extrapolar a compra ou seu estorno',()=>{
 const s=bill([tx('2026-11-01',200,{category:'Alimentação'}),tx('2026-11-01',1000,{category:'Alimentação',excludeFromGoal:true}),tx('2026-11-02',-200,{title:'Estorno fictício',category:'Alimentação',excludeFromGoal:true}),tx('2026-11-01',500,{category:'Tecnologia',excludeFromGoal:true})],{asOf:'2026-11-02',reserved:50});
 const estimate=estimateSpending(s,'2026-11-02');
 assert.equal(estimate.actual,1500);assert.equal(estimate.goalActual,200);assert.equal(estimate.excludedTotal,1300);assert.equal(estimate.goalProjected,1050);assert.equal(estimate.projected,2350);
 const food=estimate.rows.find(r=>r.category==='Alimentação'),tech=estimate.rows.find(r=>r.category==='Tecnologia');
 assert.deepEqual(food,{category:'Alimentação',actual:1000,daily:100,projected:1800,goalActual:200,goalProjected:1000,excludedTotal:800});
 assert.deepEqual(tech,{category:'Tecnologia',actual:500,daily:0,projected:500,goalActual:0,goalProjected:0,excludedTotal:500});
 const month={...newMonth('2026-11'),salary:5000},actualBudget=monthlySummary(month,[s]),projectedBudget=monthlySummary(month,[s],new Map([[s.id,estimate.projected]]));
 assert.equal(actualBudget.cards,1500);assert.equal(actualBudget.balance,3500);assert.equal(projectedBudget.cards,2350);assert.equal(projectedBudget.balance,2650);
 const withoutExcluded={...s,transactions:s.transactions.filter(t=>t.excludeFromGoal!==true)},baseEstimate=estimateSpending(withoutExcluded,'2026-11-02');
 assert.equal(actualBudget.balance,monthlySummary(month,[withoutExcluded]).balance-1300);
 assert.equal(projectedBudget.balance,monthlySummary(month,[withoutExcluded],new Map([[s.id,baseEstimate.projected]])).balance-1300);
});

test('dia apenas fora da meta continua recebido, com valor separado e limite integral',()=>{
 const s=bill([tx('2026-11-03',500,{excludeFromGoal:true})],{source:'Pluggy'}),plan=spendingCalendar(s,settings,'2026-11-03'),day=plan.days.find(d=>d.phase==='today');
 assert.equal(day.spent,0);assert.equal(day.excludedSpent,500);assert.equal(day.actualSpent,500);assert.equal(day.transactionCount,1);assert.equal(day.recordStatus,'received');assert.equal(day.available,125);assert.equal(plan.latestTransactionDate,'2026-11-03');assert.equal(plan.total,0);assert.equal(plan.actualTotal,500);assert.equal(plan.mode,'target');assert.equal(plan.finalAtPlan,1000);
 const estimate=estimateSpending(s,'2026-11-03');assert.equal(estimate.goalProjected,0);assert.equal(estimate.projected,500);
});

test('fechamento mantém fora da meta no histórico sem contaminar comparação de ritmo',()=>{
 const previous=bill([tx('2026-10-01',310),tx('2026-10-01',3100,{excludeFromGoal:true})],{id:'prior',start:'2026-10-01',closing:'2026-10-31',asOf:'2026-10-31'}),current=bill([tx('2026-11-01',60)],{asOf:'2026-11-03'});
 const history=historyData([previous,current],'2026-11-03');assert.equal(history.length,1);assert.equal(history[0].total,3410);assert.equal(history[0].goalTotal,310);assert.equal(history[0].rate,10);
 assert.ok(insights(current,[previous,current],settings,'2026-11-03').some(t=>t.title==='Ritmo 100% maior'));
 const estimate=estimateSpending(previous,'2026-11-03');assert.equal(estimate.actual,3410);assert.equal(estimate.projected,3410);assert.equal(estimate.goalActual,310);assert.equal(estimate.goalProjected,310);assert.equal(estimate.excludedTotal,3100);
});

test('CSV opcional e reimportação preservam marcar e desmarcar sem mudar identidade',async()=>{
 const text='date,title,amount,excludeFromGoal\n2026-11-01,Compra fictícia,10,true\n2026-11-01,Compra fictícia,10,false\n2026-11-02,Outra compra fictícia,20,';
 const rows=parseCSV(text);assert.equal(rows[0].excludeFromGoal,true);assert.equal(rows[1].excludeFromGoal,false);assert.equal(Object.hasOwn(rows[2],'excludeFromGoal'),false);
 const incoming=parseCSV('date,title,amount\n2026-11-01,Compra fictícia,10\n2026-11-01,Compra fictícia,10\n2026-11-02,Outra compra fictícia,20');
 const preserved=preserveEdits(incoming,rows);assert.deepEqual(preserved,rows);assert.equal(await fingerprint(rows),await fingerprint(incoming));
 const unchecked=preserveEdits(rows,[{...rows[0],excludeFromGoal:false},rows[1],rows[2]]);assert.equal(unchecked[0].excludeFromGoal,false);assert.equal(goalNet(unchecked),40);assert.equal(excludedNet(unchecked),0);
 for(const value of ['yes','1','null'])assert.throws(()=>parseCSV('date,title,amount,excludeFromGoal\n2026-11-01,Compra fictícia,10,'+value),/fora da meta/);
});

test('estorno marcado fora da meta não libera saldo da meta, e centavos continuam conservados',()=>{
 const s=bill([tx('2026-11-01',10.01),tx('2026-11-01',-1.01,{title:'Estorno fictício',excludeFromGoal:true})],{goal:100.01,reserved:.03}),estimate=estimateSpending(s,'2026-11-03'),plan=spendingCalendar(s,settings,'2026-11-03');
 assert.equal(estimate.actual,9);assert.equal(estimate.goalActual,10.01);assert.equal(estimate.excludedTotal,-1.01);assert.equal(plan.remaining,89.97);assert.equal(plan.finalAtPlan,100.01);
 assert.equal(Math.round(estimate.projected*100),Math.round(estimate.goalProjected*100)+Math.round(estimate.excludedTotal*100));
 assert.equal(plan.days.filter(d=>d.available!==null).reduce((sum,d)=>sum+Math.round(d.available*100),0),8997);
});
