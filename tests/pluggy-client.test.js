import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getPluggySnapshot,PluggyAPIError} from '../worker/pluggy-client.js';

const pluggyTestID=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const pluggyTestItemID=pluggyTestID(1),pluggyTestAccountID=pluggyTestID(2);
const pluggyTestConfig={clientId:'test-client',clientSecret:'secret-must-not-appear',itemIds:[pluggyTestItemID]};
const pluggyTestItem={id:pluggyTestItemID,status:'UPDATED',executionStatus:'SUCCESS',lastUpdatedAt:'2026-11-18T14:30:00.000Z',consentExpiresAt:null};
const pluggyTestAccount={id:pluggyTestAccountID,itemId:pluggyTestItemID,type:'CREDIT',subtype:'CREDIT_CARD',currencyCode:'BRL'};
const pluggyTestPage=(results,page=1,totalPages=1,total=results.length)=>({results,page,totalPages,total});
function pluggyTestMock(overrides={}){
 const calls=[];
 const defaults={
  '/auth':()=>({apiKey:'api-key-must-not-appear'}),
  ['/items/'+pluggyTestItemID]:()=>pluggyTestItem,
  '/accounts':()=>pluggyTestPage([pluggyTestAccount]),
  '/bills':()=>pluggyTestPage([]),
  '/v2/transactions':()=>({results:[],next:null})
 };
 return {calls,fetcher:async(url,options)=>{
  calls.push({url,options});const parsed=new URL(url);
  assert.equal(parsed.origin,'https://api.pluggy.ai');assert.equal(options.redirect,'manual');
  assert.ok(options.signal instanceof AbortSignal);
  assert.ok(!['/items','/v2/items'].includes(parsed.pathname));
  const handler=overrides[parsed.pathname]??defaults[parsed.pathname];assert.ok(handler,'unexpected path '+parsed.pathname);
  const result=await handler(parsed,options,calls);
  return result instanceof Response?result:Response.json(result);
 }};
}
const pluggyTestReject=async(promise,code)=>assert.rejects(promise,error=>{
 assert.ok(error instanceof PluggyAPIError);if(code)assert.equal(error.code,code);
 for(const secret of ['secret-must-not-appear','api-key-must-not-appear','upstream-sensitive'])assert.ok(!String(error.stack).includes(secret));
 return true;
});

test('Pluggy: transporte funciona em Workers que exigem receiver global e não implementam Request.cache',async()=>{
 const original=globalThis.fetch,mock=pluggyTestMock();
 globalThis.fetch=function(url,options){assert.equal(this,globalThis);assert.equal(Object.hasOwn(options,'cache'),false);assert.equal(options.headers['Cache-Control'],'no-store');return mock.fetcher(url,options)};
 try{const result=await getPluggySnapshot(pluggyTestConfig);assert.equal(result.items[0].accounts.length,1)}finally{globalThis.fetch=original}
});
test('Pluggy: redirecionamento manual é recusado sem reenviar credenciais para outro destino',async()=>{
 const mock=pluggyTestMock({'/auth':()=>new Response('',{status:302,headers:{Location:'https://outside.invalid/auth'}})});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher),'RESPONSE_INVALID');assert.equal(mock.calls.length,1);assert.equal(new URL(mock.calls[0].url).origin,'https://api.pluggy.ai');
});

