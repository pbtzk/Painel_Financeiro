import {suggest,essentialSuggestion,validDate,addDays,dayDiff,cents,moneyValue,kind,todayBR,categories} from '../web/finance.js';

// Pluggy documents billForecastDate on creditCardMetadata as YYYY-MM, while
// billClosingDate and dueDate are civil dates on Bill. Never infer bill membership
// or a closing date from a purchase date or from a presumed due-date offset.
const pluggyImportId=value=>typeof value==='string'&&value.trim()?value.trim():null;
const pluggyImportArray=value=>Array.isArray(value)?value:Array.isArray(value?.results)?value.results:[];
function pluggyImportCivilDate(value){
 if(typeof value!=='string')return null;
 if(validDate(value))return value;
 if(!/^\d{4}-\d{2}-\d{2}T/.test(value)||!validDate(value.slice(0,10))||!Number.isFinite(Date.parse(value)))return null;
 return value.slice(0,10);
}
function pluggyImportLocalDate(value){
 if(typeof value!=='string')return null;
 if(validDate(value))return value;
 if(!/^\d{4}-\d{2}-\d{2}T/.test(value)||!validDate(value.slice(0,10))||!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)||!Number.isFinite(Date.parse(value)))return null;
 return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
}
function pluggyImportWarning(group,message,reject=false){
 if(!group.warnings.includes(message))group.warnings.push(message);
 group.needsReview=true;if(reject)group.rejected=true;
}
function pluggyImportRow(transaction,account){
 const problems=[],warnings=[];
 const accountId=pluggyImportId(account.id),providerId=pluggyImportId(transaction.providerId)||pluggyImportId(transaction.id);
 const date=pluggyImportLocalDate(transaction.date),title=typeof transaction.description==='string'?transaction.description.trim():'';
 const payment=transaction.operationType==='PAGAMENTO_FATURA'||/pagamento recebido/i.test(title);
 const accountCurrency=typeof account.currencyCode==='string'?account.currencyCode.toUpperCase():null;
 const transactionCurrency=typeof transaction.currencyCode==='string'?transaction.currencyCode.toUpperCase():null;
 if(accountCurrency!=='BRL')problems.push('A moeda da conta não foi confirmada como BRL.');
 if(!transactionCurrency)problems.push('Uma transação não informa a moeda.');
 let amount=transactionCurrency==='BRL'?transaction.amount:transaction.amountInAccountCurrency;
 if(transactionCurrency&&transactionCurrency!=='BRL'&&!Number.isFinite(transaction.amountInAccountCurrency))problems.push('Uma compra em moeda estrangeira não informa o valor convertido para a moeda da conta.');
 if(!Number.isFinite(amount)||Math.abs(amount)>1e9)problems.push('Uma transação tem valor inválido.');
 if(!date)problems.push('Uma transação tem data inválida ou sem fuso horário.');
 if(!title||title.length>500)problems.push('Uma transação tem descrição ausente ou longa demais.');
 if(!accountId||!providerId)problems.push('Uma transação não possui identificador estável.');
 const importId=accountId&&providerId?'pluggy:'+accountId+':'+providerId:null;
 if(importId&&importId.length>300)problems.push('Um identificador de transação excede o tamanho permitido.');
 if(problems.length)return {row:null,problems,warnings,pending:transaction.status==='PENDING'};
 if(payment)amount=-Math.abs(amount);
 else if(transaction.type==='CREDIT'&&amount>0){amount=-amount;warnings.push('Uma transação de crédito veio com sinal divergente; confira o valor normalizado.')}
 else if(transaction.type==='DEBIT'&&amount<0){amount=-amount;warnings.push('Uma transação de débito veio com sinal divergente; confira o valor normalizado.')}
 const normalizedTitle=payment&&!/pagamento recebido/i.test(title)?'Pagamento recebido · '+title:title;
 if(normalizedTitle.length>500)return {row:null,problems:['A descrição normalizada de um pagamento é longa demais.'],warnings,pending:transaction.status==='PENDING'};
 const category=suggest(normalizedTitle);
 return {row:{date,title:normalizedTitle,amount:moneyValue(cents(amount)),category,essential:essentialSuggestion(normalizedTitle,category),importId},problems,warnings,pending:transaction.status==='PENDING'};
}
function pluggyImportBillKey(accountId,billId,dueDate){return 'pluggy:'+accountId+':'+(dueDate?'due:'+dueDate:'bill:'+billId)}
function pluggyImportDescriptor(bill){
 return {id:pluggyImportId(bill?.id),dueDate:pluggyImportCivilDate(bill?.dueDate),closing:pluggyImportCivilDate(bill?.billClosingDate),currency:typeof bill?.totalAmountCurrencyCode==='string'?bill.totalAmountCurrencyCode.toUpperCase():null,raw:bill};
}
function pluggyImportAssignment(transaction,account,bills){
 const accountId=account.id,metadata=transaction.creditCardMetadata||{},billId=pluggyImportId(metadata.billId);
 const forecast=typeof metadata.billForecastDate==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(metadata.billForecastDate)?metadata.billForecastDate:null;
 const warnings=[];if(metadata.billForecastDate&&!forecast)warnings.push('O período previsto da fatura tem formato desconhecido.');
 let candidates=billId?bills.filter(bill=>bill.id===billId):[];
 const uniqueCandidates=list=>[...new Map(list.map(bill=>[bill.dueDate?'due:'+bill.dueDate:'id:'+bill.id,bill])).values()];
 if(candidates.length){
  const unique=uniqueCandidates(candidates);
  if(unique.length===1){const bill=unique[0];return {key:pluggyImportBillKey(accountId,bill.id,bill.dueDate),billId:bill.id,forecastMonth:forecast,bills:candidates,dueDate:bill.dueDate,unassigned:false,warnings}}
  warnings.push('O identificador da fatura aponta para vencimentos diferentes.');
 }else if(forecast){
  candidates=bills.filter(bill=>bill.dueDate?.slice(0,7)===forecast);
  const unique=uniqueCandidates(candidates);
  if(unique.length===1){const bill=unique[0];return {key:pluggyImportBillKey(accountId,bill.id,bill.dueDate),billId:bill.id,forecastMonth:forecast,bills:candidates,dueDate:bill.dueDate,unassigned:false,warnings}}
  if(unique.length>1)warnings.push('Há mais de uma fatura no mês previsto; selecione a fatura correta.');
  if(!unique.length){
   const currentDue=pluggyImportCivilDate(account.creditData?.balanceDueDate);
   if(currentDue?.slice(0,7)===forecast){
    const descriptor={id:billId,dueDate:currentDue,closing:pluggyImportCivilDate(account.creditData?.balanceCloseDate),currency:account.currencyCode?.toUpperCase(),raw:null,accountMetadata:true};
    warnings.push('O fechamento veio dos dados atuais do cartão; confirme o período antes de importar.');
    return {key:pluggyImportBillKey(accountId,billId,currentDue),billId,forecastMonth:forecast,bills:[descriptor],dueDate:currentDue,unassigned:false,warnings};
   }
  }
 }
 const key='pluggy:'+accountId+':'+(billId?'bill:'+billId:forecast?'forecast:'+forecast:'unassigned');
 return {key,billId,forecastMonth:forecast,bills:[],dueDate:null,unassigned:true,warnings:[...warnings,billId?'A instituição não retornou os dados completos desta fatura.':forecast?'A instituição informou apenas o mês previsto. Confirme a fatura e o período.':'Não foi possível identificar a fatura destes lançamentos. Nenhuma compra foi agrupada apenas pela data.']};
}

