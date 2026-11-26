import {net,status,todayBR,validDate} from './finance.js';

const bankSummaryMonth=value=>typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
function bankSummaryReference(statement){
 const metadata=statement.pluggy;
 if(validDate(metadata.dueDate))return metadata.dueDate.slice(0,7);
 if(bankSummaryMonth(metadata.forecastMonth))return metadata.forecastMonth;
 return statement.confirmed&&validDate(statement.closing)?statement.closing.slice(0,7):null;
}
function bankSummaryFreshness(a,b){return (b.asOf||'').localeCompare(a.asOf||'')||(b.updatedAt||'').localeCompare(a.updatedAt||'')||a.id.localeCompare(b.id)}

// One recorded invoice per connected card. This never combines billing cycles.
export function connectedCardSummaries(statements,today=todayBR()){
 if(!validDate(today))throw Error('Data de referência inválida.');
 const currentMonth=today.slice(0,7),nextMonth=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),1,12)).toISOString().slice(0,7),accounts=new Map();
 for(const statement of statements){
  const accountId=typeof statement?.pluggy?.accountId==='string'?statement.pluggy.accountId.trim().toLowerCase():'';
  if(!accountId||statement.archived||!Array.isArray(statement.transactions))continue;
  if(!accounts.has(accountId))accounts.set(accountId,[]);
  accounts.get(accountId).push(statement);
 }
 const summaries=[];
 for(const [accountId,invoices] of accounts){
  const open=invoices.filter(s=>status(s,today)==='open').sort((a,b)=>a.closing.localeCompare(b.closing)||bankSummaryFreshness(a,b));
  const upcoming=invoices.filter(s=>!s.confirmed&&bankSummaryReference(s)>=currentMonth&&bankSummaryReference(s)<=nextMonth).sort((a,b)=>bankSummaryReference(a).localeCompare(bankSummaryReference(b))||bankSummaryFreshness(a,b));
  const closed=invoices.filter(s=>status(s,today)==='closed').sort((a,b)=>b.closing.localeCompare(a.closing)||bankSummaryFreshness(a,b));
  // A distant installment forecast must not displace the latest received invoice.
  const future=invoices.filter(s=>status(s,today)==='future'||!s.confirmed&&bankSummaryReference(s)>nextMonth).sort((a,b)=>(bankSummaryReference(a)||a.start).localeCompare(bankSummaryReference(b)||b.start)||bankSummaryFreshness(a,b));
  const statement=open[0]||upcoming[0]||closed[0]||future[0]||[...invoices].sort(bankSummaryFreshness)[0];
  const phase=status(statement,today),distantForecast=!statement.confirmed&&bankSummaryReference(statement)>nextMonth;
  const state=distantForecast?'future':phase;
  const label=phase==='open'?'Fatura aberta':upcoming.includes(statement)?'Parcial · confirmar datas':phase==='closed'?'Última fatura recebida':state==='future'?(statement.confirmed?'Fatura futura':'Previsão futura'):'Última fatura recebida';
  summaries.push({accountId,statementId:statement.id,card:statement.card,total:net(statement.transactions),confirmed:statement.confirmed,asOf:statement.asOf,referenceMonth:bankSummaryReference(statement),state,label});
 }
 return summaries.sort((a,b)=>a.card.localeCompare(b.card,'pt-BR')||a.accountId.localeCompare(b.accountId));
}
