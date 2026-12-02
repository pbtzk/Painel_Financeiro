import {validDate,categories,dayDiff} from './finance.js';
export const limits={statements:200,transactions:10000,bytes:1800000,accountBytes:10000000};
const amount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1e9;
export function validateSettings(s){return s&&amount(s.goal)&&s.goal>0&&amount(s.essentialDaily)&&s.essentialDaily<=10000}
export function validatePluggyMetadata(value){
 const id=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),key=s=>typeof s==='string'&&s.length>0&&s.length<=300;
 return value&&id(value.accountId)&&id(value.itemId)&&key(value.groupKey)&&(value.dueDate==null||validDate(value.dueDate))&&(value.forecastMonth==null||/^\d{4}-(0[1-9]|1[0-2])$/.test(value.forecastMonth))&&(value.billId==null||key(value.billId))&&(value.aliases===undefined||Array.isArray(value.aliases)&&value.aliases.length<=20&&value.aliases.every(key));
}
export function validateStatement(s){
 if(!s||typeof s.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(s.id))return false;
 if(typeof s.name!=='string'||s.name.length>200||typeof s.card!=='string'||!s.card.trim()||s.card.length>80||typeof s.source!=='string'||s.source.length>250)return false;
 if(!validDate(s.start)||!validDate(s.asOf)||typeof s.confirmed!=='boolean'||typeof s.archived!=='boolean')return false;
 if(s.goal!==null&&(!amount(s.goal)||s.goal<=0))return false;
 if(!amount(s.reserved))return false;
 if(s.pluggy!==undefined&&!validatePluggyMetadata(s.pluggy))return false;
 if(s.confirmed&&(!validDate(s.closing)||s.closing<s.start||dayDiff(s.start,s.closing)>90))return false;
 if(!s.confirmed&&s.closing!==null&&!validDate(s.closing))return false;
 if(!Array.isArray(s.transactions)||s.transactions.length>limits.transactions||s.transactions.length===0)return false;
 return s.transactions.every(t=>t&&validDate(t.date)&&(t.csvDate===undefined||validDate(t.csvDate))&&(t.importId===undefined||typeof t.importId==='string'&&t.importId.length>0&&t.importId.length<=300)&&typeof t.title==='string'&&t.title.length>0&&t.title.length<=500&&(t.description===undefined||(typeof t.description==='string'&&t.description.length<=1000))&&(t.excludeFromGoal===undefined||typeof t.excludeFromGoal==='boolean')&&typeof t.amount==='number'&&Number.isFinite(t.amount)&&Math.abs(t.amount)<=1e9&&categories.includes(t.category)&&typeof t.essential==='boolean');
}
