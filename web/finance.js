export const categories=['Alimentação','Mercado','Transporte','Saúde','Pets','Tecnologia','Contas e serviços','Compras','Outros'];
export const defaultSettings={goal:8000,essentialDaily:50};
const DAY=86400000;
export const cents=n=>Math.round((n+Number.EPSILON)*100);
export const moneyValue=n=>Math.round(n)/100;
export function validDate(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s}
export const dayDiff=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/DAY);
export function addDays(d,n){const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)}
export const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function suggest(t){t=t.toLowerCase();if(/ifd\*|ifood|past|hamburg|restaur|padaria|lanchon|refei/.test(t))return 'Alimentação';if(/supermercado|mercearia|hortifruti|mercado(?!.*livre)/.test(t))return 'Mercado';if(/uber|taxi|transporte|park|estacion/.test(t))return 'Transporte';if(/farmacia|raia/.test(t))return 'Saúde';if(/petz/.test(t))return 'Pets';if(/apple|netflix|google/.test(t))return 'Tecnologia';if(/pix no crédito|boleto no crédito|iof/.test(t))return 'Contas e serviços';if(/mercadolivre|loja|varejo/.test(t))return 'Compras';return 'Outros'}
export const essentialSuggestion=(title,category)=>category==='Mercado'||/padaria/i.test(title);
export const kind=t=>t.amount>=0?'expense':/pagamento recebido/i.test(t.title)?'payment':'credit';
export function parseCSV(text){text=text.replace(/^\uFEFF/,'');let rows=[],row=[],field='',quoted=false;const delimiter=text.split(/\r?\n/)[0].includes(';')?';':',';for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++}else quoted=!quoted}else if(c===delimiter&&!quoted){row.push(field);field=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field=''}else field+=c}if(quoted)throw Error('CSV com aspas não fechadas.');if(field||row.length){row.push(field);rows.push(row)}const headers=rows.shift()?.map(x=>x.trim().toLowerCase());if(!headers||!['date','title','amount'].every(x=>headers.includes(x)))throw Error('Use um CSV com as colunas date, title e amount.');if(!rows.length)throw Error('O CSV está vazio.');if(rows.length>10000)throw Error('Limite de 10 mil lançamentos por fatura.');return rows.map((r,i)=>{const get=k=>r[headers.indexOf(k)]?.trim();const date=get('date'),csvDate=get('csvdate'),title=get('title'),description=get('description'),excludeFromGoal=get('excludefromgoal'),raw=get('amount')?.replace(/\s/g,'');if(excludeFromGoal!==undefined&&excludeFromGoal!==''&&!['true','false'].includes(excludeFromGoal))throw Error('Marcação fora da meta inválida na linha '+(i+2));if(!raw||!/^[-+]?\d[\d.,]*$/.test(raw))throw Error('Valor inválido na linha '+(i+2));const amount=raw.includes(',')?Number(raw.replace(/\./g,'').replace(',','.')):Number(raw);if(!validDate(date)||(csvDate&&!validDate(csvDate))||!title||title.length>500||(description!==undefined&&description.length>1000)||!Number.isFinite(amount)||Math.abs(amount)>1e9)throw Error('Lançamento inválido na linha '+(i+2));const category=categories.includes(get('category'))?get('category'):suggest(title);return {date,...(csvDate?{csvDate}:{}),title,...(description!==undefined?{description}:{}),...(excludeFromGoal!==undefined&&excludeFromGoal!==''?{excludeFromGoal:excludeFromGoal==='true'}:{}),amount:moneyValue(cents(amount)),category,essential:get('essential')===undefined?essentialSuggestion(title,category):get('essential')==='true'}})}
export function totals(rows){const sum=k=>moneyValue(rows.filter(t=>kind(t)===k).reduce((s,t)=>s+cents(Math.abs(t.amount)),0));return {expenses:sum('expense'),credits:sum('credit'),payments:sum('payment'),count:rows.filter(t=>kind(t)==='expense').length}}
export const net=rows=>{const t=totals(rows);return moneyValue(cents(t.expenses)-cents(t.credits))};
export const goalNet=rows=>net(rows.filter(t=>t.excludeFromGoal!==true));
export const excludedNet=rows=>net(rows.filter(t=>t.excludeFromGoal===true));
export function status(statement,today=todayBR()){if(!statement.confirmed)return 'unconfirmed';if(today<statement.start)return 'future';return today>statement.closing?'closed':'open'}
export function cycleDays(statement){return dayDiff(statement.start,statement.closing)+1}
export function transactionKey(t){return [t.csvDate??t.date,t.title.trim().toLowerCase(),cents(t.amount)].join('|')}
export async function fingerprint(rows){const input=rows.map(transactionKey).sort().join('\n');const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')}
export function preserveEdits(rows,oldRows){const pools=new Map();for(const t of oldRows){const k=transactionKey(t);if(!pools.has(k))pools.set(k,[]);pools.get(k).push(t)}return rows.map(t=>{const old=pools.get(transactionKey(t))?.shift();return old?{...t,...(old.importId?{importId:old.importId}:{}),...(old.csvDate?{date:old.date,csvDate:old.csvDate}:{}),...(old.description!==undefined?{description:old.description}:{}),...(typeof old.excludeFromGoal==='boolean'?{excludeFromGoal:old.excludeFromGoal}:{}),category:old.category,essential:old.essential??essentialSuggestion(old.title,old.category)}:t})}
export function analyze(s,settings,today=todayBR()){
 const state=status(s,today),goal=s.goal??settings.goal,total=net(s.transactions),goalTotal=goalNet(s.transactions),excludedTotal=excludedNet(s.transactions),reserved=s.reserved||0;
 const result={state,goal,total,goalTotal,excludedTotal,reserved,remaining:moneyValue(cents(goal)-cents(goalTotal)-cents(reserved)),daily:null,essentialCap:null,projection:null,daysLeft:0,hitDate:null,rate:0,stale:false,spentToday:0,availableToday:null};
 if(!s.confirmed||!validDate(s.closing))return result;
 const days=cycleDays(s),asOf=s.asOf<s.start?s.start:(s.asOf>s.closing?s.closing:s.asOf),observedDays=Math.max(1,dayDiff(s.start,asOf)+1);
 result.rate=goalTotal/observedDays;result.stale=state==='open'&&s.asOf<today;
 // Membership comes from the imported statement, never from transaction dates.
 const relevant=s.transactions.filter(t=>t.excludeFromGoal!==true);
 let cumulative=0;for(const t of [...relevant].sort((a,b)=>a.date.localeCompare(b.date))){if(kind(t)==='payment')continue;cumulative+=cents(t.amount);if(cumulative>=cents(goal)&&!result.hitDate)result.hitDate=t.date}
 if(state!=='open')return result;
 result.daysLeft=Math.max(1,dayDiff(today,s.closing)+1);
 // Projection uses the actual snapshot date, so an old CSV never looks like a slower pace.
 result.projection=moneyValue(cents(goalTotal+Math.max(0,result.rate)*Math.max(0,dayDiff(asOf,s.closing))+reserved));
 const todayRows=relevant.filter(t=>t.date===today);result.spentToday=Math.max(0,net(todayRows));
 if(goalTotal>=goal){
  const hit=result.hitDate||today;
  const fraction=Math.min(1,Math.max(.25,(dayDiff(s.start,hit)+1)/days));
  const overageFactor=Math.min(1,goal/Math.max(goal,goalTotal+reserved));
  result.essentialCap=Math.floor(settings.essentialDaily*fraction*overageFactor*100)/100;
  const essentialToday=todayRows.filter(t=>t.essential===true&&['Mercado','Alimentação'].includes(t.category)&&kind(t)==='expense').reduce((sum,t)=>sum+t.amount,0);
  result.availableToday=Math.max(0,moneyValue(cents(result.essentialCap)-cents(essentialToday)));
 }else{
  // Reconstruct the start-of-day allowance and deduct today's imported purchases.
  const remainingAtStart=result.remaining+net(todayRows);
  result.daily=Math.max(0,Math.floor(remainingAtStart/result.daysLeft*100)/100);
  result.availableToday=Math.max(0,moneyValue(cents(result.daily)-cents(result.spentToday)));
 }
 return result;
}
export function historyData(statements,today=todayBR()){
 return statements.filter(s=>!s.archived&&status(s,today)==='closed').sort((a,b)=>a.closing.localeCompare(b.closing)).map(s=>({id:s.id,card:s.card,start:s.start,closing:s.closing,total:net(s.transactions),goalTotal:goalNet(s.transactions),excludedTotal:excludedNet(s.transactions),days:cycleDays(s),rate:goalNet(s.transactions)/cycleDays(s),statement:s}));
}
export function insights(s,all,settings,today=todayBR(),projected=null){
 const a=analyze(s,settings,today),tips=[];
 if(projected!==null)a.projection=projected;
 if(a.state==='unconfirmed')return [{title:'Confirme o período',body:'Informe o início e o fechamento desta fatura para calcular o orçamento diário.'}];
 if(a.stale)tips.push({title:'Atualize a fatura aberta',body:`O CSV cobre os dados até ${s.asOf.split('-').reverse().join('/')}. Importe uma exportação recente; compras posteriores ainda não entram no cálculo.`});
 const history=historyData(all,today).filter(x=>x.id!==s.id&&x.card.toLowerCase()===s.card.toLowerCase()&&x.closing<s.closing).slice(-6);
 if(history.length){const baseline=history.reduce((sum,x)=>sum+x.goalTotal,0)/history.reduce((sum,x)=>sum+x.days,0);const rate=a.state==='closed'?a.goalTotal/cycleDays(s):a.rate;const pct=baseline>0?(rate/baseline-1)*100:0;if(baseline>0)tips.push({title:`Ritmo ${Math.abs(pct).toFixed(0)}% ${pct>0?'maior':'menor'}`,body:`Comparação por dia com ${history.length} fatura(s) fechada(s) anterior(es) deste cartão. ${a.state==='open'?'A fatura atual ainda é parcial.':''}`})}else tips.push({title:'Construa seu histórico',body:'Importe faturas fechadas deste cartão para comparar o gasto médio diário em períodos anteriores.'});
 const discretionary=s.transactions.filter(t=>t.excludeFromGoal!==true&&kind(t)==='expense'&&!t.essential),delivery=discretionary.filter(t=>/ifd\*|ifood|hamburg|restaur|lanchon/i.test(t.title));const deliveryTotal=delivery.reduce((sum,t)=>sum+t.amount,0);
 if(delivery.length>=2)tips.push({title:'Reveja delivery e refeições fora',body:`${delivery.length} compras somam ${formatMoney(deliveryTotal)}. Reduzir esse grupo em 20% representaria ${formatMoney(deliveryTotal*.2)} nesta fatura, sem cortar o mercado.`});
 const subscriptions=s.transactions.filter(t=>t.excludeFromGoal!==true&&kind(t)==='expense'&&/netflix|apple|google|spotify|youtube/i.test(t.title));if(subscriptions.length)tips.push({title:'Confira os serviços digitais',body:`Cobranças digitais somam ${formatMoney(subscriptions.reduce((sum,t)=>sum+t.amount,0))}. Confira quais são recorrentes e quais você ainda usa.`});
 if(a.state==='open'&&a.goalTotal>=a.goal)tips.unshift({title:'Priorize alimentação essencial',body:`A meta já foi atingida${a.hitDate?' em '+a.hitDate.split('-').reverse().join('/'):''}. O teto de alimentação diminui quanto mais cedo isso acontece e quanto maior o excesso. Gastar esse valor ainda aumenta a fatura.`});
 else if(a.state==='open'&&a.projection>a.goal)tips.unshift({title:'O ritmo atual ultrapassa a meta',body:`A projeção pelo CSV é ${formatMoney(a.projection)}. Use o limite diário e adie compras que possam esperar.`});
 return tips.slice(0,4);
}
export const formatMoney=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n);
