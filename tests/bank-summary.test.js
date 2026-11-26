import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectedCardSummaries} from '../web/bank-summary.js';

const today='2026-11-20';
const purchase=(amount,title='Mercado')=>({date:today,title,amount,category:'Mercado',essential:true});
const invoice=(id,extra={})=>({id,card:'Nubank',source:'Pluggy',start:'2026-11-14',closing:'2026-12-13',asOf:today,confirmed:true,archived:false,transactions:[purchase(100)],pluggy:{accountId:'account-1',dueDate:'2026-12-20'},...extra});
const forecast=(id,month,extra={})=>invoice(id,{confirmed:false,closing:null,pluggy:{accountId:'account-1',forecastMonth:month},...extra});

test('resumo bancário separa contas e ignora CSV e cópias arquivadas',()=>{
 const statements=[invoice('one'),invoice('two',{card:'Itaú',pluggy:{accountId:'account-2'}}),invoice('three',{card:'Mercado Pago',pluggy:{accountId:'account-3'}}),invoice('four',{pluggy:{accountId:'account-4'}}),invoice('csv',{pluggy:undefined}),invoice('archive',{archived:true,asOf:'2026-11-21'})];
 const result=connectedCardSummaries(statements,today);
 assert.equal(result.length,4);assert.equal(new Set(result.map(card=>card.accountId)).size,4);
 assert.deepEqual(new Set(result.map(card=>card.statementId)),new Set(['one','two','three','four']));
});
test('fatura aberta tem prioridade e mantém valor líquido integral sem juntar períodos',()=>{
 const open=invoice('open',{transactions:[purchase(100),purchase(-10,'Estorno'),purchase(-90,'Pagamento recebido'),{...purchase(25),date:'2026-10-01'}]});
 const result=connectedCardSummaries([forecast('far','2027-04'),invoice('closed',{closing:'2026-11-13'}),open],today)[0];
 assert.equal(result.statementId,'open');assert.equal(result.total,115);assert.equal(result.state,'open');assert.equal(result.label,'Fatura aberta');
});
test('períodos abertos sobrepostos escolhem o fechamento mais próximo, inclusive hoje',()=>{
 const result=connectedCardSummaries([invoice('later'),invoice('closing-today',{closing:today}),invoice('same-day-old',{closing:today,asOf:'2026-11-19'})],today)[0];
 assert.equal(result.statementId,'closing-today');
});
test('previsão atual ou do próximo mês aparece antes do histórico e das parcelas distantes',()=>{
 const closed=invoice('closed',{start:'2026-10-14',closing:'2026-11-13'}),next=forecast('next','2026-12'),current=forecast('current','2026-11');
 let result=connectedCardSummaries([closed,forecast('far','2027-03'),next,current],today)[0];
 assert.equal(result.statementId,'current');assert.equal(result.confirmed,false);assert.equal(result.label,'Parcial · confirmar datas');
 result=connectedCardSummaries([closed,forecast('far','2027-03'),next],today)[0];assert.equal(result.statementId,'next');
});
test('previsão distante não esconde a última fatura fechada recebida',()=>{
 const result=connectedCardSummaries([forecast('far','2027-02'),invoice('old',{start:'2026-09-14',closing:'2026-10-13'}),invoice('latest',{start:'2026-10-14',closing:'2026-11-13'})],today)[0];
 assert.equal(result.statementId,'latest');assert.equal(result.label,'Última fatura recebida');assert.equal(result.state,'closed');
});
test('sem fatura atual ou histórico, escolhe a previsão futura mais próxima sem estimar valor',()=>{
 const result=connectedCardSummaries([forecast('later','2027-05'),forecast('first','2027-02',{transactions:[purchase(42)]})],today)[0];
 assert.equal(result.statementId,'first');assert.equal(result.referenceMonth,'2027-02');assert.equal(result.state,'future');assert.equal(result.label,'Previsão futura');assert.equal(result.total,42);
});
test('mês de referência usa vencimento, depois previsão e depois fechamento confirmado',()=>{
 const due=forecast('due','2026-11',{pluggy:{accountId:'due',dueDate:'2026-12-20',forecastMonth:'2026-11'}}),predicted=forecast('predicted','2026-11',{pluggy:{accountId:'predicted',forecastMonth:'2026-11'}}),closed=invoice('closed',{closing:'2026-11-13',pluggy:{accountId:'closed'}});
 const result=connectedCardSummaries([due,predicted,closed],today);
 assert.equal(result.find(card=>card.statementId==='due').referenceMonth,'2026-12');assert.equal(result.find(card=>card.statementId==='predicted').referenceMonth,'2026-11');assert.equal(result.find(card=>card.statementId==='closed').referenceMonth,'2026-11');
});
test('resumo não altera registros, não exige período para mostrar valor e lida com virada do ano',()=>{
 const rows=[forecast('unknown',null,{pluggy:{accountId:'unknown'}}),forecast('january','2027-01')],before=JSON.stringify(rows);
 const result=connectedCardSummaries(rows,'2026-12-20');assert.equal(result.find(card=>card.statementId==='january').label,'Parcial · confirmar datas');assert.equal(result.find(card=>card.statementId==='unknown').referenceMonth,null);assert.equal(JSON.stringify(rows),before);
 assert.deepEqual(connectedCardSummaries([],today),[]);assert.throws(()=>connectedCardSummaries(rows,'2026-02-30'),/Data de referência/);
});
