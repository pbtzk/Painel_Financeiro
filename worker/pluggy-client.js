const pluggyClientOrigin='https://api.pluggy.ai';
const pluggyClientUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pluggyClientLimits={items:5,cards:20,transactions:10000,requests:100,pageSize:500,timeout:15000};

export class PluggyAPIError extends Error{
 constructor(message,code='PROVIDER_UNAVAILABLE',status=502){super(message);this.name='PluggyAPIError';this.code=code;this.status=status}
}

function pluggyClientInvalidResponse(){return new PluggyAPIError('A Pluggy retornou dados inconsistentes. Os dados existentes foram mantidos.','RESPONSE_INVALID')}
function pluggyClientInvalidPage(){return new PluggyAPIError('Não foi possível obter todas as páginas da Pluggy. Os dados existentes foram mantidos.','PAGINATION_INVALID')}
function pluggyClientLimit(){return new PluggyAPIError('A conexão ultrapassou o limite de sincronização. Importe o CSV para manter o histórico completo.','LIMIT_EXCEEDED',422)}
function pluggyClientIsUUID(value){return typeof value==='string'&&pluggyClientUUID.test(value)}
function pluggyClientSameID(a,b){return pluggyClientIsUUID(a)&&pluggyClientIsUUID(b)&&a.toLowerCase()===b.toLowerCase()}

function pluggyClientHTTPError(status){
 if(status===401)return new PluggyAPIError('Não foi possível autenticar na Pluggy. Confira as credenciais da integração.','AUTH_FAILED');
 if(status===403)return new PluggyAPIError('A Pluggy não autorizou o acesso. Confira as permissões da conexão.','ACCESS_DENIED',403);
 if(status===404)return new PluggyAPIError('A conexão ou os dados não foram encontrados na Pluggy. Confira os IDs configurados.','NOT_FOUND',404);
 if(status===429)return new PluggyAPIError('Limite de consultas da Pluggy atingido. Tente novamente mais tarde.','RATE_LIMITED',429);
 return new PluggyAPIError('A Pluggy está indisponível. Tente novamente mais tarde; os dados existentes foram mantidos.','PROVIDER_UNAVAILABLE',503);
}

function pluggyClientCheckItem(item,itemId){
 if(!item||!pluggyClientSameID(item.id,itemId))throw pluggyClientInvalidResponse();
 if(item.consentExpiresAt!==undefined&&item.consentExpiresAt!==null){
  const expiry=typeof item.consentExpiresAt==='string'?Date.parse(item.consentExpiresAt):NaN;
  if(!Number.isFinite(expiry))throw pluggyClientInvalidResponse();
  if(expiry<=Date.now())throw new PluggyAPIError('O consentimento da conexão expirou. Renove a conexão no Meu Pluggy para sincronizar.','CONSENT_EXPIRED',409);
 }
 if(item.status==='LOGIN_ERROR'||['USER_AUTHORIZATION_EXPIRED','USER_AUTHORIZATION_REVOKED'].includes(item.error?.code))throw new PluggyAPIError('A conexão precisa ser renovada no Meu Pluggy antes de sincronizar.','CONSENT_EXPIRED',409);
 if(item.status!=='UPDATED'||item.executionStatus!=='SUCCESS'||item.error||item.hasResourcesPendingAuthorization===true)throw new PluggyAPIError('A conexão ainda não está pronta ou retornou dados parciais. Aguarde e tente novamente; se necessário, importe o CSV.','PROVIDER_UNREADY',409);
 // This is the provider snapshot date, not the time at which this request runs.
 if(typeof item.lastUpdatedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(item.lastUpdatedAt)||!Number.isFinite(Date.parse(item.lastUpdatedAt)))throw new PluggyAPIError('A Pluggy ainda não informou a data da última atualização. Aguarde ou importe o CSV.','PROVIDER_UNREADY',409);
}

async function pluggyClientReadPages(request,path,query){
 const collected=[],seen=new Set();let expectedPages=null,expectedTotal=null;
 for(let page=1;;page++){
  const data=await request(path,{...query,page:String(page),pageSize:String(pluggyClientLimits.pageSize)});
  if(!data||!Array.isArray(data.results)||data.results.length>pluggyClientLimits.pageSize||data.page!==page||!Number.isSafeInteger(data.totalPages)||data.totalPages<0||data.totalPages>pluggyClientLimits.requests||!Number.isSafeInteger(data.total)||data.total<0)throw pluggyClientInvalidPage();
  if(expectedPages!==null&&(data.totalPages!==expectedPages||data.total!==expectedTotal))throw pluggyClientInvalidPage();
  expectedPages=data.totalPages;expectedTotal=data.total;
  if((expectedPages===0&&(page!==1||expectedTotal!==0||data.results.length!==0))||(expectedPages>0&&page>expectedPages))throw pluggyClientInvalidPage();
  for(const row of data.results){
   if(!row||!pluggyClientIsUUID(row.id)||seen.has(row.id.toLowerCase()))throw pluggyClientInvalidPage();
   seen.add(row.id.toLowerCase());collected.push(row);
  }
  if(collected.length>expectedTotal)throw pluggyClientInvalidPage();
  if(expectedPages===0||page===expectedPages){if(collected.length!==expectedTotal)throw pluggyClientInvalidPage();return collected}
  if(!data.results.length)throw pluggyClientInvalidPage();
 }
}

