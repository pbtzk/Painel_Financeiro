import {test} from 'node:test';
import assert from 'node:assert/strict';
import {currentInvoiceChoices,invoiceReferenceMonth} from '../web/invoice-selection.js';

const today='2026-11-20';
const invoice=(id,extra={})=>({id,card:'Nubank',source:'Pluggy',start:'2026-11-01',closing:'2026-11-30',asOf:today,confirmed:true,archived:false,updatedAt:'2026-11-20T12:00:00Z',transactions:[{date:'2026-11-13',title:'Compra',amount:100,category:'Mercado',essential:true}],pluggy:{accountId:'account-1',dueDate:'2026-11-30'},...extra});
const bankMonth=(id,accountId,month,extra={})=>invoice(id,{start:month+'-01',closing:month+'-28',asOf:month+'-20',pluggy:{accountId,dueDate:month+'-28'},...extra});
function freeze(value){if(value&&typeof value==='object'){Object.freeze(value);for(const child of Object.values(value))freeze(child)}return value}

test('34 faturas históricas e futuras oferecem somente quatro cartões do mês escolhido',()=>{
 const current=[invoice('current-1'),invoice('current-2',{card:'Mercado Pago',confirmed:false,closing:null,pluggy:{accountId:'account-2',forecastMonth:'2026-11'}}),bankMonth('current-3','account-3','2026-11',{card:'Itaú',closing:'2026-11-05',asOf:'2026-11-05',pluggy:{accountId:'account-3',dueDate:'2026-11-12'}}),invoice('current-4',{card:'Itaú adicional',pluggy:{accountId:'account-4',dueDate:'2026-11-30'}})];
 const past=Array.from({length:26},(_,index)=>bankMonth('past-'+index,'account-'+(index%4+1),'2026-'+String(index%10+1).padStart(2,'0')));
 const future=Array.from({length:4},(_,index)=>bankMonth('future-'+index,'account-'+(index+1),'2026-12'));
 const source=freeze([...past,...future,...current]),before=JSON.stringify(source),choices=currentInvoiceChoices(source,'2026-11',today);
 assert.equal(source.length,34);assert.equal(choices.length,4);assert.deepEqual(new Set(choices.map(s=>s.id)),new Set(current.map(s=>s.id)));assert.equal(new Set(choices.map(s=>s.pluggy.accountId)).size,4);assert.equal(JSON.stringify(source),before);assert.ok(choices.every(s=>source.includes(s)));
});
test('preferência elegível vence; preferir fatura de outro mês não ignora o mês selecionado',()=>{
 const open=invoice('open'),closed=bankMonth('closed','account-1','2026-11',{closing:'2026-11-05',asOf:'2026-11-05'}),future=bankMonth('future','account-1','2026-12');
 assert.equal(currentInvoiceChoices([closed,open,future],'2026-11',today,'closed')[0].id,'closed');
 assert.equal(currentInvoiceChoices([closed,open,future],'2026-11',today,'future')[0].id,'open');
 assert.equal(currentInvoiceChoices([closed,open,future],'2026-12',today,'future')[0].id,'future');
});
test('fatura aberta confirmada tem prioridade sobre previsão e fatura fechada do mesmo cartão',()=>{
 const closed=invoice('closed',{closing:'2026-11-05',asOf:'2026-11-05'}),forecast=invoice('forecast',{confirmed:false,closing:null,pluggy:{accountId:'account-1',forecastMonth:'2026-11'}}),open=invoice('open');
 assert.equal(currentInvoiceChoices([forecast,closed,open],'2026-11',today)[0].id,'open');
 assert.equal(currentInvoiceChoices([closed,forecast],'2026-11',today)[0].id,'forecast');
});
test('desempates usam fechamento, snapshot e atualização sem alterar a ordem da fonte',()=>{
 const olderClose=invoice('older-close',{closing:'2026-11-25'}),olderSnapshot=invoice('older-snapshot',{asOf:'2026-11-18'}),olderEdit=invoice('older-edit',{updatedAt:'2026-11-20T11:00:00Z'}),latest=invoice('latest');const source=[olderClose,olderSnapshot,olderEdit,latest];
 assert.equal(currentInvoiceChoices(source,'2026-11',today)[0].id,'latest');assert.deepEqual(source.map(s=>s.id),['older-close','older-snapshot','older-edit','latest']);
});
test('mês histórico selecionado exibe uma fatura por cartão daquele mês',()=>{
 const history=[bankMonth('oct-older','account-1','2026-10',{asOf:'2026-10-10'}),bankMonth('oct-current','account-1','2026-10'),invoice('nov-current')];
 assert.equal(currentInvoiceChoices(history,'2026-10',today)[0].id,'oct-current');assert.equal(currentInvoiceChoices(history,'2026-10',today,'oct-older')[0].id,'oct-older');
});
test('CSV sem período confirmado continua acessível e agrupa nomes normalizados do cartão',()=>{
 const first=invoice('csv-old',{source:'arquivo.csv',pluggy:undefined,confirmed:false,closing:null,card:'  Cartão   Itaú ',asOf:'2026-11-10'}),next=invoice('csv-new',{source:'novo.csv',pluggy:undefined,confirmed:false,closing:null,card:'cartao itau',asOf:today});
 const choices=currentInvoiceChoices([first,next],'2026-11',today);assert.equal(choices.length,1);assert.equal(choices[0].id,'csv-new');assert.equal(currentInvoiceChoices([first,next],'2026-11',today,'csv-old')[0].id,'csv-old');
});
test('banco sem mês conhecido não se passa por CSV legado; contas distintas mantêm nomes iguais',()=>{
 const unknown=invoice('unknown-bank',{confirmed:false,closing:null,pluggy:{accountId:'unknown'}}),missingMetadata=invoice('missing',{confirmed:false,closing:null,pluggy:undefined,source:'Pluggy'}),one=invoice('one'),two=invoice('two',{pluggy:{accountId:'account-2',dueDate:'2026-11-30'}});
 assert.deepEqual(currentInvoiceChoices([unknown,missingMetadata,one,two],'2026-11',today).map(s=>s.id),['one','two']);
});
test('arquivadas só entram quando são a preferência explícita e a opção foi habilitada',()=>{
 const active=invoice('active'),chosen=invoice('chosen-archive',{archived:true}),other=invoice('other-archive',{archived:true,pluggy:{accountId:'account-2',dueDate:'2026-11-30'}});
 assert.deepEqual(currentInvoiceChoices([chosen,other,active],'2026-11',today,'chosen-archive').map(s=>s.id),['active']);
 assert.deepEqual(currentInvoiceChoices([chosen,other,active],'2026-11',today,'chosen-archive',{includeArchived:true}).map(s=>s.id),['chosen-archive']);
 assert.deepEqual(currentInvoiceChoices([chosen,other],'2026-11',today,null,{includeArchived:true}),[]);
 assert.deepEqual(currentInvoiceChoices([chosen,other],'2026-12',today,'chosen-archive',{includeArchived:true}),[]);
});
test('mês inválido ou fonte ausente não inventa uma seleção',()=>{assert.deepEqual(currentInvoiceChoices([],null,today),[]);assert.deepEqual(currentInvoiceChoices(null,'2026-11',today),[]);assert.deepEqual(currentInvoiceChoices([invoice('one')],'2026-13',today),[])});

test('corte 14 mantém o mês até o fechamento e avança no dia 15, inclusive na virada do ano',()=>{
 assert.equal(invoiceReferenceMonth('2026-12-01'),'2026-12');
 assert.equal(invoiceReferenceMonth('2026-12-14'),'2026-12');
 assert.equal(invoiceReferenceMonth('2026-12-15'),'2027-01');
 assert.equal(invoiceReferenceMonth('2026-12-31'),'2027-01');
 assert.equal(invoiceReferenceMonth('2027-01-14'),'2027-01');
 assert.equal(invoiceReferenceMonth('2027-01-15'),'2027-02');
 assert.equal(invoiceReferenceMonth('2028-02-29'),'2028-03');
 assert.equal(invoiceReferenceMonth('2026-06-20',20),'2026-06');
 assert.equal(invoiceReferenceMonth('2026-06-21',20),'2026-07');
 for(const [day,cutoff] of [['2026-02-30',14],['invalid',14],['2026-12-14',0],['2026-12-14',32],['2026-12-14',14.5]])assert.equal(invoiceReferenceMonth(day,cutoff),null);
});
