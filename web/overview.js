import {cents,moneyValue,net,goalNet,validDate,dayDiff,todayBR,status,defaultSettings} from './finance.js';
import {statementBudgetMonth,validMonth} from './monthly.js';
import {estimateSpending} from './projection.js';
import {spendingCalendar} from './calendar.js';

function overviewInvoiceState(statement,today){
 if(!statement.confirmed)return 'unconfirmed';
 if(!validDate(statement.start)||!validDate(statement.closing)||!validDate(statement.asOf)||statement.closing<statement.start||dayDiff(statement.start,statement.closing)>90||statement.asOf>today)return 'invalid';
 return status(statement,today);
}
function overviewAccountKey(statement){
 return statement.pluggy?.accountId?'account:'+statement.pluggy.accountId:'card:'+String(statement.card||'Cartão').trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
}


function overviewKnownAccounts(statements){
 const accounts=new Map();
 for(const statement of statements){
  if(!statement||statement.archived||typeof statement.pluggy?.accountId!=='string'||!statement.pluggy.accountId)continue;
  const key='account:'+statement.pluggy.accountId;
  const asOf=validDate(statement.asOf)?statement.asOf:'';
  const reference=statementBudgetMonth(statement)||'';
  const closing=validDate(statement.closing)?statement.closing:'';
  const order=[asOf,reference,closing,typeof statement.updatedAt==='string'?statement.updatedAt:''].join('|');
  if(!accounts.has(key)||order>accounts.get(key).order)accounts.set(key,{key,accountId:statement.pluggy.accountId,card:String(statement.card||'Cartão'),asOf:asOf||null,referenceMonth:reference||null,statementId:statement.id,order});
 }
 return accounts;
}

