import {defaultSettings,todayBR,validDate} from './finance.js';
import {monthlyCardOverview} from './overview.js';

// A disposable display adapter. Its calendar is the overview's shared plan, never
// the sum of per-card allowances or a new financial record for persistence.
export function allCardsView(statements,monthRecord,today=todayBR(),settings=defaultSettings){
 const summary=monthlyCardOverview(statements,monthRecord,today,settings);
 if(!summary)return {summary:null,statement:null,plan:null,reason:'Não foi possível montar o consolidado. Confira o mês e a data de referência.',dailyToday:null,allClosed:false};
 const selectedIds=new Set(summary.statementIds);
 const selected=statements.filter(statement=>statement&&!statement.archived&&selectedIds.has(statement.id));
 const starts=summary.rows.map(row=>row.start).filter(validDate).sort();
 const closings=summary.rows.map(row=>row.closing).filter(validDate).sort();
 const snapshots=summary.rows.map(row=>row.asOf).filter(validDate).sort();
 const transactions=selected.flatMap(statement=>statement.transactions.map((transaction,index)=>{
  const copy=structuredClone(transaction);
  Object.defineProperties(copy,{
   sourceStatementId:{value:statement.id,enumerable:true},
   sourceTransactionIndex:{value:index,enumerable:true},
   sourceCard:{value:statement.card,enumerable:true}
  });
  return copy;
 }));
 const statement={
  id:'all-cards-'+summary.month,name:'Todos os cartões · '+summary.month,card:'Todos os cartões',
  source:selected.some(source=>source.pluggy||String(source.source||'').trim().toLowerCase()==='pluggy')?'Pluggy':'Consolidado',
  start:starts[0]||summary.month+'-01',closing:summary.latestOpenClosing||closings.at(-1)||null,asOf:snapshots[0]||null,
  confirmed:summary.hasStatements&&summary.rows.every(row=>row.confirmed&&row.state!=='invalid'),archived:false,
  goal:summary.goal,reserved:summary.reserved,transactions
 };
 const messages={
  goal_unset:'Defina uma meta mensal para calcular o limite compartilhado entre os cartões.',
  missing_card_statements:'Há cartões sem fatura recebida neste mês. Atualize os dados antes de calcular um limite para todos.',
  no_statements:'Nenhuma fatura recebida para o mês selecionado.',
  unconfirmed_periods:'Confirme o período de todas as faturas do mês para calcular um limite compartilhado.',
  future_periods:'Há faturas com período ainda não iniciado. O limite conjunto depende dos períodos em andamento.',
  invalid_periods:'Confira as datas das faturas do mês antes de calcular o limite compartilhado.',
  no_open_statements:'Todas as faturas recebidas do mês estão encerradas. Não há limite diário a distribuir.',
  aggregate_period_too_long:'Os períodos das faturas são muito distantes para um plano diário conjunto. Revise as datas de referência.',
  invalid_settings:'Revise os limites de gasto para gerar o plano diário conjunto.'
 };
 const plan=summary.daily;
 const reason=plan?'':messages[summary.dailyReason]||'Não foi possível calcular um limite diário conjunto com os dados disponíveis.';
 const dailyToday=plan?.days.find(day=>day.date===today)||null;
 const allClosed=summary.hasStatements&&summary.closedCount===summary.statementCount&&summary.missingCardCount===0;
 return {summary,statement,plan,reason,dailyToday,allClosed};
}