function pluggyClientNextCursor(next,accountId,seen){
 if(typeof next!=='string'||next.length>8192||!next.startsWith('?')||next.includes('#')||next.includes('\\'))throw pluggyClientInvalidPage();
 const query=new URLSearchParams(next.slice(1));
 if([...query.keys()].some(key=>!['accountId','after'].includes(key))||query.getAll('accountId').length!==1||query.getAll('after').length!==1||!pluggyClientSameID(query.get('accountId'),accountId))throw pluggyClientInvalidPage();
 const cursor=query.get('after');
 if(!cursor||cursor.length>4096||!/^[A-Za-z0-9+/_=-]+$/.test(cursor)||seen.has(cursor))throw pluggyClientInvalidPage();
 seen.add(cursor);return cursor;
}

async function pluggyClientReadTransactions(request,accountId){
 const collected=[],seenIDs=new Set(),seenCursors=new Set();let cursor;
 for(;;){
  const data=await request('/v2/transactions',{accountId,...(cursor?{after:cursor}:{})});
  if(!data||!Array.isArray(data.results)||data.results.length>pluggyClientLimits.pageSize)throw pluggyClientInvalidPage();
  for(const transaction of data.results){
   if(!transaction||!pluggyClientIsUUID(transaction.id)||!pluggyClientSameID(transaction.accountId,accountId)||seenIDs.has(transaction.id.toLowerCase()))throw pluggyClientInvalidResponse();
   seenIDs.add(transaction.id.toLowerCase());collected.push(transaction);
   if(collected.length>pluggyClientLimits.transactions)throw pluggyClientLimit();
  }
  if(data.next===null)return collected;
  cursor=pluggyClientNextCursor(data.next,accountId,seenCursors);
 }
}

export async function getPluggySnapshot({clientId,clientSecret,itemIds}={},fetcher=globalThis.fetch.bind(globalThis)){
 if(typeof clientId!=='string'||!clientId.trim()||clientId.length>1000||typeof clientSecret!=='string'||!clientSecret.trim()||clientSecret.length>1000||!Array.isArray(itemIds)||!itemIds.length||itemIds.length>pluggyClientLimits.items||itemIds.some(id=>!pluggyClientIsUUID(id))||new Set(itemIds.map(id=>id.toLowerCase())).size!==itemIds.length||typeof fetcher!=='function')throw new PluggyAPIError('Confira as credenciais e informe de 1 a 5 IDs de conexão válidos da Pluggy.','CONFIG_INVALID',400);
 let apiKey,requests=0;
 async function pluggyClientRequest(path,query={},method='GET',body){
  if(++requests>pluggyClientLimits.requests)throw pluggyClientLimit();
  const url=new URL(pluggyClientOrigin+path);url.search=new URLSearchParams(query).toString();
  const controller=new AbortController();let timer;
  try{
   const operation=(async()=>{
    const response=await fetcher(url.href,{method,redirect:'manual',signal:controller.signal,headers:{Accept:'application/json','Cache-Control':'no-store',...(apiKey?{'X-API-KEY':apiKey}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    if(response.redirected||(response.status>=300&&response.status<400))throw pluggyClientInvalidResponse();
    if(!response.ok)throw pluggyClientHTTPError(response.status);
    const data=await response.json();
    if(!data||typeof data!=='object'||Array.isArray(data))throw pluggyClientInvalidResponse();
    return data;
   })();
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new PluggyAPIError('A consulta à Pluggy demorou demais. Tente novamente; os dados existentes foram mantidos.','TIMEOUT',504))},pluggyClientLimits.timeout)});
   return await Promise.race([operation,timeout]);
  }catch(error){
   if(error instanceof PluggyAPIError)throw error;
   const transportReason=/cache field|unsupported cache/i.test(String(error?.message))?'CACHE_UNSUPPORTED':/illegal invocation/i.test(String(error?.message))?'FETCH_RECEIVER':error?.name==='AbortError'?'ABORTED':'TRANSPORT_FAILED';
   console.error('Pluggy transport error:',transportReason);
   throw new PluggyAPIError('Não foi possível consultar a Pluggy. Tente novamente; os dados existentes foram mantidos.','PROVIDER_UNAVAILABLE',503);
  }finally{clearTimeout(timer)}
 }
 const authentication=await pluggyClientRequest('/auth',{},'POST',{clientId,clientSecret});
 if(typeof authentication.apiKey!=='string'||!authentication.apiKey||authentication.apiKey.length>4096)throw new PluggyAPIError('A Pluggy não retornou uma autenticação válida. Confira as credenciais.','AUTH_FAILED');
 apiKey=authentication.apiKey;
 const items=[],cardIDs=new Set();
 for(const itemId of itemIds){
  const item=await pluggyClientRequest('/items/'+itemId);pluggyClientCheckItem(item,itemId);
  const found=await pluggyClientReadPages(pluggyClientRequest,'/accounts',{itemId});
  const accounts=[];
  for(const account of found){
   if(!pluggyClientSameID(account.itemId,itemId))throw pluggyClientInvalidResponse();
   if(account.type!=='CREDIT'||account.subtype!=='CREDIT_CARD')continue;
   const accountId=account.id;
   if(cardIDs.has(accountId.toLowerCase()))throw pluggyClientInvalidResponse();
   cardIDs.add(accountId.toLowerCase());if(cardIDs.size>pluggyClientLimits.cards)throw pluggyClientLimit();
   const bills=await pluggyClientReadPages(pluggyClientRequest,'/bills',{accountId});
   if(bills.some(bill=>bill.accountId!==undefined&&!pluggyClientSameID(bill.accountId,accountId)))throw pluggyClientInvalidResponse();
   const transactions=await pluggyClientReadTransactions(pluggyClientRequest,accountId);
   accounts.push({account,bills,transactions});
  }
  items.push({item,accounts});
 }
 return {items};
}