export function buildPluggyGroups(snapshot,{today=todayBR(),goal=8000}={}){
 if(!validDate(today))throw Error('Data de referência inválida.');
 if(!Number.isFinite(goal)||goal<=0)throw Error('Meta inválida.');
 const groups=[];
 for(const source of pluggyImportArray(snapshot?.items)){
  const item=source.item||{},itemId=pluggyImportId(item.id),asOf=pluggyImportLocalDate(item.lastUpdatedAt);
  for(const resource of pluggyImportArray(source.accounts)){
   const account=resource.account||{},accountId=pluggyImportId(account.id);
   if(account.type!=='CREDIT'||account.subtype!=='CREDIT_CARD'||!accountId)continue;
   const bills=pluggyImportArray(resource.bills).map(pluggyImportDescriptor);
   const transactions=pluggyImportArray(resource.transactions),buckets=new Map(),seenRows=new Map();
   const baseCard=(typeof account.name==='string'&&account.name.trim()?account.name.trim():'Cartão de crédito').slice(0,65);
   const digits=typeof account.number==='string'?account.number.replace(/\D/g,'').slice(-4):'';
   const card=(baseCard+(digits?' · '+digits:'')).slice(0,80);
   for(const transaction of transactions){
    const assignment=pluggyImportAssignment(transaction,account,bills);
    let group=buckets.get(assignment.key);
    if(!group){
     group={key:assignment.key,accountId,itemId,card,label:card+(assignment.dueDate?' · vencimento '+assignment.dueDate.split('-').reverse().join('/'):assignment.forecastMonth?' · previsão '+assignment.forecastMonth:' · sem fatura identificada'),dueDate:assignment.dueDate,start:null,closing:null,asOf,transactions:[],warnings:[],needsReview:false,unassigned:assignment.unassigned,rejected:false,pendingCount:0,goal,billId:assignment.billId,forecastMonth:assignment.forecastMonth,_bills:[]};
     buckets.set(group.key,group);
     if(!itemId)pluggyImportWarning(group,'A conexão não possui identificador.',true);
     if(!asOf||asOf>today)pluggyImportWarning(group,'Não há uma data confiável de atualização da instituição. Atualize a conexão.',true);
    }
    for(const warning of assignment.warnings)pluggyImportWarning(group,warning);
    for(const descriptor of assignment.bills)if(!group._bills.includes(descriptor))group._bills.push(descriptor);
    const normalized=pluggyImportRow(transaction,account);
    for(const problem of normalized.problems)pluggyImportWarning(group,problem,true);
    for(const warning of normalized.warnings)pluggyImportWarning(group,warning);
    if(!normalized.row)continue;
    const seen=seenRows.get(normalized.row.importId);
    if(seen){
     if(seen.key===group.key&&JSON.stringify(seen.row)===JSON.stringify(normalized.row))continue;
     pluggyImportWarning(group,'Há transações conflitantes com o mesmo identificador. Atualize a conexão antes de importar.',true);
     pluggyImportWarning(seen.group,'Há transações conflitantes com o mesmo identificador. Atualize a conexão antes de importar.',true);
     continue;
    }
    seenRows.set(normalized.row.importId,{key:group.key,row:normalized.row,group});
    group.transactions.push(normalized.row);if(normalized.pending)group.pendingCount++;
   }
   for(const group of buckets.values()){
    // Invalid groups with attempted transactions remain visible as rejected previews.
    if(!group.transactions.length&&!group.rejected)continue;
    const closings=[...new Set(group._bills.map(bill=>bill.closing).filter(Boolean))];
    if(closings.length===1)group.closing=closings[0];
    else pluggyImportWarning(group,closings.length>1?'A instituição retornou fechamentos divergentes para a mesma fatura. Confirme o período.':'O banco não informou o fechamento desta fatura. Confirme o período manualmente.');
    if(group._bills.some(bill=>bill.currency&&bill.currency!=='BRL'))pluggyImportWarning(group,'A moeda da fatura não é BRL.',true);
    const dates=group.transactions.map(row=>row.date).sort();
    const previousClosings=group.closing?bills.map(bill=>bill.closing).filter(date=>date&&date<group.closing).sort():[];
    group.start=previousClosings.length?addDays(previousClosings.at(-1),1):dates[0]||null;
    if(!previousClosings.length&&group.start)pluggyImportWarning(group,'O início foi sugerido pela primeira transação; confirme o período.');
    if(!group.start||!group.closing||group.start>group.closing||dayDiff(group.start,group.closing)>90)pluggyImportWarning(group,'O período precisa ser confirmado; os lançamentos foram mantidos integralmente.');
    if(group.dueDate&&group.closing&&group.closing>group.dueDate)pluggyImportWarning(group,'O fechamento informado é posterior ao vencimento. Confirme as datas.');
    if(group.transactions.length>10000)pluggyImportWarning(group,'A fatura excede o limite de 10 mil lançamentos.',true);
    const totals=group._bills.filter(bill=>bill.currency==='BRL'&&Number.isFinite(bill.raw?.totalAmount)).map(bill=>cents(bill.raw.totalAmount));
    if(totals.length){
     const uniqueTotals=[...new Set(totals)];
     const transactionTotal=group.transactions.reduce((sum,row)=>sum+(kind(row)==='payment'?0:cents(row.amount)),0);
     if(uniqueTotals.length>1||Math.abs(uniqueTotals[0]-transactionTotal)>1)pluggyImportWarning(group,'Os lançamentos não conferem com o total informado da fatura. Revise antes de importar.');
    }
    delete group._bills;groups.push(group);
   }
  }
 }
 return groups.sort((a,b)=>a.accountId.localeCompare(b.accountId)||(a.dueDate||a.forecastMonth||'9999').localeCompare(b.dueDate||b.forecastMonth||'9999')||a.key.localeCompare(b.key));
}

