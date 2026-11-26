import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildPluggyGroups,reconcilePluggyRows} from '../worker/pluggy-import.js';
import {kind,net,fingerprint,suggest,essentialSuggestion} from '../web/finance.js';

const pluggyTestAccount={id:'account-1',type:'CREDIT',subtype:'CREDIT_CARD',name:'Nubank',number:'********1234',currencyCode:'BRL'};
const pluggyTestBill=(id='nov',extra={})=>({id,dueDate:'2026-11-20T00:00:00.000Z',billClosingDate:'2026-11-13T00:00:00.000Z',totalAmountCurrencyCode:'BRL',...extra});
const pluggyTestTx=(id='tx-1',extra={})=>({id,providerId:'provider-'+id,date:'2026-11-13T15:00:00.000Z',description:'Mercado Exemplo',amount:100,currencyCode:'BRL',type:'DEBIT',status:'POSTED',creditCardMetadata:{billId:'nov'},...extra});
const pluggyTestSnapshot=(transactions,bills=[pluggyTestBill()],extra={})=>({items:[{item:{id:'item-1',lastUpdatedAt:'2026-11-20T15:00:00.000Z',...extra.item},accounts:[{account:{...pluggyTestAccount,...extra.account},bills,transactions}]}]});
const pluggyTestGroups=snapshot=>buildPluggyGroups(snapshot,{today:'2026-11-20',goal:8000});
const pluggyTestRow=(extra={})=>({date:'2026-11-13',title:'Mercado Exemplo',amount:100,category:'Mercado',essential:true,...extra});

