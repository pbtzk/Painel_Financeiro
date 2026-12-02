import {analyze,addDays,cents,moneyValue,validDate,dayDiff,todayBR,kind} from './finance.js';
import {estimateSpending} from './projection.js';

// A calendar is a disposable plan, not another source of statement membership.
export function spendingCalendar(statement,settings,today=todayBR()){
 if(!statement?.confirmed||!validDate(statement.start)||!validDate(statement.closing)||!validDate(statement.asOf)||!validDate(today)||statement.closing<statement.start||dayDiff(statement.start,statement.closing)>90||today<statement.start||!Array.isArray(statement.transactions))return null;
 const calendarGoal=statement.goal??settings?.goal;
 const calendarReserved=statement.reserved??0;
 if(!Number.isFinite(calendarGoal)||calendarGoal<=0||!Number.isFinite(calendarReserved)||calendarReserved<0||!Number.isFinite(settings?.essentialDaily)||settings.essentialDaily<0)return null;
 if(!statement.transactions.every(transaction=>transaction&&validDate(transaction.date)&&typeof transaction.title==='string'&&Number.isFinite(transaction.amount)))return null;
 const analysis=analyze(statement,settings,today);
 const projection=estimateSpending(statement,today)?.goalProjected??analysis.projection;
 const referenceDays=dayDiff(statement.start,statement.closing)+1;
 const goalCents=cents(calendarGoal),reservedCents=cents(calendarReserved),totalCents=cents(analysis.goalTotal);
 const remainingCents=goalCents-totalCents-reservedCents;
 const baselineCents=Math.max(0,Math.floor((goalCents-reservedCents)/referenceDays));
 const coveredThrough=statement.asOf<today?statement.asOf:today;
 const bankData=Boolean(statement.pluggy)||(typeof statement.source==='string'&&statement.source.toLowerCase()==='pluggy');
 const ledgerByDay=new Map();let outsideCycleCents=0,outsideCycleCount=0,latestTransactionDate=null;
 for(const transaction of statement.transactions){
  if(kind(transaction)==='payment')continue;
  if(transaction.date<=today&&(!latestTransactionDate||transaction.date>latestTransactionDate))latestTransactionDate=transaction.date;
  const value=cents(transaction.amount);
  if(transaction.date<statement.start||transaction.date>statement.closing){outsideCycleCents+=value;outsideCycleCount++}
  let day=ledgerByDay.get(transaction.date);if(!day){day={spentCents:0,excludedCents:0,essentialCents:0,transactionCount:0};ledgerByDay.set(transaction.date,day)}
  day.transactionCount++;
  if(transaction.excludeFromGoal===true){day.excludedCents+=value;continue}
  day.spentCents+=value;
  if(kind(transaction)==='expense'&&transaction.essential===true&&['Mercado','Alimentação'].includes(transaction.category))day.essentialCents+=value;
 }
 const days=Array.from({length:referenceDays},(_,index)=>{
  const date=addDays(statement.start,index),ledger=ledgerByDay.get(date);
  const phase=date<today?'past':date===today?'today':'future',transactionCount=ledger?.transactionCount||0,covered=date<=coveredThrough;
  // A bank snapshot timestamp is not proof that all purchases on an empty day arrived.
  const recordStatus=transactionCount>0?'received':phase==='future'?'future':bankData?'not_received':covered?'covered':'not_updated';
  return {date,spent:moneyValue(ledger?.spentCents||0),excludedSpent:moneyValue(ledger?.excludedCents||0),actualSpent:moneyValue((ledger?.spentCents||0)+(ledger?.excludedCents||0)),essentialSpent:moneyValue(ledger?.essentialCents||0),transactionCount,available:null,limit:null,covered,phase,recordStatus};
 });
 const closed=analysis.state==='closed';
 const daysLeft=closed?0:Math.max(1,dayDiff(today,statement.closing)+1);
 const mode=closed?'closed':totalCents>=goalCents?'essential':remainingCents<=0?'committed':projection>calendarGoal?'recovery':'target';
 let plannedCents=0;
 if(!closed){
  const remainingDays=days.filter(day=>day.phase!=='past');
  if(mode==='target'||mode==='recovery'){
   const remainingBudget=Math.max(0,remainingCents),spentToday=Math.max(0,ledgerByDay.get(today)?.spentCents||0);
   const capToday=daysLeft===1?spentToday+remainingBudget:Math.floor((remainingBudget+spentToday)/daysLeft);
   const availableToday=daysLeft===1?remainingBudget:Math.max(0,Math.min(remainingBudget,capToday-spentToday));
   const futureCount=daysLeft-1,remainderBudget=remainingBudget-availableToday;
   const futureShare=futureCount?Math.floor(remainderBudget/futureCount):0;
   const extraCentDays=futureCount?remainderBudget%futureCount:0;
   remainingDays.forEach((day,index)=>{
    const allowance=index===0?availableToday:futureShare+(index<=extraCentDays?1:0);
    day.available=moneyValue(allowance);
    day.limit=moneyValue(index===0?capToday:allowance+Math.max(0,cents(day.spent)));
    plannedCents+=allowance;
   });
  }else if(mode==='committed'){
   for(const day of remainingDays){day.available=0;day.limit=0}
  }else{
   const hitDate=analysis.hitDate||today;
   const hitFraction=Math.min(1,Math.max(.25,(dayDiff(statement.start,hitDate)+1)/referenceDays));
   for(const day of remainingDays){
    let cap,allowance;
    if(day.phase==='today'){
     cap=cents(analysis.essentialCap);
     allowance=cents(analysis.availableToday);
    }else{
     const overage=Math.min(1,goalCents/Math.max(goalCents,totalCents+reservedCents+plannedCents));
     cap=Math.floor(settings.essentialDaily*hitFraction*overage*100);
     allowance=Math.max(0,cap-cents(day.essentialSpent));
    }
    day.limit=moneyValue(cap);day.available=moneyValue(allowance);plannedCents+=allowance;
   }
  }
 }
 return {
  state:analysis.state,mode,goal:moneyValue(goalCents),total:moneyValue(totalCents),actualTotal:analysis.total,excludedTotal:analysis.excludedTotal,reserved:moneyValue(reservedCents),remaining:moneyValue(remainingCents),daysLeft,
  baselineDaily:moneyValue(baselineCents),finalAtPlan:moneyValue(closed?totalCents:totalCents+reservedCents+plannedCents),plannedNewSpending:moneyValue(plannedCents),
  projectionWithoutAdjustment:closed?moneyValue(totalCents):projection,
  stale:analysis.stale,asOf:statement.asOf,bankData,latestTransactionDate,
  outsideCycleSpent:moneyValue(outsideCycleCents),outsideCycleCount,days
 };
}
