import {categories,kind,cents,moneyValue,validDate,dayDiff,todayBR,status} from './finance.js';

// The statement's CSV determines membership; dates only determine the observation horizon.
export function estimateSpending(statement,today=todayBR()){
 if(!statement?.confirmed||!validDate(statement.start)||!validDate(statement.closing)||!validDate(statement.asOf)||!validDate(today)||statement.closing<statement.start||!Array.isArray(statement.transactions))return null;
 const statementState=status(statement,today);
 if(statementState==='future')return null;
 const cycleLength=dayDiff(statement.start,statement.closing)+1;
 let observedThrough=statement.asOf;
 if(observedThrough>today)observedThrough=today;
 if(observedThrough>statement.closing)observedThrough=statement.closing;
 if(observedThrough<statement.start)observedThrough=statement.start;
 const elapsedDays=Math.max(1,dayDiff(statement.start,observedThrough)+1);
 const remainingDays=statementState==='closed'?0:Math.max(0,dayDiff(observedThrough,statement.closing));
 const categoryAmounts=new Map();
 for(const transaction of statement.transactions){
  if(kind(transaction)==='payment')continue;
  const category=categories.includes(transaction.category)?transaction.category:'Outros';
  if(!categoryAmounts.has(category))categoryAmounts.set(category,{goalCents:0,excludedCents:0});
  const amount=categoryAmounts.get(category);
  if(transaction.excludeFromGoal===true)amount.excludedCents+=cents(transaction.amount);
  else amount.goalCents+=cents(transaction.amount);
 }
 let actualCents=0,categoryProjectedCents=0,goalActualCents=0,goalProjectedCents=0,excludedCents=0;
 const rows=[...categoryAmounts].map(([category,amount])=>{
  const projectedGoalCents=amount.goalCents+Math.round(Math.max(0,amount.goalCents/elapsedDays)*remainingDays);
  // One-off exclusions remain payable, but never become a recurring daily pace.
  const amountCents=amount.goalCents+amount.excludedCents,projectedCents=projectedGoalCents+amount.excludedCents;
  actualCents+=amountCents;categoryProjectedCents+=projectedCents;goalActualCents+=amount.goalCents;goalProjectedCents+=projectedGoalCents;excludedCents+=amount.excludedCents;
  return {category,actual:moneyValue(amountCents),daily:moneyValue(Math.round(amount.goalCents/elapsedDays)),projected:moneyValue(projectedCents),goalActual:moneyValue(amount.goalCents),goalProjected:moneyValue(projectedGoalCents),excludedTotal:moneyValue(amount.excludedCents)};
 }).sort((a,b)=>b.projected-a.projected||a.category.localeCompare(b.category,'pt-BR'));
 const reservedCents=statementState==='closed'?0:cents(statement.reserved||0);
 return {
  state:statementState,asOf:observedThrough,elapsedDays,remainingDays,cycleDays:cycleLength,
  lowConfidence:statementState==='open'&&elapsedDays<7,
  stale:statementState==='open'&&statement.asOf<today,
  actual:moneyValue(actualCents),reserved:moneyValue(reservedCents),projected:moneyValue(categoryProjectedCents+reservedCents),
  goalActual:moneyValue(goalActualCents),goalProjected:moneyValue(goalProjectedCents+reservedCents),excludedTotal:moneyValue(excludedCents),rows
 };
}
