import {validMonth} from './monthly.js';

export function validateRecurrence(rule){
 // The generated occurrence ID adds a prefix and YYYY-MM, keeping it below 80 characters.
 if(!rule||typeof rule.id!=='string'||!/^[-a-zA-Z0-9_]{1,60}$/.test(rule.id)||!Array.isArray(rule.changes)||rule.changes.length<1||rule.changes.length>240)return false;
 let previous='';
 for(const change of rule.changes){
  if(!change||!validMonth(change.month)||change.month<=previous||typeof change.title!=='string'||!change.title.trim()||change.title.length>120)return false;
  if(typeof change.amount!=='number'||!Number.isFinite(change.amount)||change.amount<0||change.amount>1e9||Math.abs(change.amount*100-Math.round(change.amount*100))>=.001)return false;
  if(!Number.isInteger(change.day)||change.day<1||change.day>31||typeof change.enabled!=='boolean')return false;
  previous=change.month;
 }
 return true;
}

export function effectiveRecurrence(rule,month){
 if(!validMonth(month)||!validateRecurrence(rule))return null;
 let effective=null;
 for(const change of rule.changes){if(change.month>month)break;effective=change}
 return effective?{...effective}:null;
}

export function nextMonth(month){
 if(!validMonth(month))throw new RangeError('Mês inválido.');
 let [year,index]=month.split('-').map(Number);if(index===12){year++;index=1}else index++;
 const next=String(year).padStart(4,'0')+'-'+String(index).padStart(2,'0');
 if(!validMonth(next))throw new RangeError('O próximo mês está fora do período suportado.');
 return next;
}

export function recurrenceDate(month,day){
 if(!validMonth(month)||!Number.isInteger(day)||day<1||day>31)throw new RangeError('Mês ou dia de vencimento inválido.');
 const [year,index]=month.split('-').map(Number),lastDay=new Date(Date.UTC(year,index,0,12)).getUTCDate();
 return month+'-'+String(Math.min(day,lastDay)).padStart(2,'0');
}

export function setRecurrenceChange(rule,change){
 if(!rule||!Array.isArray(rule.changes)||!validMonth(change?.month))throw new TypeError('Recorrência inválida.');
 const result={...rule,changes:[...rule.changes.filter(item=>item.month<change.month).map(item=>({...item})),{...change}]};
 if(!validateRecurrence(result))throw new TypeError('Recorrência inválida.');
 return result;
}

export function resolveRecurringMonth(rawMonth,rules=[]){
 if(!rawMonth||!validMonth(rawMonth.month)||!Array.isArray(rawMonth.bills))throw new TypeError('Mês inválido.');
 const resolved=structuredClone(rawMonth),overrides=new Set(resolved.bills.filter(bill=>bill.recurrenceId).map(bill=>bill.recurrenceId)),ids=new Set(resolved.bills.map(bill=>bill.id));
 for(const rule of rules){
  if(overrides.has(rule?.id))continue;
  const change=effectiveRecurrence(rule,rawMonth.month);if(!change?.enabled)continue;
  const occurrenceId='rec-'+rule.id+'-'+rawMonth.month;
  if(ids.has(occurrenceId))continue;
  resolved.bills.push({id:occurrenceId,title:change.title,amount:change.amount,dueDate:recurrenceDate(rawMonth.month,change.day),paid:false,archived:false,statementId:null,recurring:true,recurrenceId:rule.id,recurrenceDay:change.day});
  overrides.add(rule.id);ids.add(occurrenceId);
 }
 return resolved;
}
