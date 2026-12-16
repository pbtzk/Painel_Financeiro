import {getPluggySnapshot,PluggyAPIError} from './pluggy-client.js';
import {buildPluggyGroups,reconcilePluggyRows,pluggyImportMatchRows,pluggyImportEditedFields} from './pluggy-import.js';
import {validateStatement,limits} from '../web/model.js';
import {defaultSettings,todayBR,validDate,net,cents} from '../web/finance.js';

const pluggyHandlerUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function pluggyHandlerError(message,status=400,code='REQUEST_INVALID'){const error=new Error(message);error.status=status;error.code=code;error.pluggyHandlerSafe=true;return error}
function pluggyHandlerJSON(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})}
function pluggyHandlerSerializeConfig(data){const {lastSyncReport,...rest}=data;return JSON.stringify(lastSyncReport?{lastSyncReport,...rest}:rest)}
function pluggyHandlerKeyReady(env){return typeof env.PLUGGY_ENCRYPTION_KEY==='string'&&/^[a-f0-9]{64}$/i.test(env.PLUGGY_ENCRYPTION_KEY)}
function pluggyHandlerItemIDs(value){return Array.isArray(value)&&value.length>=1&&value.length<=5&&value.every(id=>typeof id==='string'&&pluggyHandlerUUID.test(id))&&new Set(value.map(id=>id.toLowerCase())).size===value.length}
function pluggyHandlerOwner(user,env){return typeof env.PLUGGY_OWNER_USER_ID==='string'&&!!env.PLUGGY_OWNER_USER_ID&&user===env.PLUGGY_OWNER_USER_ID}
function pluggyHandlerEnvConfig(user,env){
 if(!pluggyHandlerOwner(user,env))return null;
 let itemIds;try{itemIds=JSON.parse(env.PLUGGY_ITEM_IDS||'[]')}catch{return null}
 if(typeof env.PLUGGY_CLIENT_ID!=='string'||!env.PLUGGY_CLIENT_ID.trim()||typeof env.PLUGGY_CLIENT_SECRET!=='string'||!env.PLUGGY_CLIENT_SECRET.trim()||!pluggyHandlerItemIDs(itemIds))return null;
 return {clientId:env.PLUGGY_CLIENT_ID,clientSecret:env.PLUGGY_CLIENT_SECRET,itemIds};
}
function pluggyHandlerBaseData(user,env){const config=pluggyHandlerEnvConfig(user,env);return {clientId:config?.clientId||'',itemIds:config?.itemIds||[],encrypted:null,useEnvironment:!!config,bindings:[],lastSyncAt:null,lastError:null,previewId:null,previewExpiresAt:null,disconnected:false}}
function pluggyHandlerDecode(row,user,env){if(!row)return {data:pluggyHandlerBaseData(user,env),version:0};let data;try{data=JSON.parse(row.data)}catch{throw pluggyHandlerError('A configuração da integração precisa ser revisada.',503,'CONFIG_INVALID')}return {data:{...pluggyHandlerBaseData(user,env),...data,bindings:Array.isArray(data.bindings)?data.bindings:[]},version:row.version}}
function pluggyHandlerEncode(bytes){let text='';for(const byte of bytes)text+=String.fromCharCode(byte);return btoa(text)}
function pluggyHandlerBytes(text){return Uint8Array.from(atob(text),char=>char.charCodeAt(0))}
async function pluggyHandlerCryptoKey(env){if(!pluggyHandlerKeyReady(env))throw pluggyHandlerError('O armazenamento seguro da integração não está disponível.',503,'ENCRYPTION_UNAVAILABLE');const bytes=Uint8Array.from(env.PLUGGY_ENCRYPTION_KEY.match(/../g),hex=>parseInt(hex,16));return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}
export async function pluggyHandlerEncrypt(secret,user,env){const iv=crypto.getRandomValues(new Uint8Array(12)),key=await pluggyHandlerCryptoKey(env),additionalData=new TextEncoder().encode('nosso-cofre-pluggy:'+user);const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,new TextEncoder().encode(secret));return {v:1,iv:pluggyHandlerEncode(iv),ciphertext:pluggyHandlerEncode(new Uint8Array(encrypted))}}
export async function pluggyHandlerDecrypt(encrypted,user,env){try{if(!encrypted||encrypted.v!==1||typeof encrypted.iv!=='string'||typeof encrypted.ciphertext!=='string')throw Error();const key=await pluggyHandlerCryptoKey(env),iv=pluggyHandlerBytes(encrypted.iv);if(iv.length!==12)throw Error();const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode('nosso-cofre-pluggy:'+user)},key,pluggyHandlerBytes(encrypted.ciphertext));return new TextDecoder().decode(clear)}catch{throw pluggyHandlerError('Não foi possível abrir a configuração segura. Salve as credenciais novamente.',503,'ENCRYPTION_INVALID')}}
async function pluggyHandlerCredentials(data,user,env){if(data.disconnected)throw pluggyHandlerError('Configure a conexão antes de sincronizar.',409,'NOT_CONFIGURED');let secret;if(data.encrypted)secret=await pluggyHandlerDecrypt(data.encrypted,user,env);else if(data.useEnvironment)secret=pluggyHandlerEnvConfig(user,env)?.clientSecret;if(!secret||!data.clientId||!pluggyHandlerItemIDs(data.itemIds))throw pluggyHandlerError('Configure as credenciais e os IDs de conexão antes de sincronizar.',409,'NOT_CONFIGURED');return {clientId:data.clientId,clientSecret:secret,itemIds:data.itemIds}}
function pluggyHandlerStatus(record,user,env){const data=record.data,envConfig=data.useEnvironment&&!data.disconnected?pluggyHandlerEnvConfig(user,env):null,hasSecret=!data.disconnected&&!!(data.encrypted||envConfig?.clientSecret);return {configured:hasSecret&&!!data.clientId&&pluggyHandlerItemIDs(data.itemIds),hasSecret,keyReady:pluggyHandlerKeyReady(env),clientId:data.clientId||'',itemIds:data.itemIds||[],version:record.version,lastSyncAt:data.lastSyncAt||null,lastError:data.lastError||null,lastSyncReport:data.lastSyncReport||null,bindingsCount:data.bindings.length,autoCount:data.bindings.filter(binding=>binding.auto).length,environment:!!envConfig}}
async function pluggyHandlerRead(db,user,env){return pluggyHandlerDecode(await db.prepare('SELECT data, version FROM cofre_pluggy WHERE user_id = ?').bind(user).first(),user,env)}
async function pluggyHandlerBody(request){let text;try{text=await request.text();if(new TextEncoder().encode(text).length>256000)throw Error();const body=text?JSON.parse(text):{};if(!body||typeof body!=='object'||Array.isArray(body))throw Error();return body}catch{throw pluggyHandlerError('Envie dados válidos para a integração.')}}
async function pluggyHandlerStatements(db,user){const result=await db.prepare('SELECT id, data, version, updated_at FROM cofre_statements WHERE user_id = ?').bind(user).all();return result.results.map(row=>({...JSON.parse(row.data),version:row.version,updatedAt:row.updated_at}))}
async function pluggyHandlerGoal(db,user){const row=await db.prepare('SELECT data FROM cofre_settings WHERE user_id = ?').bind(user).first();try{const goal=row?JSON.parse(row.data).goal:defaultSettings.goal;return Number.isFinite(goal)&&goal>0?goal:defaultSettings.goal}catch{return defaultSettings.goal}}
function pluggyHandlerPreviewKey(user,id){return 'pluggy-previews/'+encodeURIComponent(user)+'/'+id+'.json'}
async function pluggyHandlerDeletePreview(env,user,id){if(id&&env.BUCKET?.delete)await env.BUCKET.delete(pluggyHandlerPreviewKey(user,id))}
async function pluggyHandlerAcquire(db,user,env){
 const now=new Date().toISOString(),token=crypto.randomUUID(),until=new Date(Date.now()+600000).toISOString();
 await db.prepare('INSERT OR IGNORE INTO cofre_pluggy (user_id, data, version, updated_at) VALUES (?, ?, 1, ?)').bind(user,JSON.stringify(pluggyHandlerBaseData(user,env)),now).run();
 const row=await db.prepare('UPDATE cofre_pluggy SET lock_token = ?, lock_until = ? WHERE user_id = ? AND (lock_token IS NULL OR lock_until IS NULL OR lock_until <= ?) RETURNING data, version').bind(token,until,user,now).first();
 if(!row)throw pluggyHandlerError('Já existe uma sincronização em andamento. Aguarde e tente novamente.',409,'SYNC_LOCKED');
 return {db,user,env,token,...pluggyHandlerDecode(row,user,env)};
}
async function pluggyHandlerRelease(context){await context.db.prepare('UPDATE cofre_pluggy SET lock_token = NULL, lock_until = NULL WHERE user_id = ? AND lock_token = ?').bind(context.user,context.token).run()}
async function pluggyHandlerSaveLocked(context,data){const now=new Date().toISOString();const saved=await context.db.prepare('UPDATE cofre_pluggy SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ? AND lock_token = ? AND lock_until > ? RETURNING version').bind(pluggyHandlerSerializeConfig(data),now,context.user,context.version,context.token,now).first();if(!saved)throw pluggyHandlerError('A configuração mudou ou a sincronização expirou. Tente novamente.',409,'CONFIG_CONFLICT');context.version=saved.version;context.data=data;return saved.version}
function pluggyHandlerSafeError(error){return error instanceof PluggyAPIError||error?.pluggyHandlerSafe===true?error.message:'Não foi possível concluir a integração. Os dados existentes foram mantidos.'}
function pluggyHandlerBank(value){const normalized=String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();return normalized.match(/nubank|itau|bradesco|santander|inter\b|c6\b|caixa|banco do brasil|btg|picpay|mercado pago|neon|next\b|safra|sicredi|sicoob/)?.[0]||null}
function pluggyHandlerReferenceMonth(value){const month=validDate(value.dueDate)?value.dueDate.slice(0,7):value.forecastMonth;return typeof month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?month:null}
function pluggyHandlerMatchingBinding(bindings,group){
 const exact=bindings.filter(binding=>binding.accountId===group.accountId&&(binding.groupKey===group.key||(binding.aliases||[]).includes(group.key)));
 if(exact.length===1)return exact[0];if(exact.length>1)return null;
 // A corrected due date changes the group key; the provider's unique bill ID still identifies the same invoice.
 const sameBill=group.billId?bindings.filter(binding=>binding.accountId===group.accountId&&binding.billId===group.billId):[];
 if(sameBill.length===1)return sameBill[0];if(sameBill.length>1)return null;
 const month=pluggyHandlerReferenceMonth(group);if(month){const forecast=bindings.filter(binding=>binding.accountId===group.accountId&&pluggyHandlerReferenceMonth(binding)===month);if(forecast.length===1){const candidate=forecast[0],bothConcrete=(candidate.billId||candidate.dueDate)&&(group.billId||group.dueDate),sharedIdentity=candidate.billId&&group.billId||candidate.dueDate&&group.dueDate,conflict=candidate.billId&&group.billId&&candidate.billId!==group.billId||candidate.dueDate&&group.dueDate&&candidate.dueDate!==group.dueDate;if(!conflict&&(!bothConcrete||sharedIdentity))return candidate}}
 return null;
}
function pluggyHandlerSuggested(group,statements,bindings){const binding=pluggyHandlerMatchingBinding(bindings,group);if(binding){const target=statements.find(s=>s.id===binding.statementId&&!s.archived);if(target)return target}const bank=pluggyHandlerBank(group.bank||group.card);if(!bank||!group.closing)return null;const candidates=statements.filter(s=>!s.archived&&s.confirmed&&s.closing===group.closing&&pluggyHandlerBank(s.card)===bank);return candidates.length===1?candidates[0]:null}
function pluggyHandlerBind(group,statement,auto,previous){return {accountId:group.accountId,itemId:group.itemId,groupKey:group.key,statementId:statement.id,dueDate:group.dueDate||null,forecastMonth:group.forecastMonth||null,billId:group.billId||null,aliases:[...new Set([...(previous?.aliases||[]),...(previous?.groupKey&&previous.groupKey!==group.key?[previous.groupKey]:[])])].slice(-20),auto:!!auto,manualForecastMonth:!!group.unassigned&&pluggyHandlerSafeForecast(group)}}
function pluggyHandlerPeriodOnlyReview(group){const allowed=['A instituição informou apenas o mês previsto. Confirme a fatura e o período.','O banco não informou o fechamento desta fatura. Confirme o período manualmente.','O início foi sugerido pela primeira transação; confirme o período.','O período precisa ser confirmado; os lançamentos foram mantidos integralmente.','O fechamento veio dos dados atuais do cartão; confirme o período antes de importar.'];return (group.warnings||[]).every(warning=>allowed.includes(warning))}
function pluggyHandlerSafeForecast(group){return typeof group.forecastMonth==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(group.forecastMonth)&&group.key==='pluggy:'+group.accountId+':forecast:'+group.forecastMonth&&pluggyHandlerPeriodOnlyReview(group)}
function pluggyHandlerStatement(group,selection,old,goal){
 if(group.rejected||!group.transactions?.length||!validDate(group.asOf)||group.asOf>todayBR())throw pluggyHandlerError('Esta fatura não tem lançamentos completos e confiáveis para importar.',422,'GROUP_REJECTED');
 if(old&&group.asOf<old.asOf)throw pluggyHandlerError('A instituição retornou dados anteriores à fatura já salva. Atualize a conexão.',409,'SNAPSHOT_OLDER');
 const reconciled=old?reconcilePluggyRows(group.transactions,old.transactions):{transactions:group.transactions.map(row=>({...row})),unmatchedEditedCount:0};
 if(reconciled.unmatchedEditedCount>0&&!selection.preserveOriginal)throw pluggyHandlerError('Há edições em compras sem correspondência na nova exportação. Escolha nova fatura para preservá-las.',409,'ANNOTATIONS_UNMATCHED');
 if(group.unassigned&&!pluggyHandlerSafeForecast(group))throw pluggyHandlerError('A fatura destes lançamentos precisa ser identificada na instituição.',422,'GROUP_UNASSIGNED');
 const confirmed=selection.confirmed!==false;
 if(!confirmed&&!pluggyHandlerSafeForecast(group))throw pluggyHandlerError('Somente uma fatura prevista identificada pode ser salva sem período confirmado.',400,'STATEMENT_INVALID');
 const statement={id:old?.id||crypto.randomUUID(),name:(selection.card||group.card)+' · '+(group.dueDate||group.forecastMonth||'Pluggy'),source:'Pluggy',card:selection.card||old?.card||group.card,start:selection.start||old?.start||group.start||group.transactions.map(t=>t.date).sort()[0],closing:confirmed?(selection.closing||old?.closing||group.closing):null,asOf:group.asOf,confirmed,archived:false,goal:selection.goal??old?.goal??goal,reserved:selection.reserved??old?.reserved??0,transactions:reconciled.transactions,pluggy:{accountId:group.accountId,itemId:group.itemId,groupKey:group.key,dueDate:group.dueDate||null,...(group.forecastMonth?{forecastMonth:group.forecastMonth}:{}),...(group.billId?{billId:group.billId}:{}),aliases:[...new Set([...(old?.pluggy?.aliases||[]),...(old?.pluggy?.groupKey&&old.pluggy.groupKey!==group.key?[old.pluggy.groupKey]:[])])].slice(-20)}};
 if(!validateStatement(statement))throw pluggyHandlerError('Confirme cartão, início, fechamento, meta e gastos previstos antes de importar.',400,'STATEMENT_INVALID');
 if(new TextEncoder().encode(JSON.stringify(statement)).length>limits.bytes)throw pluggyHandlerError('A fatura excede o limite de tamanho permitido.',422,'LIMIT_EXCEEDED');
 return statement;
}

