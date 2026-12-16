import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCSV,suggest,essentialSuggestion} from '../web/finance.js';
import {pluggyImportMatchRows,pluggyImportEditedFields,reconcilePluggyRows} from '../worker/pluggy-import.js';

// Synthetic purchase descriptions and identities only.
const row=(extra={})=>({date:'2026-12-01',title:'Loja exemplo',amount:120,category:suggest('Loja exemplo'),essential:essentialSuggestion('Loja exemplo',suggest('Loja exemplo')),...extra});

test('ordinary empty CSV descriptions do not block an otherwise unedited missing purchase',()=>{
 const rows=parseCSV('date,title,amount,description\n2026-12-01,Loja exemplo,120,\n2026-12-02,Outra loja,80,"  "');
 assert.deepEqual(rows.map(transaction=>transaction.description),['','']);
 for(const transaction of rows)assert.deepEqual(pluggyImportEditedFields(transaction),[]);
 assert.equal(reconcilePluggyRows([],rows).unmatchedEditedCount,0);
 assert.equal(reconcilePluggyRows([],[row({description:' \t\n '})]).unmatchedEditedCount,0);
 assert.equal(reconcilePluggyRows([],[row({description:'   ',excludeFromGoal:true})]).unmatchedEditedCount,1);
 assert.deepEqual(pluggyImportEditedFields(row({description:'  Compra especial  '})),['description']);
});

test('matched explicit description clearing remains cleared',()=>{
 const result=reconcilePluggyRows([row({importId:'provider:one'})],[row({description:''})]);
 assert.equal(result.transactions[0].description,'');
 assert.equal(result.unmatchedEditedCount,0);
});

test('unique cosmetic title differences preserve edits and use the incoming stable identity and value',()=>{
 const previous=[row({title:'Café - Exemplo',description:'Observação fictícia',category:'Alimentação',essential:true,excludeFromGoal:true})];
 const incoming=[row({title:'CAFE.EXEMPLO',importId:'provider:one'})];
 const before=JSON.stringify({previous,incoming}),matched=pluggyImportMatchRows(incoming,previous);
 assert.deepEqual(matched,{matches:[0],unmatchedOldIndices:[],matchedById:0,matchedExact:0,matchedNormalized:1});
 const result=reconcilePluggyRows(incoming,previous),saved=result.transactions[0];
 assert.equal(saved.importId,'provider:one');assert.equal(saved.title,'CAFE.EXEMPLO');assert.equal(saved.amount,120);
 assert.equal(saved.description,'Observação fictícia');assert.equal(saved.category,'Alimentação');assert.equal(saved.essential,true);assert.equal(saved.excludeFromGoal,true);
 assert.equal(result.unmatchedEditedCount,0);assert.equal(JSON.stringify({previous,incoming}),before);
});

test('cosmetic matching uses only the exact original or corrected day and exact signed cents',()=>{
 const old=row({title:'Café Exemplo',date:'2026-12-03',csvDate:'2026-12-01',description:'Data corrigida'});
 const source= row({title:'Cafe.Exemplo',date:'2026-12-01',importId:'provider:one'});
 const result=reconcilePluggyRows([source],[old]);assert.equal(result.transactions[0].date,'2026-12-03');assert.equal(result.transactions[0].csvDate,'2026-12-01');assert.equal(result.unmatchedEditedCount,0);
 for(const changes of [{date:'2026-12-02'},{amount:120.01},{amount:-120},{title:'Cafe.Exemplo filial'}]){
  const unmatched=reconcilePluggyRows([{...source,...changes}],[old]);
  assert.equal(unmatched.transactions[0].description,undefined);assert.equal(unmatched.unmatchedEditedCount,1);
 }
});

test('normalized pairs must be unique in both directions and never consume ambiguous duplicates',()=>{
 const old=[row({title:'Café-Exemplo',description:'Primeira'}),row({title:'Café.Exemplo',description:'Segunda'})];
 const incoming=[row({title:'CAFE EXEMPLO',importId:'provider:one'})];
 assert.deepEqual(pluggyImportMatchRows(incoming,old).matches,[null]);
 assert.equal(reconcilePluggyRows(incoming,old).unmatchedEditedCount,2);
 const singleOld=[row({title:'Café-Exemplo',excludeFromGoal:true})],twoIncoming=[row({title:'CAFE EXEMPLO',importId:'provider:one'}),row({title:'Cafe.Exemplo',importId:'provider:two'})];
 assert.deepEqual(pluggyImportMatchRows(twoIncoming,singleOld).matches,[null,null]);
 assert.equal(reconcilePluggyRows(twoIncoming,singleOld).unmatchedEditedCount,1);
});

test('stable IDs and exact matches remain reserved before cosmetic matches',()=>{
 const old=[row({title:'Café-Exemplo',importId:'provider:fixed',description:'Por identidade'}),row({title:'CAFE EXEMPLO',description:'Por igualdade'}),row({title:'Loja-Alternativa',excludeFromGoal:true})];
 const incoming=[row({title:'CAFE EXEMPLO',importId:'provider:new'}),row({title:'Nome atualizado',amount:130,importId:'provider:fixed'}),row({title:'LOJA.ALTERNATIVA',importId:'provider:other'})];
 const matched=pluggyImportMatchRows(incoming,old);assert.deepEqual(matched.matches,[1,0,2]);assert.equal(matched.matchedById,1);assert.equal(matched.matchedExact,1);assert.equal(matched.matchedNormalized,1);
 const saved=reconcilePluggyRows(incoming,old).transactions;assert.equal(saved[0].description,'Por igualdade');assert.equal(saved[1].description,'Por identidade');assert.equal(saved[1].amount,130);assert.equal(saved[2].excludeFromGoal,true);
});

test('cosmetic fallback refuses conflicting stable IDs, punctuation-only names and changed numeric boundaries',()=>{
 const blockedPairs=[
  [row({title:'Cafe.Exemplo',importId:'provider:new'}),row({title:'Café-Exemplo',importId:'provider:old',excludeFromGoal:true})],
  [row({title:'-.-',importId:'provider:new'}),row({title:'...',excludeFromGoal:true})],
  [row({title:'Compra Parcela 12',importId:'provider:new'}),row({title:'Compra Parcela 1/2',excludeFromGoal:true})],
 ];
 for(const [incoming,old] of blockedPairs){assert.equal(pluggyImportMatchRows([incoming],[old]).matchedNormalized,0);assert.equal(reconcilePluggyRows([incoming],[old]).unmatchedEditedCount,1)}
});

test('a large ambiguous cosmetic multiset remains unmatched without assigning any notes',()=>{
 const count=2000,previous=Array.from({length:count},(_,index)=>row({title:'Café-Exemplo',description:'Nota fictícia '+index})),incoming=Array.from({length:count},(_,index)=>row({title:'CAFE.EXEMPLO',importId:'provider:'+index}));
 const matched=pluggyImportMatchRows(incoming,previous);assert.equal(matched.matchedNormalized,0);assert.equal(matched.unmatchedOldIndices.length,count);assert.ok(matched.matches.every(index=>index===null));
 const result=reconcilePluggyRows(incoming,previous);assert.equal(result.unmatchedEditedCount,count);assert.ok(result.transactions.every(transaction=>transaction.description===undefined));
});