// This overview always includes every active invoice in the payment/reference month.
// The salary module's manual invoice selection never limits this independent total.
export function monthlyCardOverview(statements,monthRecord,today=todayBR(),settings=defaultSettings){
 if(!Array.isArray(statements)||!validMonth(monthRecord?.month)||!validDate(today))return null;
 const selected=statements.filter(statement=>statement&&!statement.archived&&statementBudgetMonth(statement)===monthRecord.month);
 const rows=selected.map(statement=>{
  const state=overviewInvoiceState(statement,today),actual=net(statement.transactions),goalActual=goalNet(statement.transactions);
  const excludedTotal=moneyValue(cents(actual)-cents(goalActual));
  const estimate=state==='open'?estimateSpending(statement,today):null;
  const projected=estimate?.projected??actual,goalProjected=estimate?.goalProjected??goalActual,reserved=state==='open'?moneyValue(cents(statement.reserved||0)):0;
  return {
   id:statement.id,statementId:statement.id,accountId:statement.pluggy?.accountId||null,cardKey:overviewAccountKey(statement),card:statement.card,name:statement.name,
   referenceMonth:monthRecord.month,start:validDate(statement.start)?statement.start:null,closing:validDate(statement.closing)?statement.closing:null,asOf:validDate(statement.asOf)?statement.asOf:null,
   confirmed:statement.confirmed===true,state,actual,projected,goalActual,goalProjected,excludedTotal,reserved,estimated:!!estimate,complete:state==='closed'||state==='open'&&!!estimate,
   incomplete:state!=='closed'&&!(state==='open'&&estimate),lowConfidence:estimate?.lowConfidence||false,stale:estimate?.stale||false,
   projectionReason:state==='unconfirmed'?'unconfirmed_period':state==='future'?'future_period':state==='invalid'?'invalid_period':null
  };
 }).sort((a,b)=>a.card.localeCompare(b.card,'pt-BR')||(a.closing||'9999').localeCompare(b.closing||'9999')||a.id.localeCompare(b.id));
 const actualCents=rows.reduce((sum,row)=>sum+cents(row.actual),0),projectedCents=rows.reduce((sum,row)=>sum+cents(row.projected),0),reservedCents=rows.reduce((sum,row)=>sum+cents(row.reserved),0);
 const goalActualCents=rows.reduce((sum,row)=>sum+cents(row.goalActual),0),goalProjectedCents=rows.reduce((sum,row)=>sum+cents(row.goalProjected),0),excludedCents=rows.reduce((sum,row)=>sum+cents(row.excludedTotal),0);
 const storedGoalCents=typeof monthRecord.cardGoal==='number'&&Number.isFinite(monthRecord.cardGoal)&&monthRecord.cardGoal>0?cents(monthRecord.cardGoal):null;
 const goal=storedGoalCents!==null&&Number.isSafeInteger(storedGoalCents)&&storedGoalCents>0?moneyValue(storedGoalCents):null;
 const goalCents=goal===null?null:cents(goal);
 const cardsByKey=new Map();
 for(const row of rows){
  let card=cardsByKey.get(row.cardKey);
  if(!card){card={key:row.cardKey,accountId:row.accountId,card:row.card,missing:false,actual:0,projected:0,goalActual:0,goalProjected:0,excludedTotal:0,reserved:0,statementIds:[],invoiceCount:0,openCount:0,closedCount:0,futureCount:0,unconfirmedCount:0,invalidCount:0,incompleteCount:0,staleCount:0,rows:[]};cardsByKey.set(row.cardKey,card)}
  card.actual+=cents(row.actual);card.projected+=cents(row.projected);card.goalActual+=cents(row.goalActual);card.goalProjected+=cents(row.goalProjected);card.excludedTotal+=cents(row.excludedTotal);card.reserved+=cents(row.reserved);card.statementIds.push(row.id);card.invoiceCount++;card.rows.push({...row});
  if(row.state==='open')card.openCount++;if(row.state==='closed')card.closedCount++;if(row.state==='future')card.futureCount++;if(row.state==='unconfirmed')card.unconfirmedCount++;if(row.state==='invalid')card.invalidCount++;if(row.incomplete)card.incompleteCount++;if(row.stale)card.staleCount++;
 }
 const knownAccounts=overviewKnownAccounts(statements);
 for(const account of knownAccounts.values()){
  const existing=cardsByKey.get(account.key);
  if(existing){existing.card=account.card;continue}
  // An absent statement is unknown, not a zero-value financial record.
  cardsByKey.set(account.key,{key:account.key,accountId:account.accountId,card:account.card,missing:true,actual:null,projected:null,goalActual:null,goalProjected:null,excludedTotal:null,reserved:null,statementIds:[],invoiceCount:0,openCount:0,closedCount:0,futureCount:0,unconfirmedCount:0,invalidCount:0,incompleteCount:0,staleCount:0,rows:[],lastKnownAsOf:account.asOf,lastKnownMonth:account.referenceMonth,lastKnownStatementId:account.statementId});
 }
 const cards=[...cardsByKey.values()].map(card=>card.missing?{...card}:{...card,actual:moneyValue(card.actual),projected:moneyValue(card.projected),goalActual:moneyValue(card.goalActual),goalProjected:moneyValue(card.goalProjected),excludedTotal:moneyValue(card.excludedTotal),reserved:moneyValue(card.reserved)}).sort((a,b)=>Number(a.missing)-Number(b.missing)||b.actual-a.actual||a.card.localeCompare(b.card,'pt-BR'));
 const missingCardCount=cards.filter(card=>card.missing).length;
 const count=state=>rows.filter(row=>row.state===state).length;
 const incompleteCount=rows.filter(row=>row.incomplete).length,openCount=count('open'),closedCount=count('closed'),futureCount=count('future'),unconfirmedCount=count('unconfirmed'),invalidCount=count('invalid');
 const open=selected.filter(statement=>overviewInvoiceState(statement,today)==='open');
 const latestOpenClosing=open.map(statement=>statement.closing).sort().at(-1)||null;
 let daily=null,dailyReason=null;
 if(missingCardCount)dailyReason='missing_card_statements';
 else if(goal===null)dailyReason='goal_unset';
 else if(!rows.length)dailyReason='no_statements';
 else if(incompleteCount)dailyReason=unconfirmedCount?'unconfirmed_periods':futureCount?'future_periods':'invalid_periods';
 else if(!open.length)dailyReason='no_open_statements';
 else{
  const start=selected.map(statement=>statement.start).sort()[0],asOf=open.map(statement=>statement.asOf).sort()[0];
  if(dayDiff(start,latestOpenClosing)>90)dailyReason='aggregate_period_too_long';
  else{
   // One union of remaining dates is one shared budget, regardless of card count.
   // Recorded invoices consume the monthly goal but their future spend is never
   // extrapolated again: the visible pace projection is summed per invoice above.
   const aggregate={id:'monthly-overview',source:selected.some(statement=>statement.pluggy||String(statement.source).toLowerCase()==='pluggy')?'Pluggy':'Consolidado',start,closing:latestOpenClosing,asOf,confirmed:true,goal,reserved:moneyValue(reservedCents),transactions:selected.flatMap(statement=>statement.transactions)};
   daily=spendingCalendar(aggregate,settings,today);
   if(daily){
    daily.projectionWithoutAdjustment=moneyValue(goalProjectedCents);
    if(daily.mode==='target'||daily.mode==='recovery')daily.mode=goalProjectedCents>goalCents?'recovery':'target';
    for(const day of daily.days){
     day.eligibleStatementIds=day.phase==='past'?[]:open.filter(statement=>statement.start<=day.date&&statement.closing>=day.date).map(statement=>statement.id);
    }
   }
   else dailyReason='invalid_settings';
  }
 }
 return {
  month:monthRecord.month,goal,actual:moneyValue(actualCents),projected:moneyValue(projectedCents),goalActual:moneyValue(goalActualCents),goalProjected:moneyValue(goalProjectedCents),excludedTotal:moneyValue(excludedCents),reserved:moneyValue(reservedCents),
  remaining:goalCents===null?null:moneyValue(goalCents-goalActualCents-reservedCents),projectedRemaining:goalCents===null?null:moneyValue(goalCents-goalProjectedCents),
  progress:goalCents===null?null:Math.max(0,goalActualCents/goalCents*100),projectedProgress:goalCents===null?null:Math.max(0,goalProjectedCents/goalCents*100),
  statementIds:rows.map(row=>row.id),statementCount:rows.length,cardCount:cards.length,hasCards:cards.length>0,hasStatements:rows.length>0,missingCardCount,
  openCount,closedCount,futureCount,unconfirmedCount,invalidCount,incompleteCount,staleCount:rows.filter(row=>row.stale).length,lowConfidenceCount:rows.filter(row=>row.lowConfidence).length,
  estimatedCount:rows.filter(row=>row.estimated).length,projectionComplete:rows.length>0&&incompleteCount===0&&missingCardCount===0,projectedIncomplete:incompleteCount>0||missingCardCount>0,
  latestOpenClosing,rows,cards,daily,dailyReason
 };
}