function pluggyHandlerDiagnosticMatches(incoming,oldRows){
 const {matches,unmatchedOldIndices,matchedById,matchedExact,matchedNormalized}=pluggyImportMatchRows(incoming,oldRows);
 const unmatched=unmatchedOldIndices.map(index=>oldRows[index]),edited=unmatched.map(row=>({row,fields:pluggyImportEditedFields(row)})).filter(value=>value.fields.length);
 const titleKey=row=>row.title.trim().toLowerCase();
 return {matchedById,matchedExact,matchedNormalized,newIncomingCount:matches.filter(value=>value===null).length,unmatchedOldCount:unmatched.length,unmatchedEditedCount:edited.length,omittedEditedSamples:Math.max(0,edited.length-10),editedFieldCounts:edited.reduce((counts,value)=>{for(const field of value.fields)counts[field]=(counts[field]||0)+1;return counts},{}),unmatchedEdited:edited.slice(0,10).map(({row,fields})=>({date:row.date,...(row.csvDate?{originalDate:row.csvDate}:{}),title:row.title,amount:row.amount,fields,candidateCounts:{sameAmount:incoming.filter(next=>cents(next.amount)===cents(row.amount)).length,sameTitle:incoming.filter(next=>titleKey(next)===titleKey(row)).length,sameTitleAndAmount:incoming.filter(next=>titleKey(next)===titleKey(row)&&cents(next.amount)===cents(row.amount)).length}}))};
}
function pluggyHandlerDiagnosticCurrent(statement){return statement?{id:statement.id,name:statement.name,source:statement.source,start:statement.start,closing:statement.closing,asOf:statement.asOf,count:statement.transactions.length,total:net(statement.transactions),confirmed:statement.confirmed}:null}
function pluggyHandlerCanonical(value){return JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)}
function pluggyHandlerSameStatement(first,second){
 const payload=statement=>{const {version,updatedAt,...data}=statement;return pluggyHandlerCanonical(data)};
 return payload(first)===payload(second);
}

