import {test} from 'node:test';import assert from 'node:assert/strict';import {parseCSV,totals,fingerprint,preserveEdits,transactionKey} from '../web/finance.js';
test('CSV sintético mantém pagamento separado e trata estorno com espaço',()=>{const rows=parseCSV('date,title,amount\n2025-04-01,Mercado Exemplo,120.50\n2025-04-02,Restaurante Exemplo,39.50\n2025-04-03,Estorno exemplo,- 10.25\n2025-04-04,Pagamento recebido,-500');assert.equal(rows.length,4);assert.deepEqual(totals(rows),{expenses:160,credits:10.25,payments:500,count:2})});
test('interpreta aspas, vírgula decimal, BOM, ponto de milhar e CRLF',()=>{const rows=parseCSV('\uFEFFdate,title,amount\r\n2026-11-13,"Loja, Centro","1.234,56"\r\n2026-11-10,IOF,"- 7,25"');assert.equal(rows[0].title,'Loja, Centro');assert.equal(rows[0].amount,1234.56);assert.equal(rows[1].amount,-7.25)});
test('rejeita CSV errado sem substituir dados',()=>{assert.throws(()=>parseCSV('a,b\n1,2'));assert.throws(()=>parseCSV('date,title,amount\n2026-11-13,Loja,abc'));assert.throws(()=>parseCSV('date,title,amount\n2026-11-13,"Loja,4'))});

test('importação mantém cada data do CSV sem usar a data do snapshot',()=>{
 const rows=parseCSV('date,title,amount\n2026-11-14,Mercado Exemplo,12.5\n2026-11-15,Restaurante Exemplo,45');
 assert.deepEqual(rows.map(t=>t.date),['2026-11-14','2026-11-15']);
 assert.ok(rows.every(t=>!Object.hasOwn(t,'csvDate')));
});

test('CSV com correção conserva a data original e o marcador de retorno à data original',()=>{
 const rows=parseCSV('date,title,amount,csvDate\n2026-11-14,Mercado Exemplo,12.5,2026-11-15\n2026-11-15,Restaurante Exemplo,45,2026-11-15\n2026-11-16,Outra loja,5,');
 assert.equal(rows[0].date,'2026-11-14');assert.equal(rows[0].csvDate,'2026-11-15');
 assert.equal(rows[1].date,'2026-11-15');assert.equal(rows[1].csvDate,'2026-11-15');
 assert.ok(!Object.hasOwn(rows[2],'csvDate'));
 for(const csvDate of ['2026-02-30','15/11/2026','null'])assert.throws(()=>parseCSV('date,title,amount,csvDate\n2026-11-14,Mercado Exemplo,12.5,'+csvDate));
});

test('reimportação preserva data corrigida, categoria e essencial sem alterar a identidade do CSV',async()=>{
 const incoming=parseCSV('date,title,amount\n2026-11-15,Mercado Exemplo,12.5\n2026-11-15,Restaurante Exemplo,45');
 const corrected=incoming.map(t=>({...t,date:'2026-11-14',csvDate:t.date,category:'Outros',essential:false}));
 assert.equal(await fingerprint(incoming),await fingerprint(corrected));
 assert.equal(transactionKey(incoming[0]),transactionKey(corrected[0]));
 const result=preserveEdits(incoming,corrected);
 assert.deepEqual(result,corrected);
 assert.deepEqual(incoming.map(t=>t.date),['2026-11-15','2026-11-15']);
 const restored={...corrected[0],date:corrected[0].csvDate};
 assert.deepEqual(preserveEdits([incoming[0]],[restored]),[restored]);
});

test('reimportação não mistura compras iguais de dias diferentes nem perde duplicatas',()=>{
 const incoming=parseCSV('date,title,amount\n2026-11-15,Mercado,10\n2026-11-15,Mercado,10\n2026-11-15,Mercado,10\n2026-11-16,Mercado,10\n2026-11-17,Mercado,10');
 const old=[
  {...incoming[0],date:'2026-11-14',csvDate:'2026-11-15',category:'Outros',essential:false},
  {...incoming[1],date:'2026-11-13',csvDate:'2026-11-15',category:'Compras',essential:false},
  {...incoming[3],date:'2026-11-12',csvDate:'2026-11-16'}
 ];
 const result=preserveEdits(incoming,old);
 assert.equal(result.length,5);
 assert.deepEqual(result.slice(0,2),old.slice(0,2));
 assert.deepEqual(result[2],incoming[2]);
 assert.deepEqual(result[3],old[2]);
 assert.deepEqual(result[4],incoming[4]);
 assert.notEqual(transactionKey(incoming[0]),transactionKey(incoming[3]));
});

test('CSV importa descrição opcional com aspas, quebra de linha e limpeza explícita',()=>{
 const plain=parseCSV('date,title,amount\n2026-11-15,Mercado,10')[0];
 assert.ok(!Object.hasOwn(plain,'description'));
 const rows=parseCSV('date,title,amount,description\n2026-11-15,Mercado,10,"  Compras, almoço\npara casa  "\n2026-11-16,Mercado,20,');
 assert.equal(rows[0].title,'Mercado');
 assert.equal(rows[0].description,'Compras, almoço\npara casa');
 assert.equal(rows[1].description,'');
 const csv=description=>'date,title,amount,description\n2026-11-15,Mercado,10,'+description;
 assert.equal(parseCSV(csv('a'.repeat(1000)))[0].description.length,1000);
 assert.throws(()=>parseCSV(csv('a'.repeat(1001))));
});

test('reimportação conserva descrições e limpeza por compra sem alterar identidade ou datas corrigidas',async()=>{
 const incoming=parseCSV('date,title,amount,description\n2026-11-15,Mercado,10,Texto do CSV\n2026-11-15,Mercado,10,Texto do CSV\n2026-11-15,Mercado,10,Nota importada\n2026-11-16,Mercado,10,Outro dia');
 const old=[
  {...incoming[0],date:'2026-11-14',csvDate:'2026-11-15',description:'Compras da semana',category:'Outros',essential:false},
  {...incoming[1],description:''},
  {...incoming[2]},
  {...incoming[3],description:'Medicamento'}
 ];
 delete old[2].description;
 const result=preserveEdits(incoming,old);
 assert.equal(result.length,4);
 assert.deepEqual(result.slice(0,2),old.slice(0,2));
 assert.deepEqual(result[2],incoming[2]);
 assert.deepEqual(result[3],old[3]);
 assert.equal(transactionKey(incoming[0]),transactionKey({...incoming[0],description:'Outro texto'}));
 assert.equal(await fingerprint(incoming),await fingerprint(old));
 assert.equal(incoming[0].description,'Texto do CSV');
});

test('categoriza estabelecimentos fictícios e separa mercado de compras online',()=>{const rows=parseCSV('date,title,amount\n2025-04-01,Mercado Exemplo,20\n2025-04-02,Restaurante Exemplo,30\n2025-04-03,Loja Exemplo,40\n2025-04-04,MercadoLivre,50');assert.deepEqual(rows.map(row=>row.category),['Mercado','Alimentação','Compras','Compras']);assert.deepEqual(rows.map(row=>row.essential),[true,false,false,false])});