test('Pluggy: lê apenas cartões, pagina contas/faturas/cursor e conserva PENDING e data do provedor',async()=>{
 const bank={...pluggyTestAccount,id:pluggyTestID(3),type:'BANK',subtype:'CHECKING_ACCOUNT'};
 const loan={...pluggyTestAccount,id:pluggyTestID(4),subtype:'LOAN'};
 const bills=[{id:pluggyTestID(10)},{id:pluggyTestID(11),accountId:pluggyTestAccountID}];
 const transactions=[{id:pluggyTestID(20),accountId:pluggyTestAccountID,status:'PENDING',date:'2026-11-17'},{id:pluggyTestID(21),accountId:pluggyTestAccountID,status:'POSTED'}];
 const mock=pluggyTestMock({
  '/accounts':url=>url.searchParams.get('page')==='1'?pluggyTestPage([bank,loan],1,2,3):pluggyTestPage([pluggyTestAccount],2,2,3),
  '/bills':url=>{assert.equal(url.searchParams.get('accountId'),pluggyTestAccountID);return url.searchParams.get('page')==='1'?pluggyTestPage([bills[0]],1,2,2):pluggyTestPage([bills[1]],2,2,2)},
  '/v2/transactions':url=>url.searchParams.has('after')?{results:[transactions[1]],next:null}:{results:[transactions[0]],next:'?accountId='+pluggyTestAccountID+'&after=Y3Vyc29yLzE%3D'}
 });
 const snapshot=await getPluggySnapshot(pluggyTestConfig,mock.fetcher);
 assert.deepEqual(snapshot,{items:[{item:pluggyTestItem,accounts:[{account:pluggyTestAccount,bills,transactions}]}]});
 assert.equal(snapshot.items[0].item.lastUpdatedAt,'2026-11-18T14:30:00.000Z');
 assert.equal(mock.calls.length,8);
 assert.deepEqual(JSON.parse(mock.calls[0].options.body),{clientId:pluggyTestConfig.clientId,clientSecret:pluggyTestConfig.clientSecret});
 assert.equal(mock.calls[0].options.method,'POST');
 assert.ok(!mock.calls[0].options.headers['X-API-KEY']);
 assert.ok(mock.calls.slice(1).every(call=>call.options.method==='GET'&&call.options.headers['X-API-KEY']==='api-key-must-not-appear'));
 assert.equal(new URL(mock.calls.at(-1).url).searchParams.get('after'),'Y3Vyc29yLzE=');
 assert.ok(!JSON.stringify(snapshot).includes('api-key-must-not-appear'));
});

test('Pluggy: UUIDs e quantidade de itens são validados antes de autenticar',async()=>{
 for(const itemIds of [[],[pluggyTestItemID,pluggyTestItemID],['../items'],[pluggyTestItemID+'%2f..'],Array.from({length:6},(_,i)=>pluggyTestID(i+1))]){
  const mock=pluggyTestMock();await pluggyTestReject(getPluggySnapshot({...pluggyTestConfig,itemIds},mock.fetcher),'CONFIG_INVALID');assert.equal(mock.calls.length,0);
 }
});

test('Pluggy: não segue next externo, path, parâmetros extras ou troca de conta',async()=>{
 for(const next of ['https://evil.example/steal','//evil.example/steal','/v2/transactions?accountId='+pluggyTestAccountID,'?accountId='+pluggyTestID(99)+'&after=eA==','?accountId='+pluggyTestAccountID+'&accountId='+pluggyTestAccountID+'&after=eA==','?accountId='+pluggyTestAccountID+'&after=eA==&itemId='+pluggyTestItemID,'?accountId='+pluggyTestAccountID+'&after=..%2f..','?accountId='+pluggyTestAccountID+'&after=eA==#secret']){
  const mock=pluggyTestMock({'/v2/transactions':()=>({results:[],next})});
  await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher),'PAGINATION_INVALID');
  assert.equal(mock.calls.filter(call=>new URL(call.url).pathname==='/v2/transactions').length,1);
 }
});

test('Pluggy: cursor repetido e páginas truncadas ou repetidas recusam snapshot parcial',async()=>{
 const repeat=pluggyTestMock({'/v2/transactions':()=>({results:[],next:'?accountId='+pluggyTestAccountID+'&after=eA%3D%3D'})});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,repeat.fetcher),'PAGINATION_INVALID');
 assert.equal(repeat.calls.length,6);
 for(const result of [pluggyTestPage([],1,1,2),pluggyTestPage([],1,101,0),pluggyTestPage([],2,2,0),{results:[],page:1,totalPages:'1',total:0}]){
  const mock=pluggyTestMock({'/bills':()=>result});await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher),'PAGINATION_INVALID');
 }
 const repeated=pluggyTestMock({'/accounts':url=>pluggyTestPage([pluggyTestAccount],Number(url.searchParams.get('page')),2,2)});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,repeated.fetcher),'PAGINATION_INVALID');
});

