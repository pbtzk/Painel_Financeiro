import {test} from 'node:test';
import assert from 'node:assert/strict';
import {categoryBreakdown,budgetVisual} from '../web/visuals.js';

const transaction=(amount,category='Mercado',title='Compra')=>({date:'2026-11-13',title,amount,category,essential:false});
const approx=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);

test('gráfico de categorias conta despesas e juros, separa estornos e exclui pagamentos',()=>{
 const rows=[transaction(200,'Mercado'),transaction(100,'Alimentação'),transaction(20,'Contas e serviços','IOF'),transaction(-10,'Mercado','Estorno'),transaction(-500,'Outros','Pagamento recebido'),transaction(0,'Saúde')];
 const before=JSON.stringify(rows),result=categoryBreakdown(rows);
 assert.equal(result.total,320);assert.equal(result.credits,10);assert.deepEqual(result.rows.map(row=>[row.category,row.amount]),[['Mercado',200],['Alimentação',100],['Contas e serviços',20]]);
 approx(result.rows.reduce((sum,row)=>sum+row.share,0),100);assert.equal(result.rows[0].share,62.5);assert.ok(result.rows.every(row=>/^#[a-f0-9]{6}$/i.test(row.color)));assert.equal(JSON.stringify(rows),before);
});
test('categorias vazias ou compostas só de créditos não inventam despesas',()=>{
 assert.deepEqual(categoryBreakdown([]),{total:0,credits:0,rows:[]});
 assert.deepEqual(categoryBreakdown([transaction(-5,'Mercado','Estorno')]),{total:0,credits:5,rows:[]});
});
test('despesas com categoria desconhecida aparecem em Outros sem perder o valor',()=>{
 const result=categoryBreakdown([transaction(.1,'Sem categoria'),transaction(.2,'Sem categoria')]);assert.equal(result.total,.3);assert.equal(result.rows[0].category,'Outros');assert.equal(result.rows[0].amount,.3);assert.equal(result.rows[0].share,100);
});
test('fluxo mensal mostra despesas e saldo disponível sem modificar o resumo financeiro',()=>{
 const source=Object.freeze({salary:10000,extras:1000,cards:6000,balance:3000});const result=budgetVisual(source);
 assert.equal(result.tone,'positive');assert.equal(result.label,'Saldo disponível');assert.equal(result.commitment,70);assert.equal(result.availableKnown,true);assert.deepEqual(result.segments,[{key:'extras',value:1000,width:10},{key:'cards',value:6000,width:60},{key:'balance',value:3000,width:30}]);
 assert.deepEqual(source,{salary:10000,extras:1000,cards:6000,balance:3000});
});
test('salário desconhecido mantém saldo desconhecido e desenha somente as despesas conhecidas',()=>{
 const result=budgetVisual({salary:null,extras:100,cards:300,balance:null});assert.equal(result.tone,'neutral');assert.equal(result.label,'Salário não informado');assert.equal(result.commitment,null);assert.equal(result.availableKnown,false);assert.deepEqual(result.segments,[{key:'extras',value:100,width:25},{key:'cards',value:300,width:75}]);
});
test('salário zero não produz infinito e déficit continua numericamente representado nas despesas',()=>{
 const result=budgetVisual({salary:0,extras:100,cards:300,balance:-400});assert.equal(result.tone,'negative');assert.equal(result.label,'Déficit previsto');assert.equal(result.commitment,null);assert.equal(result.availableKnown,true);assert.equal(result.segments.some(segment=>segment.key==='balance'),false);approx(result.segments.reduce((sum,segment)=>sum+segment.width,0),100);
});
test('orçamento no limite usa aviso; todas as larguras continuam finitas quando tudo é zero',()=>{
 const zero=budgetVisual({salary:0,extras:0,cards:0,balance:0});assert.equal(zero.tone,'warning');assert.equal(zero.label,'Orçamento no limite');assert.equal(zero.commitment,null);assert.ok(zero.segments.every(segment=>segment.width===0&&Number.isFinite(segment.width)));
 const unknown=budgetVisual({salary:null,extras:0,cards:0,balance:null});assert.equal(unknown.availableKnown,false);assert.ok(unknown.segments.every(segment=>segment.width===0));
});
test('déficit normaliza a composição das despesas e mostra comprometimento acima de 100%',()=>{
 const result=budgetVisual({salary:1000,extras:500,cards:1000,balance:-500});assert.equal(result.commitment,150);assert.equal(result.tone,'negative');assert.equal(result.segments.some(segment=>segment.value<0),false);approx(result.segments.reduce((sum,segment)=>sum+segment.width,0),100);approx(result.segments[0].width,100/3);
});
test('créditos líquidos não são desenhados como gastos positivos',()=>{
 const result=budgetVisual({salary:1000,extras:100,cards:-200,balance:1100});assert.deepEqual(result.segments,[]);assert.equal(result.tone,'positive');assert.ok(result.label.includes('créditos'));assert.equal(result.commitment,-10);
 const deficit=budgetVisual({salary:100,extras:500,cards:-100,balance:-300});assert.deepEqual(deficit.segments,[]);assert.equal(deficit.tone,'negative');assert.ok(deficit.label.startsWith('Déficit previsto'));
});
