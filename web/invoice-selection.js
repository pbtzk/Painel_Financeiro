import {status,todayBR,validDate} from './finance.js';
import {statementBudgetMonth,validMonth} from './monthly.js';

// Overview choices are references to complete invoices; no transactions are merged or filtered.
export function currentInvoiceChoices(statements,month,today=todayBR(),preferredId=null,{includeArchived=false}={}){
 if(!validMonth(month)||!Array.isArray(statements))return [];
 const normalizeCard=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
 const isBank=statement=>!!statement.pluggy||String(statement.source||'').trim().toLocaleLowerCase('pt-BR')==='pluggy';
 const eligible=statement=>{
  if(!statement||statement.archived&&(!includeArchived||statement.id!==preferredId))return false;
  const referenceMonth=statementBudgetMonth(statement);
  return referenceMonth===month||referenceMonth===null&&statement.confirmed===false&&!isBank(statement);
 };
 const rank=statement=>statement.confirmed&&validDate(statement.start)&&validDate(statement.closing)&&status(statement,today)==='open'?2:statement.confirmed===false&&statementBudgetMonth(statement)===month?1:0;
 const referenceDate=statement=>validDate(statement.closing)?statement.closing:validDate(statement.asOf)?statement.asOf:'';
 const better=(candidate,current)=>{
  if(candidate.id===preferredId)return true;
  if(current.id===preferredId)return false;
  const priority=rank(candidate)-rank(current);if(priority)return priority>0;
  const reference=referenceDate(candidate).localeCompare(referenceDate(current));if(reference)return reference>0;
  const snapshot=(validDate(candidate.asOf)?candidate.asOf:'').localeCompare(validDate(current.asOf)?current.asOf:'');if(snapshot)return snapshot>0;
  const updated=String(candidate.updatedAt||'').localeCompare(String(current.updatedAt||''));return updated>0;
 };
 const selected=new Map();
 for(const statement of statements){
  if(!eligible(statement))continue;
  const account=typeof statement.pluggy?.accountId==='string'?statement.pluggy.accountId.trim():'';
  // Malformed bank rows without account metadata must not collapse into a CSV or another bank.
  const group=account?'bank:'+account:isBank(statement)?'bank-record:'+statement.id:'csv:'+normalizeCard(statement.card);
  const previous=selected.get(group);if(!previous||better(statement,previous))selected.set(group,statement);
 }
 return [...selected.values()];
}
