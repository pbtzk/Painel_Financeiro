import {categories,kind,cents,moneyValue,totals} from './finance.js';

// These values are presentation data only; the underlying financial records stay intact.
export function categoryBreakdown(transactions){
 const palette=['#a78bfa','#c084fc','#8b5cf6','#ddd6fe','#818cf8','#d8b4fe','#a855f7','#c4b5fd','#7c3aed'];
 const amounts=new Map(categories.map(category=>[category,0]));
 for(const transaction of transactions){
  if(kind(transaction)!=='expense'||transaction.amount<=0)continue;
  const category=categories.includes(transaction.category)?transaction.category:'Outros';
  amounts.set(category,amounts.get(category)+cents(transaction.amount));
 }
 const totalCents=[...amounts.values()].reduce((sum,value)=>sum+value,0);
 const rows=categories.map((category,index)=>({category,amount:moneyValue(amounts.get(category)),share:totalCents?amounts.get(category)/totalCents*100:0,color:palette[index]})).filter(row=>row.amount>0).sort((a,b)=>b.amount-a.amount||categories.indexOf(a.category)-categories.indexOf(b.category));
 return {total:moneyValue(totalCents),credits:totals(transactions).credits,rows};
}

export function budgetVisual(summary){
 const availableKnown=summary.salary!==null&&Number.isFinite(summary.salary)&&summary.balance!==null&&Number.isFinite(summary.balance);
 const extrasCents=cents(summary.extras),cardsCents=cents(summary.cards),balanceCents=availableKnown?cents(summary.balance):null;
 const commitment=availableKnown&&summary.salary>0?(extrasCents+cardsCents)/cents(summary.salary)*100:null;
 let tone='neutral',label='Salário não informado';
 if(availableKnown){
  if(balanceCents<0){tone='negative';label='Déficit previsto'}
  else if(balanceCents===0){tone='warning';label='Orçamento no limite'}
  else{tone='positive';label='Saldo disponível'}
 }
 // A positive-only stacked bar would misrepresent a net refund as extra spending.
 if(extrasCents<0||cardsCents<0)return {tone,label:availableKnown?label+' · inclui créditos':'Saldo considera créditos; salário não informado',commitment,segments:[],availableKnown};
 const amounts=[{key:'extras',value:moneyValue(extrasCents)},{key:'cards',value:moneyValue(cardsCents)}];
 if(availableKnown&&balanceCents>=0)amounts.push({key:'balance',value:moneyValue(balanceCents)});
 const scaleCents=amounts.reduce((sum,item)=>sum+cents(item.value),0);
 const segments=amounts.map(item=>({...item,width:scaleCents?cents(item.value)/scaleCents*100:0}));
 return {tone,label,commitment,segments,availableKnown};
}