test('Pluggy: erros HTTP e falhas de rede não revelam conteúdo upstream nem tentam reautenticar',async()=>{
 for(const status of [401,403,404,429,500,503]){
  const mock=pluggyTestMock({'/bills':()=>new Response('upstream-sensitive secret-must-not-appear api-key-must-not-appear',{status})});
  await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher));
  assert.equal(mock.calls.filter(call=>new URL(call.url).pathname==='/auth').length,1);
  assert.equal(mock.calls.length,4);
 }
 const network=pluggyTestMock({'/auth':()=>{throw Error('upstream-sensitive secret-must-not-appear')}});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,network.fetcher),'PROVIDER_UNAVAILABLE');
 const malformed=pluggyTestMock({'/auth':()=>new Response('upstream-sensitive',{headers:{'Content-Type':'application/json'}})});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,malformed.fetcher));
});

test('Pluggy: consentimento expirado, LOGIN_ERROR e estados incompletos não substituem dados',async()=>{
 for(const patch of [{consentExpiresAt:'2020-01-01T00:00:00Z'},{status:'LOGIN_ERROR',error:{message:'upstream-sensitive'}},{status:'UPDATING'},{status:'PENDING'},{executionStatus:'PARTIAL_SUCCESS'},{hasResourcesPendingAuthorization:true},{lastUpdatedAt:null}]){
  const mock=pluggyTestMock({['/items/'+pluggyTestItemID]:()=>({...pluggyTestItem,...patch})});
  await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher));assert.equal(mock.calls.length,2);
 }
});

test('Pluggy: IDs de item, conta e transação devem pertencer à conexão solicitada',async()=>{
 for(const overrides of [
  {['/items/'+pluggyTestItemID]:()=>({...pluggyTestItem,id:pluggyTestID(9)})},
  {'/accounts':()=>pluggyTestPage([{...pluggyTestAccount,itemId:pluggyTestID(9)}])},
  {'/accounts':()=>pluggyTestPage([{...pluggyTestAccount,id:'../other'}])},
  {'/bills':()=>pluggyTestPage([{id:pluggyTestID(10),accountId:pluggyTestID(9)}])},
  {'/v2/transactions':()=>({results:[{id:pluggyTestID(20),accountId:pluggyTestID(9)}],next:null})}
 ]){const mock=pluggyTestMock(overrides);await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher))}
});

test('Pluggy: limita a 20 cartões e 10 mil transações por cartão',async()=>{
 const cards=pluggyTestMock({'/accounts':()=>pluggyTestPage(Array.from({length:21},(_,i)=>({...pluggyTestAccount,id:pluggyTestID(100+i)})))});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,cards.fetcher),'LIMIT_EXCEEDED');
 let pages=0;
 const transactions=pluggyTestMock({'/v2/transactions':()=>{
  const page=pages++;return {results:Array.from({length:500},(_,i)=>({id:pluggyTestID(1000+page*500+i),accountId:pluggyTestAccountID})),next:'?accountId='+pluggyTestAccountID+'&after=page'+pages};
 }});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,transactions.fetcher),'LIMIT_EXCEEDED');
 assert.equal(pages,21);
});

test('Pluggy: orçamento máximo de 100 requisições inclui autenticação e paginação',async()=>{
 let page=0;
 const mock=pluggyTestMock({'/v2/transactions':()=>({results:[],next:'?accountId='+pluggyTestAccountID+'&after=cursor'+(++page)})});
 await pluggyTestReject(getPluggySnapshot(pluggyTestConfig,mock.fetcher),'LIMIT_EXCEEDED');
 assert.equal(mock.calls.length,100);
});

test('Pluggy: aborta a requisição após 15 segundos e não retorna snapshot parcial',async context=>{
 context.mock.timers.enable({apis:['setTimeout']});
 let signal;
 const pending=getPluggySnapshot(pluggyTestConfig,async(_url,options)=>{signal=options.signal;return new Promise(()=>{})});
 const rejection=pluggyTestReject(pending,'TIMEOUT');
 context.mock.timers.tick(15000);
 await rejection;assert.equal(signal.aborted,true);
});