export function pluggyHandlerDiagnostics(snapshot,groups,statements,originalBindings,goal,today=todayBR()){
 const bindings=originalBindings.map(binding=>({...binding})),usedTargets=new Set(),reasonCounts={};
 const month=today.slice(0,7),monthOffset=offset=>{const date=new Date(month+'-01T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+offset);return date.toISOString().slice(0,7)},fromMonth=monthOffset(-2),throughMonth=monthOffset(1);
 const rows=groups.map(group=>{
  let binding=pluggyHandlerMatchingBinding(bindings,group),old=binding?statements.find(statement=>statement.id===binding.statementId&&!statement.archived):null;
  const summary={card:group.card,dueDate:group.dueDate||null,forecastMonth:group.forecastMonth||null,start:group.start,closing:group.closing,asOf:group.asOf,count:group.transactions.length,total:net(group.transactions),rejected:!!group.rejected,needsReview:!!group.needsReview,warnings:(group.warnings||[]).slice(0,8),currentStatement:pluggyHandlerDiagnosticCurrent(old),reconciliation:old?pluggyHandlerDiagnosticMatches(group.transactions,old.transactions):null};
  const outcome=(reason,action='review',extra={})=>{reasonCounts[reason]=(reasonCounts[reason]||0)+1;return {...summary,reason,action,...extra}};
  if(binding&&!binding.auto)return outcome('MANUAL_ONLY','skip');
  if(binding&&!old)return outcome('BINDING_TARGET_MISSING');
  if(!binding){
   const groupMonth=pluggyHandlerReferenceMonth(group);
   if(bindings.some(value=>value.accountId===group.accountId&&(value.groupKey===group.key||(value.aliases||[]).includes(group.key)||group.billId&&value.billId===group.billId||groupMonth&&pluggyHandlerReferenceMonth(value)===groupMonth)))return outcome('BINDING_CONFLICT');
   const accountBindings=bindings.filter(value=>value.auto&&value.accountId===group.accountId),knownClosings=accountBindings.map(value=>statements.find(statement=>statement.id===value.statementId)?.closing).filter(validDate).sort();
   const safeForecast=pluggyHandlerSafeForecast(group),forecastMonths=accountBindings.map(pluggyHandlerReferenceMonth).filter(Boolean).sort(),futureForecast=safeForecast&&forecastMonths.length&&group.forecastMonth>forecastMonths.at(-1);
   if(!accountBindings.length)return outcome('BINDING_MISSING');
   if(group.rejected)return outcome('GROUP_REJECTED');
   if(!futureForecast){
    if(!knownClosings.length||!group.closing)return outcome('CLOSING_UNKNOWN');
    if(group.closing<=knownClosings.at(-1))return outcome('HISTORICAL_GROUP_UNBOUND');
    if(group.needsReview)return outcome('GROUP_REVIEW');
    if(group.unassigned)return outcome('GROUP_UNASSIGNED');
   }
   const reference=statements.find(statement=>statement.id===accountBindings.find(value=>statements.find(statement=>statement.id===value.statementId)?.closing===knownClosings.at(-1))?.statementId)||statements.find(statement=>statement.id===accountBindings.at(-1)?.statementId);
   try{const statement=pluggyHandlerStatement(group,{card:reference?.card||group.card,confirmed:!futureForecast,goal:reference?.goal||goal,reserved:0},null,goal);bindings.push(pluggyHandlerBind(group,statement,true,{...accountBindings[0],statementId:null}));return outcome(futureForecast?'AUTO_FORECAST_ELIGIBLE':'AUTO_NEW_ELIGIBLE','create',{wouldNeedReview:!!futureForecast})}catch(error){return outcome(error?.pluggyHandlerSafe?error.code:'STATEMENT_INVALID')}
  }
  const safeForecast=pluggyHandlerSafeForecast(group),canPromote=old.confirmed===false&&!group.needsReview&&!group.unassigned&&validDate(group.start)&&validDate(group.closing);
  if(group.rejected)return outcome('GROUP_REJECTED');
  if(group.unassigned&&!safeForecast)return outcome('GROUP_UNASSIGNED');
  if(group.needsReview&&!safeForecast&&!(old.confirmed&&pluggyHandlerPeriodOnlyReview(group)))return outcome('GROUP_REVIEW');
  if(!group.transactions.length)return outcome('GROUP_EMPTY');
  if(group.asOf<old.asOf)return outcome('SNAPSHOT_OLDER');
  if(usedTargets.has(old.id))return outcome('TARGET_DUPLICATE');
  try{
   const statement=pluggyHandlerStatement(group,{card:old.card,start:canPromote?group.start:old.start,closing:canPromote?group.closing:old.closing,confirmed:canPromote||old.confirmed,goal:old.goal,reserved:old.reserved},old,goal);
   usedTargets.add(old.id);const index=bindings.findIndex(value=>value.statementId===old.id);bindings[index]=pluggyHandlerBind(group,statement,true,binding);
   return outcome('AUTO_UPDATE_ELIGIBLE','update',{dataChanged:!pluggyHandlerSameStatement(statement,old),transactionsChanged:pluggyHandlerCanonical(statement.transactions)!==pluggyHandlerCanonical(old.transactions),snapshotChanged:statement.asOf!==old.asOf});
  }catch(error){return outcome(error?.pluggyHandlerSafe?error.code:'STATEMENT_INVALID')}
 });
 const recent=rows.filter(row=>{const reference=pluggyHandlerReferenceMonth(row)||row.closing?.slice(0,7);return !reference||reference>=fromMonth&&reference<=throughMonth});
 return {diagnostics:true,readOnly:true,month,fromMonth,throughMonth,version:1,providers:snapshot.items.map(({item})=>({connector:item.connector?.name||null,lastUpdatedAt:item.lastUpdatedAt,status:item.status,executionStatus:item.executionStatus})),totalGroups:rows.length,reasonCounts,eligibleUpdates:rows.filter(row=>row.action==='update').length,changedUpdates:rows.filter(row=>row.action==='update'&&row.dataChanged).length,transactionUpdates:rows.filter(row=>row.action==='update'&&row.transactionsChanged).length,eligibleImports:rows.filter(row=>row.action==='create').length,reviewGroups:rows.filter(row=>row.action==='review'||row.wouldNeedReview).length,omittedGroups:rows.length-Math.min(200,recent.length),groups:recent.slice(0,200)};
}

export function pluggyHandlerCompactReport(diagnostics,at=new Date().toISOString()){
 const month=diagnostics.month,nextDate=new Date(month+'-01T12:00:00Z');nextDate.setUTCMonth(nextDate.getUTCMonth()+1);const nextMonth=nextDate.toISOString().slice(0,7);
 const reference=row=>pluggyHandlerReferenceMonth(row)||row.closing?.slice(0,7)||null;
 const recent=row=>reference(row)===month||reference(row)===nextMonth;
 const priority=row=>recent(row)&&row.reason==='ANNOTATIONS_UNMATCHED'&&row.currentStatement?0:reference(row)===month&&row.action==='review'?1:reference(row)===nextMonth&&row.action==='review'?2:recent(row)&&row.action==='skip'?3:recent(row)?4:10+(row.action==='review'?0:1);
 const compact=row=>({card:String(row.card||'Cartão').slice(0,80),month:reference(row),reason:row.reason,sourceAsOf:row.asOf||null,savedAsOf:row.currentStatement?.asOf||null,providerTotal:row.total,savedTotal:row.currentStatement?.total??null,incomingCount:row.count,savedCount:row.currentStatement?.count??null,unmatchedEdited:row.reconciliation?.unmatchedEditedCount||0,fields:row.reconciliation?.editedFieldCounts||{},samples:(row.reconciliation?.unmatchedEdited||[]).slice(0,3).map(sample=>({date:sample.date,title:String(sample.title||'').slice(0,64),amount:sample.amount,fields:sample.fields,candidateCounts:{sameAmount:sample.candidateCounts?.sameAmount||0,sameTitle:sample.candidateCounts?.sameTitle||0,sameTitleAndAmount:sample.candidateCounts?.sameTitleAndAmount||0}}))});
 const rows=[...(diagnostics.groups||[])].sort((a,b)=>priority(a)-priority(b)||Number(reference(b)===month)-Number(reference(a)===month)||(reference(b)||'').localeCompare(reference(a)||'')||String(a.card||'').localeCompare(String(b.card||''))),entries=rows.slice(0,8).map(compact);
 const primary=entries[0]?structuredClone(entries[0]):null;
 // Keep the first blocked invoice readable even when an administration tool
 // truncates large JSON cells. The complete bounded entries remain available.
 while(primary&&new TextEncoder().encode(JSON.stringify(primary)).length>1300&&primary.samples.length)primary.samples.pop();
 return {at,month,primary,reasonCounts:{...(diagnostics.reasonCounts||{})},totalGroups:diagnostics.totalGroups,reviewGroups:diagnostics.reviewGroups,changedUpdates:diagnostics.changedUpdates,transactionUpdates:diagnostics.transactionUpdates,entries,omittedGroups:Math.max(0,(diagnostics.totalGroups||0)-entries.length)};
}
async function pluggyHandlerCommit(context,changes,nextData){
 const existing=await pluggyHandlerStatements(context.db,context.user),targetIds=new Set(changes.map(change=>change.statement.id));
 if(targetIds.size!==changes.length)throw pluggyHandlerError('Selecione somente uma origem para cada fatura.',400,'TARGET_DUPLICATE');
 const live=new Map(existing.map(s=>[s.id,s]));for(const change of changes){const current=live.get(change.statement.id);if((current?.version||0)!==change.expectedVersion)throw pluggyHandlerError('Uma fatura mudou em outro dispositivo. Faça uma nova prévia.',409,'STATEMENT_CONFLICT')}
 if(existing.filter(s=>!targetIds.has(s.id)).length+changes.length>limits.statements)throw pluggyHandlerError('Limite de 200 faturas atingido.',422,'LIMIT_EXCEEDED');
 const serialized=changes.map(change=>({id:change.statement.id,data:JSON.stringify(change.statement),expectedVersion:change.expectedVersion}));
 const keptBytes=existing.filter(s=>!targetIds.has(s.id)).reduce((sum,s)=>{const {version,updatedAt,...data}=s;return sum+new TextEncoder().encode(JSON.stringify(data)).length},0),nextBytes=serialized.reduce((sum,s)=>sum+new TextEncoder().encode(s.data).length,0);
 if(keptBytes+nextBytes>limits.accountBytes)throw pluggyHandlerError('O histórico ultrapassaria o limite de 10 MB. Os dados existentes foram mantidos.',422,'LIMIT_EXCEEDED');
 const operation=crypto.randomUUID(),data={...nextData,lastOperation:operation},now=new Date().toISOString(),payload=JSON.stringify(serialized);
 if(new TextEncoder().encode(pluggyHandlerSerializeConfig(data)).length>256000)throw pluggyHandlerError('Limite de configuração da integração atingido.',422,'LIMIT_EXCEEDED');
 // Every version and both quotas are checked before this transaction can bind an operation token.
 const guard=" AND NOT EXISTS (SELECT 1 FROM json_each(?) incoming LEFT JOIN cofre_statements s ON s.user_id = ? AND s.id = json_extract(incoming.value, '$.id') WHERE coalesce(s.version, 0) != json_extract(incoming.value, '$.expectedVersion')) AND (SELECT count(*) FROM cofre_statements WHERE user_id = ? AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))) + json_array_length(?) <= ? AND (SELECT coalesce(sum(length(CAST(data AS BLOB))),0) FROM cofre_statements WHERE user_id = ? AND id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))) + (SELECT coalesce(sum(length(CAST(json_extract(value,'$.data') AS BLOB))),0) FROM json_each(?)) <= ?";
 const configWrite=context.db.prepare('UPDATE cofre_pluggy SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ? AND lock_token = ? AND lock_until > ?'+guard+' RETURNING version').bind(pluggyHandlerSerializeConfig(data),now,context.user,context.version,context.token,now,payload,context.user,context.user,payload,payload,limits.statements,context.user,payload,payload,limits.accountBytes);
 if(!changes.length){const result=await configWrite.first();if(!result)throw pluggyHandlerError('Os dados mudaram durante a sincronização. Tente novamente.',409,'STATEMENT_CONFLICT');context.version=result.version;context.data=data;return}
 const sql="WITH incoming AS MATERIALIZED (SELECT json_extract(value,'$.id') AS id, json_extract(value,'$.data') AS data, json_extract(value,'$.expectedVersion') AS expected_version FROM json_each(?)), allowed AS MATERIALIZED (SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM cofre_pluggy WHERE user_id = ? AND version = ? AND lock_token = ? AND lock_until > ? AND json_extract(data,'$.lastOperation') = ?)) INSERT INTO cofre_statements (user_id,id,cycle_key,data,version,updated_at) SELECT ?,incoming.id,NULL,incoming.data,incoming.expected_version+1,? FROM incoming CROSS JOIN allowed WHERE 1 ON CONFLICT(user_id,id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at RETURNING id,version";
 const bulk=context.db.prepare(sql).bind(payload,context.user,context.version+1,context.token,now,operation,context.user,now);
 const result=await context.db.batch([configWrite,bulk]);
 if(!result[0].results.length)throw pluggyHandlerError('Uma fatura mudou em outro dispositivo. Faça uma nova prévia.',409,'STATEMENT_CONFLICT');
 if(result[1].results.length!==changes.length)throw pluggyHandlerError('Não foi possível confirmar todos os lançamentos. Atualize o histórico antes de repetir.',503,'COMMIT_INVALID');
 context.version=result[0].results[0].version;context.data=data;
}

async function pluggyHandlerApplySelections(context,preview,statements,selections,{bootstrap=false}={}){
 if(!Array.isArray(selections)||!selections.length||selections.length>200||new Set(selections.map(s=>s?.key)).size!==selections.length)throw pluggyHandlerError('Selecione as faturas a importar.');
 const changes=[],bindings=[...context.data.bindings],usedTargets=new Set();let archived=0;
 for(const selection of selections){
  if(!selection||typeof selection.key!=='string'||selection.preserveOriginal!==undefined&&typeof selection.preserveOriginal!=='boolean'||selection.confirmed!==undefined&&typeof selection.confirmed!=='boolean'||selection.auto!==undefined&&typeof selection.auto!=='boolean')throw pluggyHandlerError('Seleção inválida.');
  const group=preview.groups.find(group=>group.key===selection.key);if(!group||group.rejected)throw pluggyHandlerError('A prévia selecionada não pode ser importada.',422,'GROUP_REJECTED');
  if(selection.targetId!==null&&selection.targetId!==undefined&&typeof selection.targetId!=='string')throw pluggyHandlerError('Destino inválido.');
  const old=selection.targetId?statements.find(s=>s.id===selection.targetId&&!s.archived):null;
  if(selection.targetId&&!old)throw pluggyHandlerError('A fatura escolhida não está disponível nesta conta.',409,'TARGET_INVALID');
  if(old){if(usedTargets.has(old.id))throw pluggyHandlerError('Escolha somente um grupo para cada fatura.');usedTargets.add(old.id);if(preview.versions[old.id]!==old.version)throw pluggyHandlerError('A fatura mudou depois da prévia. Consulte novamente.',409,'STATEMENT_CONFLICT')}
  const already=pluggyHandlerMatchingBinding(bindings,group);if(already&&already.statementId!==old?.id)throw pluggyHandlerError('Esta origem já está vinculada a outra fatura. Atualize a fatura vinculada para não duplicar o histórico.',409,'SOURCE_ALREADY_BOUND');
  if(old&&selection.preserveOriginal){const {version,updatedAt,...original}=old;changes.push({statement:{...original,id:crypto.randomUUID(),name:('Cópia anterior · '+original.name).slice(0,200),archived:true},expectedVersion:0});archived++}
  const statement=pluggyHandlerStatement(group,selection,old,preview.goal);changes.push({statement,expectedVersion:old?.version||0});
  const binding=pluggyHandlerBind(group,statement,selection.auto,already),at=bindings.findIndex(b=>b.statementId===statement.id||b.accountId===binding.accountId&&b.groupKey===binding.groupKey);if(at<0)bindings.push(binding);else bindings[at]=binding;
 }
 if(bindings.length>200)throw pluggyHandlerError('Limite de vínculos da integração atingido.',422,'LIMIT_EXCEEDED');
 await pluggyHandlerCommit(context,changes,{...context.data,bindings,lastSyncAt:new Date().toISOString(),lastError:null,previewId:null,previewExpiresAt:null,...(bootstrap?{bootstrapped:true}:{})});
 return {updated:changes.filter(c=>c.expectedVersion>0).length,imported:changes.filter(c=>c.expectedVersion===0&&!c.statement.archived).length,archived,needsReview:bootstrap?Math.max(0,preview.groups.length-selections.length):0,warnings:[],version:context.version};
}

export async function handlePluggy(request,env,fetcher=globalThis.fetch.bind(globalThis)){
 const url=new URL(request.url),path=url.pathname,automation=path==='/api/pluggy/automation';let user=request.headers.get('oai-authenticated-user-id');
 if(automation){if(!env.PLUGGY_OWNER_USER_ID||user&&user!==env.PLUGGY_OWNER_USER_ID)return pluggyHandlerJSON({error:'Acesso não autorizado.'},401);user=env.PLUGGY_OWNER_USER_ID}
 if(!user)return pluggyHandlerJSON({error:'Entre com sua conta ChatGPT.'},401);
 if(!env.DB)return pluggyHandlerJSON({error:'Banco de dados indisponível.'},503);
 const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;let context;
 try{
  if(request.method==='GET'&&path.endsWith('/status'))return pluggyHandlerJSON(pluggyHandlerStatus(await pluggyHandlerRead(db,user,env),user,env));
  if(!['POST','PUT'].includes(request.method))return pluggyHandlerJSON({error:'Método não permitido.'},405);
  if((!automation||request.headers.has('Origin'))&&request.headers.get('Origin')!==new URL(request.url).origin)return pluggyHandlerJSON({error:'Origem inválida.'},403);
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))return pluggyHandlerJSON({error:'Use JSON.'},415);
  const body=await pluggyHandlerBody(request);
  if(automation&&Object.keys(body).length)throw pluggyHandlerError('A automação não aceita dados ou identificadores no corpo.');
  if(request.method==='POST'&&(automation||path==='/api/pluggy/sync')&&url.searchParams.get('diagnostics')==='1'){
   const record=await pluggyHandlerRead(db,user,env),config=await pluggyHandlerCredentials(record.data,user,env),snapshot=await getPluggySnapshot(config,fetcher),goal=await pluggyHandlerGoal(db,user),groups=buildPluggyGroups(snapshot,{goal}),statements=await pluggyHandlerStatements(db,user);
   return pluggyHandlerJSON(pluggyHandlerDiagnostics(snapshot,groups,statements,record.data.bindings,goal));
  }
  if(path.endsWith('/config')&&request.method==='PUT'){
   if(!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0||typeof body.clientId!=='string'||!body.clientId.trim()||body.clientId.length>1000||!pluggyHandlerItemIDs(body.itemIds)||body.clientSecret!==undefined&&(typeof body.clientSecret!=='string'||body.clientSecret.length>1000))throw pluggyHandlerError('Confira credenciais, versão e de 1 a 5 IDs de conexão.');
   const record=await pluggyHandlerRead(db,user,env);if(record.version!==body.expectedVersion)throw pluggyHandlerError('A configuração mudou em outro dispositivo. Atualize a página.',409,'CONFIG_CONFLICT');
   let secret=body.clientSecret?.trim();if(!secret){if(record.data.clientId!==body.clientId.trim())throw pluggyHandlerError('Informe a chave secreta ao trocar o identificador do cliente.');secret=(await pluggyHandlerCredentials(record.data,user,env)).clientSecret}
   const encrypted=await pluggyHandlerEncrypt(secret,user,env),sameClient=record.data.clientId===body.clientId.trim(),items=body.itemIds.map(id=>id.toLowerCase());
   const data={...record.data,clientId:body.clientId.trim(),itemIds:items,encrypted,useEnvironment:false,disconnected:false,bindings:sameClient?record.data.bindings.filter(binding=>items.includes(String(binding.itemId).toLowerCase())):[],previewId:null,previewExpiresAt:null,lastError:null};
   const now=new Date().toISOString();const result=body.expectedVersion===0?await db.prepare('INSERT OR IGNORE INTO cofre_pluggy (user_id,data,version,updated_at) VALUES (?,?,1,?) RETURNING version').bind(user,pluggyHandlerSerializeConfig(data),now).first():await db.prepare('UPDATE cofre_pluggy SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ? AND (lock_token IS NULL OR lock_until <= ?) RETURNING version').bind(pluggyHandlerSerializeConfig(data),now,user,body.expectedVersion,now).first();
   if(!result)throw pluggyHandlerError('A configuração mudou ou existe uma sincronização em andamento.',409,'CONFIG_CONFLICT');await pluggyHandlerDeletePreview(env,user,record.data.previewId);return pluggyHandlerJSON(pluggyHandlerStatus({data,version:result.version},user,env));
  }
  context=await pluggyHandlerAcquire(db,user,env);
  if(context.data.previewId&&Date.parse(context.data.previewExpiresAt||'')<=Date.now()){await pluggyHandlerDeletePreview(env,user,context.data.previewId);await pluggyHandlerSaveLocked(context,{...context.data,previewId:null,previewExpiresAt:null})}
  if(path.endsWith('/disconnect')&&request.method==='POST'){
   const oldPreview=context.data.previewId;await pluggyHandlerSaveLocked(context,{...pluggyHandlerBaseData(user,env),clientId:'',itemIds:[],encrypted:null,useEnvironment:false,disconnected:true,bindings:[],previewId:null,previewExpiresAt:null,lastError:null});await pluggyHandlerDeletePreview(env,user,oldPreview);return pluggyHandlerJSON({disconnected:true,version:context.version});
  }
  const config=await pluggyHandlerCredentials(context.data,user,env);
  if(path.endsWith('/preview')&&request.method==='POST'){
   if(!env.BUCKET)throw pluggyHandlerError('Armazenamento da prévia indisponível.',503,'PREVIEW_UNAVAILABLE');
   const snapshot=await getPluggySnapshot(config,fetcher),goal=await pluggyHandlerGoal(db,user),groups=buildPluggyGroups(snapshot,{goal}),statements=await pluggyHandlerStatements(db,user);
   for(const group of groups){const item=snapshot.items.find(source=>source.item.id===group.itemId)?.item;group.bank=item?.connector?.name||group.card}
   const previewId=crypto.randomUUID(),expiresAt=new Date(Date.now()+1800000).toISOString(),preview={userId:user,previewId,configVersion:context.version+1,expiresAt,goal,groups,versions:Object.fromEntries(statements.map(s=>[s.id,s.version]))};
   const serialized=JSON.stringify(preview);if(groups.length>200||new TextEncoder().encode(serialized).length>20000000)throw pluggyHandlerError('A prévia ultrapassa o limite de dados. Importe por CSV.',422,'LIMIT_EXCEEDED');
   await env.BUCKET.put(pluggyHandlerPreviewKey(user,previewId),serialized,{httpMetadata:{contentType:'application/json'},customMetadata:{expiresAt}});
   const old=context.data.previewId;try{await pluggyHandlerSaveLocked(context,{...context.data,previewId,previewExpiresAt:expiresAt,lastError:null})}catch(error){await pluggyHandlerDeletePreview(env,user,previewId);throw error}await pluggyHandlerDeletePreview(env,user,old);
   const summaries=groups.map(group=>{const target=pluggyHandlerSuggested(group,statements,context.data.bindings),reconciled=target?reconcilePluggyRows(group.transactions,target.transactions):null;const {transactions,bank,...summary}=group;return {...summary,count:transactions.length,total:net(transactions),suggestedTargetId:target?.id||null,unmatchedEditedCount:reconciled?.unmatchedEditedCount||0}});
   return pluggyHandlerJSON({previewId,expiresAt,version:context.version,groups:summaries,warnings:[...new Set(groups.flatMap(group=>group.warnings))]});
  }
  if(path.endsWith('/apply')&&request.method==='POST'){
   if(!pluggyHandlerUUID.test(body.previewId||'')||body.previewId!==context.data.previewId||!Array.isArray(body.selections)||!body.selections.length||body.selections.length>200||new Set(body.selections.map(s=>s?.key)).size!==body.selections.length)throw pluggyHandlerError('Selecione uma prévia válida e as faturas a importar.');
   const object=await env.BUCKET?.get(pluggyHandlerPreviewKey(user,body.previewId));if(!object)throw pluggyHandlerError('A prévia expirou. Consulte novamente.',409,'PREVIEW_EXPIRED');
   const preview=await object.json();if(preview.userId!==user||preview.previewId!==body.previewId||preview.configVersion!==context.version||!Number.isFinite(Date.parse(preview.expiresAt))||Date.parse(preview.expiresAt)<=Date.now())throw pluggyHandlerError('A prévia expirou ou a configuração mudou. Consulte novamente.',409,'PREVIEW_EXPIRED');
   const statements=await pluggyHandlerStatements(db,user),result=await pluggyHandlerApplySelections(context,preview,statements,body.selections);
   await pluggyHandlerDeletePreview(env,user,body.previewId);return pluggyHandlerJSON(result);
  }
  if((path.endsWith('/sync')||automation)&&request.method==='POST'){
   const snapshot=await getPluggySnapshot(config,fetcher),goal=await pluggyHandlerGoal(db,user),groups=buildPluggyGroups(snapshot,{goal}),statements=await pluggyHandlerStatements(db,user),changes=[],bindings=[...context.data.bindings],usedTargets=new Set(),warnings=[];let needsReview=0,unchanged=0;
   context.data={...context.data,lastSyncReport:pluggyHandlerCompactReport(pluggyHandlerDiagnostics(snapshot,groups,statements,context.data.bindings,goal))};
   if(automation&&!context.data.bindings.length&&!context.data.bootstrapped&&env.PLUGGY_BOOTSTRAP_PLAN){
    let selections;try{selections=JSON.parse(env.PLUGGY_BOOTSTRAP_PLAN)}catch{throw pluggyHandlerError('O plano inicial da integração precisa ser revisado.',503,'BOOTSTRAP_INVALID')}
    if(!env.BUCKET)throw pluggyHandlerError('Armazenamento da prévia indisponível.',503,'PREVIEW_UNAVAILABLE');
    const previewId=crypto.randomUUID(),preview={userId:user,previewId,configVersion:context.version,expiresAt:new Date(Date.now()+1800000).toISOString(),goal,groups,versions:Object.fromEntries(statements.map(s=>[s.id,s.version]))};
    await env.BUCKET.put(pluggyHandlerPreviewKey(user,previewId),JSON.stringify(preview),{httpMetadata:{contentType:'application/json'}});
    try{return pluggyHandlerJSON(await pluggyHandlerApplySelections(context,preview,statements,selections,{bootstrap:true}))}finally{await pluggyHandlerDeletePreview(env,user,previewId)}
   }

   for(const group of groups){
    let binding=pluggyHandlerMatchingBinding(bindings,group);if(binding&&!binding.auto)continue;
    let old=binding?statements.find(s=>s.id===binding.statementId&&!s.archived):null;
    if(binding&&!old){needsReview++;continue}
    if(!binding){
     const groupMonth=pluggyHandlerReferenceMonth(group);if(bindings.some(b=>b.accountId===group.accountId&&(b.groupKey===group.key||(b.aliases||[]).includes(group.key)||group.billId&&b.billId===group.billId||groupMonth&&pluggyHandlerReferenceMonth(b)===groupMonth))){needsReview++;continue}
     const accountBindings=bindings.filter(b=>b.auto&&b.accountId===group.accountId),knownClosings=accountBindings.map(b=>statements.find(s=>s.id===b.statementId)?.closing).filter(validDate).sort();
     const safeForecast=pluggyHandlerSafeForecast(group),forecastMonths=accountBindings.map(pluggyHandlerReferenceMonth).filter(Boolean).sort(),futureForecast=safeForecast&&forecastMonths.length&&group.forecastMonth>forecastMonths.at(-1);
     if(!accountBindings.length||group.rejected||(!futureForecast&&(!knownClosings.length||!group.closing||group.closing<=knownClosings.at(-1)||group.needsReview||group.unassigned))){needsReview++;continue}
     const reference=statements.find(s=>s.id===accountBindings.find(b=>statements.find(s=>s.id===b.statementId)?.closing===knownClosings.at(-1))?.statementId)||statements.find(s=>s.id===accountBindings.at(-1)?.statementId);old=null;binding={...accountBindings[0],statementId:null};
     try{const statement=pluggyHandlerStatement(group,{card:reference?.card||group.card,confirmed:!futureForecast,goal:reference?.goal||goal,reserved:0},null,goal);changes.push({statement,expectedVersion:0});bindings.push(pluggyHandlerBind(group,statement,true,binding));if(futureForecast)needsReview++}catch{needsReview++}continue;
    }
    const safeForecast=pluggyHandlerSafeForecast(group),canPromote=old.confirmed===false&&!group.needsReview&&!group.unassigned&&validDate(group.start)&&validDate(group.closing);
    if(group.rejected||(group.unassigned&&!safeForecast)||(group.needsReview&&!safeForecast&&!(old.confirmed&&pluggyHandlerPeriodOnlyReview(group)))||!group.transactions.length||group.asOf<old.asOf||usedTargets.has(old.id)){needsReview++;continue}
    try{const statement=pluggyHandlerStatement(group,{card:old.card,start:canPromote?group.start:old.start,closing:canPromote?group.closing:old.closing,confirmed:canPromote||old.confirmed,goal:old.goal,reserved:old.reserved},old,goal);if(pluggyHandlerSameStatement(statement,old))unchanged++;else changes.push({statement,expectedVersion:old.version});usedTargets.add(old.id);const index=bindings.findIndex(b=>b.statementId===old.id);bindings[index]=pluggyHandlerBind(group,statement,true,binding)}catch(error){needsReview++;warnings.push(pluggyHandlerSafeError(error))}
   }
   for(const binding of bindings.filter(b=>b.auto)){if(!groups.some(group=>pluggyHandlerMatchingBinding([binding],group)))warnings.push('Uma fatura vinculada não apareceu nesta consulta e foi preservada.')}
   const oldPreview=context.data.previewId;await pluggyHandlerCommit(context,changes,{...context.data,bindings,lastSyncAt:new Date().toISOString(),lastError:needsReview?'Há faturas que precisam de revisão manual.':null,previewId:null,previewExpiresAt:null});await pluggyHandlerDeletePreview(env,user,oldPreview);return pluggyHandlerJSON({updated:changes.filter(c=>c.expectedVersion>0).length,imported:changes.filter(c=>c.expectedVersion===0).length,unchanged,needsReview,warnings:[...new Set(warnings)],version:context.version});
  }
  return pluggyHandlerJSON({error:'Não encontrado.'},404);
 }catch(error){
  const safe=error instanceof PluggyAPIError||error?.pluggyHandlerSafe===true,message=pluggyHandlerSafeError(error),status=safe&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:503;
  if(context&&(error instanceof PluggyAPIError||status>=500)){try{await pluggyHandlerSaveLocked(context,{...context.data,lastError:message})}catch{}}
  return pluggyHandlerJSON({error:message,code:safe?error.code:'INTEGRATION_FAILED'},status);
 }finally{if(context)try{await pluggyHandlerRelease(context)}catch{}}
}