function pluggyImportExactKeys(row){
 if(!row||typeof row.title!=='string'||!Number.isFinite(row.amount))return [];
 return [...new Set([row.csvDate,row.date].filter(validDate))].map(date=>[date,row.title.trim().toLowerCase(),cents(row.amount)].join('|'));
}
export function pluggyImportEditedFields(row){
 if(!row||typeof row.title!=='string')return [];
 const fields=[];
 if(row.excludeFromGoal===true)fields.push('excludeFromGoal');
 // Exported CSVs contain an empty description cell for ordinary purchases.
 // An absent purchase cannot lose a note when that note has no content.
 if(typeof row.description==='string'&&row.description.trim())fields.push('description');
 if(validDate(row.csvDate)&&row.csvDate!==row.date)fields.push('date');
 const category=suggest(row.title);
 if(typeof row.category==='string'&&row.category!==category)fields.push('category');
 if(typeof row.essential==='boolean'&&row.essential!==essentialSuggestion(row.title,row.category||category))fields.push('essential');
 return fields;
}
function pluggyImportNormalizedKeys(row){
 if(!row||typeof row.title!=='string'||!Number.isFinite(row.amount))return [];
 const title=row.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 if(!title)return [];
 // Keep numeric boundaries: installment 1/2 must never become installment 12.
 const numbers=JSON.stringify(row.title.match(/\p{N}+/gu)||[]);
 return [...new Set([row.csvDate,row.date].filter(validDate))].map(date=>[date,title,numbers,cents(row.amount)].join('|'));
}
export function pluggyImportMatchRows(incoming,oldRows){
 const available=new Set(oldRows.map((_,index)=>index)),matches=new Array(incoming.length).fill(null),byId=new Map();
 let matchedById=0,matchedExact=0,matchedNormalized=0;
 for(const [index,row] of oldRows.entries())if(pluggyImportId(row.importId)){if(!byId.has(row.importId))byId.set(row.importId,[]);byId.get(row.importId).push(index)}
 // Reserve ID matches first, so a fallback match cannot steal another row's edits.
 incoming.forEach((row,index)=>{const pool=byId.get(row.importId);const oldIndex=pool?.find(candidate=>available.has(candidate));if(oldIndex!==undefined){matches[index]=oldIndex;available.delete(oldIndex);matchedById++}});
 const byExact=new Map();
 for(const index of available)for(const key of pluggyImportExactKeys(oldRows[index])){if(!byExact.has(key))byExact.set(key,[]);byExact.get(key).push(index)}
 incoming.forEach((row,index)=>{if(matches[index]!==null)return;for(const key of pluggyImportExactKeys(row)){const oldIndex=byExact.get(key)?.find(candidate=>available.has(candidate));if(oldIndex!==undefined){matches[index]=oldIndex;available.delete(oldIndex);matchedExact++;break}}});
 // Cosmetic title differences are accepted only for a unique pair in both
 // directions, on the same day and amount. Never infer a new stable identity.
 const normalizedIndex=(rows,indices)=>{
  const indexed=new Map();
  for(const index of indices)for(const key of pluggyImportNormalizedKeys(rows[index])){
   let bucket=indexed.get(key);if(!bucket){bucket={all:new Set(),withoutId:new Set(),byId:new Map()};indexed.set(key,bucket)}
   const id=pluggyImportId(rows[index].importId);bucket.all.add(index);
   if(!id)bucket.withoutId.add(index);
   else{if(!bucket.byId.has(id))bucket.byId.set(id,new Set());bucket.byId.get(id).add(index)}
  }
  return indexed;
 };
 const candidates=(row,indexed)=>{
  const found=new Set(),id=pluggyImportId(row.importId);
  for(const key of pluggyImportNormalizedKeys(row)){
   const bucket=indexed.get(key);if(!bucket)continue;
   const pools=id?[bucket.withoutId,bucket.byId.get(id)]:[bucket.all];
   for(const pool of pools)for(const index of pool||[]){found.add(index);if(found.size===2)return found}
  }
  return found;
 };
 const unmatchedIncoming=incoming.map((_,index)=>index).filter(index=>matches[index]===null);
 const oldIndexByKey=normalizedIndex(oldRows,available),incomingIndexByKey=normalizedIndex(incoming,unmatchedIncoming);
 // Both indexes describe the same frozen candidate graph. Saturating at two is
 // enough to reject ambiguity without materializing a quadratic duplicate graph.
 for(const index of unmatchedIncoming){
  const oldCandidates=candidates(incoming[index],oldIndexByKey);if(oldCandidates.size!==1)continue;
  const oldIndex=oldCandidates.values().next().value,reverseCandidates=candidates(oldRows[oldIndex],incomingIndexByKey);
  if(reverseCandidates.size!==1||!reverseCandidates.has(index))continue;
  matches[index]=oldIndex;available.delete(oldIndex);matchedNormalized++;
 }
 return {matches,unmatchedOldIndices:[...available],matchedById,matchedExact,matchedNormalized};
}
export function reconcilePluggyRows(incoming,oldRows){
 const {matches,unmatchedOldIndices}=pluggyImportMatchRows(incoming,oldRows);
 const transactions=incoming.map((row,index)=>{
  const old=matches[index]===null?null:oldRows[matches[index]];
  if(!old)return {...row};
  return {...row,...(validDate(old.csvDate)?{date:old.date,csvDate:old.csvDate}:{}),...(old.description!==undefined?{description:old.description}:{}),...(typeof old.excludeFromGoal==='boolean'?{excludeFromGoal:old.excludeFromGoal}:{}),category:categories.includes(old.category)?old.category:row.category,essential:typeof old.essential==='boolean'?old.essential:row.essential};
 });
 return {transactions,unmatchedEditedCount:unmatchedOldIndices.filter(index=>pluggyImportEditedFields(oldRows[index]).length).length};
}
