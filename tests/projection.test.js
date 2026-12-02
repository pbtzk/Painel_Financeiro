import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimateSpending} from '../web/projection.js';
const transaction=(amount,category='Alimentação',extra={})=>({date:'2026-11-01',title:'Loja',amount,category,essential:false,...extra});
const statement=(transactions,extra={})=>({id:'projection',card:'Nubank',name:'Fatura',source:'fatura.csv',start:'2026-11-01',closing:'2026-11-30',asOf:'2026-11-01',confirmed:true,archived:false,goal:8000,reserved:0,transactions,...extra});

test('estimativa por categoria no primeiro dia usa o ciclo completo e sinaliza poucos dados',()=>{
 const estimate=estimateSpending(statement([transaction(100),transaction(50,'Mercado')]),'2026-11-01');
 assert.equal(estimate.elapsedDays,1);assert.equal(estimate.remainingDays,29);assert.equal(estimate.lowConfidence,true);
 assert.deepEqual(estimate.rows,[{category:'Alimentação',actual:100,daily:100,projected:3000,goalActual:100,goalProjected:3000,excludedTotal:0},{category:'Mercado',actual:50,daily:50,projected:1500,goalActual:50,goalProjected:1500,excludedTotal:0}]);
 assert.equal(estimate.actual,150);assert.equal(estimate.projected,4500);
});
test('segundo dia usa a média observada de dois dias',()=>{
 const estimate=estimateSpending(statement([transaction(200)],{asOf:'2026-11-02'}),'2026-11-02');
 assert.equal(estimate.elapsedDays,2);assert.equal(estimate.remainingDays,28);assert.equal(estimate.rows[0].daily,100);assert.equal(estimate.projected,3000);
});
test('CSV desatualizado não parece ter ritmo menor apenas por ter sido aberto depois',()=>{
 const bill=statement([transaction(200)],{asOf:'2026-11-02'});
 const original=estimateSpending(bill,'2026-11-02'),later=estimateSpending(bill,'2026-11-10');
 assert.equal(later.elapsedDays,2);assert.equal(later.projected,original.projected);assert.equal(later.projected,3000);assert.equal(later.stale,true);
});
test('estornos reduzem sua categoria e pagamentos anteriores não contam como gastos',()=>{
 const estimate=estimateSpending(statement([transaction(100),transaction(-20),transaction(-20,'Tecnologia',{title:'Crédito digital'}),transaction(-5000,'Outros',{title:'Pagamento recebido'})],{asOf:'2026-11-02',reserved:10}),'2026-11-02');
 assert.equal(estimate.actual,60);assert.equal(estimate.projected,1190);assert.equal(estimate.reserved,10);
 assert.equal(estimate.rows.find(row=>row.category==='Alimentação').projected,1200);assert.equal(estimate.rows.find(row=>row.category==='Tecnologia').projected,-20);
 assert.equal(estimate.rows.some(row=>row.category==='Outros'),false);
});
test('todos os lançamentos do CSV entram mesmo fora do período de referência',()=>{
 const estimate=estimateSpending(statement([transaction(100,'Alimentação',{date:'2026-10-31'}),transaction(50,'Mercado',{date:'2026-12-01'})],{asOf:'2026-11-02'}),'2026-11-02');
 assert.equal(estimate.actual,150);assert.equal(estimate.rows.length,2);assert.equal(estimate.projected,2250);
});
test('fatura fechada mantém os valores reais sem extrapolação ou previsão adicional',()=>{
 const estimate=estimateSpending(statement([transaction(123.45)],{asOf:'2026-12-03',reserved:100}),'2026-12-05');
 assert.equal(estimate.state,'closed');assert.equal(estimate.elapsedDays,30);assert.equal(estimate.remainingDays,0);assert.equal(estimate.projected,123.45);assert.equal(estimate.reserved,0);assert.equal(estimate.lowConfidence,false);
});
test('datas não confirmadas e ciclo futuro não produzem projeção',()=>{
 assert.equal(estimateSpending(statement([transaction(100)],{confirmed:false,closing:null}),'2026-11-01'),null);
 assert.equal(estimateSpending(statement([transaction(100)]),'2026-10-31'),null);
});
test('horizonte de observação nunca ultrapassa hoje e nunca divide por zero',()=>{
 const capped=estimateSpending(statement([transaction(100)],{asOf:'2026-11-20'}),'2026-11-10');
 assert.equal(capped.asOf,'2026-11-10');assert.equal(capped.elapsedDays,10);assert.equal(capped.projected,300);
 const beforeStart=estimateSpending(statement([transaction(100)],{asOf:'2026-10-31'}),'2026-11-01');
 assert.equal(beforeStart.elapsedDays,1);assert.equal(beforeStart.projected,3000);
});
test('arredondamento em centavos mantém o total igual à soma das categorias e previstos',()=>{
 const estimate=estimateSpending(statement([transaction(.01),transaction(.02,'Mercado')],{asOf:'2026-11-03',reserved:.03}),'2026-11-03');
 assert.equal(estimate.rows[0].projected,.2);assert.equal(estimate.rows[1].projected,.1);assert.equal(estimate.projected,.33);
 const sum=estimate.rows.reduce((value,row)=>value+Math.round(row.projected*100),0)+Math.round(estimate.reserved*100);assert.equal(Math.round(estimate.projected*100),sum);
});
