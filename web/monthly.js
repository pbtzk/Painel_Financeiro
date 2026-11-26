import {cents,moneyValue,net,validDate} from './finance.js';
export const validMonth=m=>typeof m==='string'&&/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(m);
const id=s=>typeof s==='string'&&/^[-a-zA-Z0-9_]{1,80}$/.test(s);
const monthlyAmount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1e9&&Math.abs(n*100-Math.round(n*100))<.001;
export function validateMonth(m){
 if(!m||!validMonth(m.month)||(m.salary!==null&&!monthlyAmount(m.salary)))return false;
 if(m.cardGoal!==undefined&&m.cardGoal!==null&&(!monthlyAmount(m.cardGoal)||m.cardGoal<=0))return false;
 if(m.salaryDate!==null&&(!validDate(m.salaryDate)||m.salaryDate.slice(0,7)!==m.month))return false;
 if(!['auto','manual'].includes(m.selectionMode)||!Array.isArray(m.statementIds)||m.statementIds.length>200||!m.statementIds.every(id)||new Set(m.statementIds).size!==m.statementIds.length)return false;
 if(!Array.isArray(m.bills)||m.bills.length>200||new Set(m.bills.map(b=>b?.id)).size!==m.bills.length)return false;
 const recurrenceIds=m.bills.filter(b=>b?.recurrenceId).map(b=>b.recurrenceId);if(new Set(recurrenceIds).size!==recurrenceIds.length)return false;
 return m.bills.every(b=>b&&id(b.id)&&typeof b.title==='string'&&b.title.trim().length>0&&b.title.length<=120&&monthlyAmount(b.amount)&&(b.dueDate===null||(validDate(b.dueDate)&&b.dueDate.slice(0,7)===m.month))&&typeof b.paid==='boolean'&&typeof b.archived==='boolean'&&(b.statementId===null||id(b.statementId))&&(b.recurring===undefined||typeof b.recurring==='boolean')&&(b.recurrenceId===undefined||b.recurrenceId===null||id(b.recurrenceId))&&(b.recurrenceDay===undefined||b.recurrenceDay===null||(Number.isInteger(b.recurrenceDay)&&b.recurrenceDay>=1&&b.recurrenceDay<=31))&&(!b.recurring||(!!b.recurrenceId&&b.dueDate!==null&&Number.isInteger(b.recurrenceDay))));
}
export function newMonth(month){return {month,salary:null,salaryDate:null,cardGoal:null,selectionMode:'auto',statementIds:[],bills:[],version:0}}
// Bank metadata identifies the payment month even before a cycle is confirmed.
// A real due date takes precedence over its forecast; CSVs retain their closing month.
export function statementBudgetMonth(statement){
 const bank=statement?.pluggy;
 if(bank&&validDate(bank.dueDate)&&validMonth(bank.dueDate.slice(0,7)))return bank.dueDate.slice(0,7);
 if(bank&&validMonth(bank.forecastMonth))return bank.forecastMonth;
 return statement?.confirmed&&validDate(statement.closing)&&validMonth(statement.closing.slice(0,7))?statement.closing.slice(0,7):null;
}
export function monthStatements(month,statements){
 if(month.selectionMode==='manual')return statements.filter(s=>month.statementIds.includes(s.id));
 return statements.filter(s=>!s.archived&&statementBudgetMonth(s)===month.month);
}
export function monthlySummary(month,statements,statementValues=new Map()){
 const selected=monthStatements(month,statements),ids=new Set(selected.map(s=>s.id));
 const bills=month.bills.filter(b=>!b.archived),extras=bills.filter(b=>!b.statementId||!ids.has(b.statementId));
 const extraCents=extras.reduce((sum,b)=>sum+cents(b.amount),0),cardCents=selected.reduce((sum,s)=>sum+cents(statementValues.has(s.id)?statementValues.get(s.id):net(s.transactions)),0);
 return {salary:month.salary,extras:moneyValue(extraCents),cards:moneyValue(cardCents),balance:month.salary===null?null:moneyValue(cents(month.salary)-extraCents-cardCents),unpaid:moneyValue(extras.filter(b=>!b.paid).reduce((sum,b)=>sum+cents(b.amount),0)),includedCount:bills.length-extras.length,selectedIds:[...ids],selected,billCount:bills.length};
}
