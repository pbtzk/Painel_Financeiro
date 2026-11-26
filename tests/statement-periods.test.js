import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyze,historyData,insights,net,totals} from '../web/finance.js';
import {validateStatement} from '../web/model.js';
import {monthlySummary,newMonth} from '../web/monthly.js';

const settings={goal:1000,essentialDaily:50};
const tx=(date,amount,extra={})=>({date,title:'Loja',amount,category:'Compras',essential:false,...extra});
const statement=(transactions,extra={})=>({id:'current',name:'Fatura',source:'fatura.csv',card:'Nubank',start:'2026-10-14',closing:'2026-11-13',asOf:'2026-11-10',confirmed:true,archived:false,goal:1000,reserved:0,transactions,...extra});

test('datas de referência e snapshot não excluem lançamentos pertencentes ao CSV',()=>{
 const rows=[tx('2026-10-13',100),tx('2026-11-14',200),tx('2026-11-15',-20,{title:'Estorno'}),tx('2026-11-16',-500,{title:'Pagamento recebido'})];
 const s=statement(rows,{asOf:'2026-10-12'});
 assert.equal(validateStatement(s),true);
 assert.equal(validateStatement({...s,asOf:'2026-11-20'}),true);
 assert.deepEqual(totals(s.transactions),{expenses:300,credits:20,payments:500,count:2});
 const a=analyze({...s,asOf:'2026-11-20'},settings,'2026-11-21');
 assert.equal(a.total,280);
 assert.equal(a.rate,280/31);
 assert.equal(s.transactions.length,4);
});

test('atingir meta em lançamento anterior ao período ainda reduz o teto essencial',()=>{
 const s=statement([tx('2026-10-13',1000),tx('2026-11-10',5,{category:'Mercado',essential:true})]);
 const a=analyze(s,settings,'2026-11-10');
 assert.equal(a.total,1005);
 assert.equal(a.hitDate,'2026-10-13');
 assert.equal(a.spentToday,5);
 assert.equal(a.essentialCap,12.43);
 assert.equal(a.availableToday,7.43);
});

test('faturas adjacentes compartilham dia 13 sem misturar totais, créditos ou médias',()=>{
 const repeated=tx('2026-11-13',25,{title:'Compra no dia 13'});
 const previous=statement([tx('2026-11-13',100),repeated,tx('2026-11-13',-10,{title:'Estorno anterior'}),tx('2026-11-13',-500,{title:'Pagamento recebido'})],{id:'previous',asOf:'2026-11-14'});
 const current=statement([tx('2026-11-13',200),{...repeated},tx('2026-11-14',-20,{title:'Estorno atual'}),tx('2026-11-14',-800,{title:'Pagamento recebido'})],{id:'next',start:'2026-11-13',closing:'2026-12-13',asOf:'2026-11-14'});
 assert.equal(validateStatement(previous),true);assert.equal(validateStatement(current),true);
 assert.equal(net(previous.transactions),115);assert.equal(net(current.transactions),205);
 const history=historyData([previous,current],'2026-12-14');
 assert.equal(history.find(s=>s.id==='previous').rate,115/31);
 assert.equal(history.find(s=>s.id==='next').rate,205/31);
 const november=monthlySummary({...newMonth('2026-11'),salary:1000},[previous,current]);
 const december=monthlySummary({...newMonth('2026-12'),salary:1000},[previous,current]);
 assert.deepEqual(november.selectedIds,['previous']);assert.equal(november.cards,115);assert.equal(november.balance,885);
 assert.deepEqual(december.selectedIds,['next']);assert.equal(december.cards,205);assert.equal(december.balance,795);
 assert.equal(previous.transactions.length,4);assert.equal(current.transactions.length,4);
});

test('histórico usa o fechamento anterior mesmo quando o início atual compartilha essa data',()=>{
 const previous=statement([tx('2026-11-13',310)],{id:'previous',asOf:'2026-11-14'});
 const current=statement([tx('2026-11-13',20)],{id:'next',start:'2026-11-13',closing:'2026-12-13',asOf:'2026-11-14'});
 const tips=insights(current,[previous,current],settings,'2026-11-14');
 assert.ok(tips.some(t=>t.body.includes('Comparação por dia com 1 fatura(s)')));
});