test('normaliza reais, descrições e IDs sem transformar o nome do estabelecimento em anotação',()=>{
 const snapshot=pluggyTestSnapshot([pluggyTestTx()],[pluggyTestBill('prev',{dueDate:'2026-10-20',billClosingDate:'2026-10-13'}),pluggyTestBill()]);const before=JSON.stringify(snapshot);
 const [group]=pluggyTestGroups(snapshot);
 assert.equal(group.accountId,'account-1');assert.equal(group.itemId,'item-1');assert.equal(group.start,'2026-10-14');assert.equal(group.closing,'2026-11-13');assert.equal(group.dueDate,'2026-11-20');assert.equal(group.asOf,'2026-11-20');assert.equal(group.card,'Nubank · 1234');assert.equal(group.needsReview,false);assert.equal(group.rejected,false);
 assert.deepEqual(group.transactions,[pluggyTestRow({importId:'pluggy:account-1:provider-tx-1'})]);assert.equal(group.transactions[0].description,undefined);assert.equal(JSON.stringify(snapshot),before);
});
test('pagamento de fatura é crédito excluído do gasto e PAGAMENTO genérico permanece despesa',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx(),pluggyTestTx('payment',{description:'PAGTO DA FATURA',amount:1000,type:'CREDIT',operationType:'PAGAMENTO_FATURA'}),pluggyTestTx('service',{description:'Condomínio',amount:500,operationType:'PAGAMENTO'})]));
 assert.equal(group.transactions.length,3);const payment=group.transactions.find(row=>row.importId.endsWith('provider-payment'));assert.equal(payment.title,'Pagamento recebido · PAGTO DA FATURA');assert.equal(payment.amount,-1000);assert.equal(kind(payment),'payment');assert.equal(net(group.transactions),600);
});
test('não adiciona pagamentos, encargos ou total agregado da fatura como transações duplicadas',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],[pluggyTestBill('nov',{totalAmount:100,payments:[{amount:100}],financeCharges:[{type:'IOF',amount:7}]})]));assert.equal(group.transactions.length,1);assert.equal(net(group.transactions),100);
});
test('compras no mesmo dia 13 ficam nas faturas indicadas pelo banco, sem filtro por intervalo',()=>{
 const bills=[pluggyTestBill(),pluggyTestBill('dec',{dueDate:'2026-12-20',billClosingDate:'2026-12-13'})];
 const groups=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('first',{amount:10}),pluggyTestTx('second',{amount:20,creditCardMetadata:{billId:'dec'}})],bills));
 assert.equal(groups.length,2);assert.equal(groups[0].transactions[0].date,'2026-11-13');assert.equal(groups[1].transactions[0].date,'2026-11-13');assert.equal(groups[1].start,'2026-11-14');assert.equal(net(groups[0].transactions),10);assert.equal(net(groups[1].transactions),20);
});
test('parcela futura usa só amount e previsão explícita do banco, nunca totalAmount da compra',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('future',{date:'2026-12-03T15:00:00Z',amount:100,status:'PENDING',creditCardMetadata:{billForecastDate:'2026-12',installmentNumber:2,totalInstallments:12,totalAmount:1200,purchaseDate:'2026-10-03T15:00:00Z'}})],[pluggyTestBill(),pluggyTestBill('dec',{dueDate:'2026-12-20',billClosingDate:'2026-12-13'})]));
 assert.equal(group.dueDate,'2026-12-20');assert.equal(group.transactions[0].date,'2026-12-03');assert.equal(group.transactions[0].amount,100);assert.equal(group.pendingCount,1);assert.equal(group.unassigned,false);
});
test('pendente sem billId ou previsão não é atribuída por data a uma fatura existente',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('pending',{date:'2026-12-01T15:00:00Z',status:'PENDING',creditCardMetadata:{}})]));
 assert.equal(group.unassigned,true);assert.equal(group.needsReview,true);assert.equal(group.rejected,false);assert.equal(group.dueDate,null);assert.equal(group.closing,null);assert.equal(group.transactions.length,1);
});
test('previsão mensal ambígua exige revisão e não escolhe arbitrariamente um vencimento',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('pending',{status:'PENDING',creditCardMetadata:{billForecastDate:'2026-11'}})],[pluggyTestBill(),pluggyTestBill('other',{dueDate:'2026-11-28',billClosingDate:'2026-11-21'})]));
 assert.equal(group.unassigned,true);assert.equal(group.needsReview,true);assert.equal(group.dueDate,null);assert.ok(group.warnings.some(text=>text.includes('mais de uma fatura')));
});
test('não inventa fechamento a partir do vencimento e permite revisão manual',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],[pluggyTestBill('nov',{billClosingDate:null})]));assert.equal(group.dueDate,'2026-11-20');assert.equal(group.closing,null);assert.equal(group.needsReview,true);assert.equal(group.rejected,false);
});
test('ID temporário de fatura que muda ao fechar mantém chave estável pelo vencimento',()=>{
 const first=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('same',{creditCardMetadata:{billId:'temporary'}})],[pluggyTestBill('temporary')]))[0];
 const second=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('same',{creditCardMetadata:{billId:'final'}})],[pluggyTestBill('final')]))[0];
 assert.equal(first.key,second.key);assert.equal(first.transactions[0].importId,second.transactions[0].importId);assert.notEqual(first.billId,second.billId);
});
test('billId antigo pode ser resolvido por previsão explícita quando há um único vencimento no mês',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('same',{creditCardMetadata:{billId:'old-temporary',billForecastDate:'2026-11'}})],[pluggyTestBill('final')]));assert.equal(group.billId,'final');assert.equal(group.dueDate,'2026-11-20');assert.equal(group.unassigned,false);
});
test('datas UTC de transações e atualização usam o fuso brasileiro; vencimento e fechamento continuam datas civis',()=>{
 const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('midnight',{date:'2026-11-14T00:30:00.000Z'})],[pluggyTestBill()],{item:{lastUpdatedAt:'2026-11-20T00:01:00.000Z'}}));assert.equal(group.transactions[0].date,'2026-11-13');assert.equal(group.asOf,'2026-11-19');assert.equal(group.dueDate,'2026-11-20');assert.equal(group.closing,'2026-11-13');
});
test('data de atualização ausente, inválida ou futura rejeita grupo sem usar hoje como substituto',()=>{
 for(const lastUpdatedAt of [null,'não é data','2026-02-30T15:00:00Z','2026-11-21T15:00:00Z']){const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],undefined,{item:{lastUpdatedAt}}));assert.equal(group.rejected,true);assert.equal(group.needsReview,true);if(lastUpdatedAt===null)assert.equal(group.asOf,null)}
});
test('compra estrangeira exige valor convertido em BRL e conta estrangeira é rejeitada',()=>{
 const [converted]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('foreign',{amount:10,currencyCode:'USD',amountInAccountCurrency:52.33})]));assert.equal(converted.transactions[0].amount,52.33);assert.equal(converted.rejected,false);
 const [missing]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('foreign',{amount:10,currencyCode:'USD'})]));assert.equal(missing.rejected,true);
 const [foreignAccount]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],undefined,{account:{currencyCode:'USD'}}));assert.equal(foreignAccount.rejected,true);
 const [foreignBill]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],[pluggyTestBill('nov',{totalAmountCurrencyCode:'USD'})]));assert.equal(foreignBill.rejected,true);
});
test('faturas vazias são ignoradas e transações sem dados financeiros válidos são rejeitadas',()=>{
 assert.deepEqual(pluggyTestGroups(pluggyTestSnapshot([])),[]);
 for(const extra of [{amount:NaN},{id:null,providerId:null},{date:'2026-02-30T15:00:00Z'},{description:''}]){const [group]=pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx('bad',extra)]));assert.equal(group.rejected,true)}
 assert.deepEqual(pluggyTestGroups(pluggyTestSnapshot([pluggyTestTx()],undefined,{account:{type:'BANK',subtype:'CHECKING_ACCOUNT'}})),[]);
});
test('transação repetida em páginas é consumida uma vez; colisão de ID com valores diferentes bloqueia importação',()=>{
 const raw=pluggyTestTx();const [same]=pluggyTestGroups(pluggyTestSnapshot([raw,{...raw}]));assert.equal(same.transactions.length,1);
 const [different]=pluggyTestGroups(pluggyTestSnapshot([raw,{...raw,amount:101}]));assert.equal(different.rejected,true);assert.ok(different.warnings.some(text=>text.includes('mesmo identificador')));
});
test('conciliação prioriza ID estável e preserva anotação, categoria, essencial e data corrigida',()=>{
 const old=pluggyTestRow({importId:'pluggy:account-1:p',date:'2026-11-15',csvDate:'2026-11-13',description:'Compra da semana',category:'Alimentação',essential:false});
 const incoming=pluggyTestRow({importId:'pluggy:account-1:p',amount:105,title:'Mercado atualizado'});const before=JSON.stringify([old,incoming]);
 const result=reconcilePluggyRows([incoming],[old]);assert.equal(result.transactions[0].amount,105);assert.equal(result.transactions[0].title,'Mercado atualizado');assert.equal(result.transactions[0].date,'2026-11-15');assert.equal(result.transactions[0].csvDate,'2026-11-13');assert.equal(result.transactions[0].description,'Compra da semana');assert.equal(result.transactions[0].category,'Alimentação');assert.equal(result.transactions[0].essential,false);assert.equal(result.unmatchedEditedCount,0);assert.equal(JSON.stringify([old,incoming]),before);
});
test('conciliação de CSV usa data de origem ou efetiva com valor e título exatos',()=>{
 const old=pluggyTestRow({date:'2026-11-15',csvDate:'2026-11-13',description:'Anotação'});
 const bySource=reconcilePluggyRows([pluggyTestRow({importId:'pluggy:a:new'})],[old]);assert.equal(bySource.transactions[0].description,'Anotação');assert.equal(bySource.transactions[0].date,'2026-11-15');
 const byEffective=reconcilePluggyRows([pluggyTestRow({date:'2026-11-15',importId:'pluggy:a:new'})],[old]);assert.equal(byEffective.transactions[0].description,'Anotação');
 const changedDay=reconcilePluggyRows([pluggyTestRow({date:'2026-11-14',importId:'pluggy:a:new'})],[old]);assert.equal(changedDay.transactions[0].description,undefined);assert.equal(changedDay.unmatchedEditedCount,1);
});
test('conciliação consome multiconjunto e reserva matches por ID antes do fallback',()=>{
 const first=pluggyTestRow({importId:'pluggy:a:first',description:'Primeira'}),second=pluggyTestRow({importId:'pluggy:a:second',description:'Segunda'});
 const result=reconcilePluggyRows([pluggyTestRow({importId:'pluggy:a:new'}),pluggyTestRow({importId:'pluggy:a:first'}),pluggyTestRow({importId:'pluggy:a:third'})],[first,second]);
 assert.equal(result.transactions.length,3);assert.equal(result.transactions[0].description,'Segunda');assert.equal(result.transactions[1].description,'Primeira');assert.equal(result.transactions[2].description,undefined);assert.equal(result.unmatchedEditedCount,0);
});
test('edições sem par são relatadas e importId não muda fingerprint do CSV',async()=>{
 const plain=pluggyTestRow(),edited=pluggyTestRow({date:'2026-11-12',category:'Outros',essential:false}),annotated=pluggyTestRow({date:'2026-11-11',description:''});
 const result=reconcilePluggyRows([],[plain,edited,annotated]);assert.equal(result.unmatchedEditedCount,2);
 assert.equal(await fingerprint([plain]),await fingerprint([{...plain,importId:'pluggy:account:provider'}]));assert.equal(plain.category,suggest(plain.title));assert.equal(plain.essential,essentialSuggestion(plain.title,plain.category));
});
