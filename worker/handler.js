import {validateRecurrence} from '../web/recurrence.js';
import {validateMonth} from '../web/monthly.js';
import {defaultSettings,todayBR,transactionKey} from '../web/finance.js';
import {validateSettings,validateStatement,limits} from '../web/model.js';
export async function handleGoal(request,env){
 const user=request.headers.get('oai-authenticated-user-id');
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 if(!user)return json({error:'Autenticação necessária'},401);
 if(!env.BUCKET)return json({error:'Armazenamento indisponível'},503);
 const key='goals/'+encodeURIComponent(user)+'.json';
 if(request.method==='GET'){const object=await env.BUCKET.get(key);return json(object?await object.json():{goal:null})}
 if(request.method!=='PUT')return json({error:'Método não permitido'},405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return json({error:'Origem inválida'},403);
 if(!request.headers.get('Content-Type')?.startsWith('application/json'))return json({error:'Formato inválido'},415);
 if(Number(request.headers.get('Content-Length'))>1024)return json({error:'Corpo muito grande'},413);
 let body;try{const text=await request.text();if(text.length>1024)return json({error:'Corpo muito grande'},413);body=JSON.parse(text)}catch{return json({error:'JSON inválido'},400)}
 if(typeof body.goal!=='number'||!Number.isFinite(body.goal)||body.goal<=0||body.goal>1e9)return json({error:'Meta inválida'},400);
 const data={goal:Math.round(body.goal*100)/100,updated_at:new Date().toISOString()};
 await env.BUCKET.put(key,JSON.stringify(data),{httpMetadata:{contentType:'application/json'}});
 return json(data);
}

export async function handleData(request,env){
 const user=request.headers.get('oai-authenticated-user-id');
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 if(!user)return json({error:'Entre com sua conta ChatGPT.'},401);
 if(!env.DB)return json({error:'Banco de dados indisponível.'},503);
 const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
 const path=new URL(request.url).pathname;
 if(request.method==='GET'&&path==='/api/data'){
  const settingsRow=await db.prepare('SELECT data, version FROM cofre_settings WHERE user_id = ?').bind(user).first();
  const rows=await db.prepare('SELECT data, version, updated_at FROM cofre_statements WHERE user_id = ? ORDER BY updated_at DESC LIMIT 201').bind(user).all();
  const months=await db.prepare('SELECT data, version, updated_at FROM cofre_months WHERE user_id = ? ORDER BY month DESC LIMIT 241').bind(user).all();
  const recurrences=await db.prepare('SELECT data, version, updated_at FROM cofre_recurrences WHERE user_id = ? ORDER BY id LIMIT 201').bind(user).all();
  let settings=settingsRow?JSON.parse(settingsRow.data):{...defaultSettings};
  if(!settingsRow&&env.BUCKET){const old=await env.BUCKET.get('goals/'+encodeURIComponent(user)+'.json');if(old){const data=await old.json();if(typeof data.goal==='number'&&data.goal>0)settings.goal=data.goal}}
  return json({accountId:user,recurrences:recurrences.results.map(row=>({...JSON.parse(row.data),version:row.version,updatedAt:row.updated_at})),months:months.results.map(row=>({...JSON.parse(row.data),version:row.version,updatedAt:row.updated_at})),settings,settingsVersion:settingsRow?.version||0,statements:rows.results.map(row=>({...JSON.parse(row.data),version:row.version,updatedAt:row.updated_at}))});
 }
 if(request.method!=='PUT')return json({error:'Método não permitido.'},405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return json({error:'Origem inválida.'},403);
 if(!request.headers.get('Content-Type')?.startsWith('application/json'))return json({error:'Use JSON.'},415);
 const max=limits.bytes;if(Number(request.headers.get('Content-Length'))>max)return json({error:'Fatura muito grande. Máximo de 1,8 MB após processamento.'},413);
 let body;try{const text=await request.text();if(new TextEncoder().encode(text).length>max)return json({error:'Fatura muito grande. Máximo de 1,8 MB após processamento.'},413);body=JSON.parse(text)}catch{return json({error:'Dados inválidos.'},400)}
 if(!Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0)return json({error:'Versão inválida.'},400);
 const now=new Date().toISOString();let result,recurrenceVersions;
 if(path==='/api/settings'){
  if(!validateSettings(body.settings))return json({error:'Configurações inválidas.'},400);
  const settings={goal:body.settings.goal,essentialDaily:body.settings.essentialDaily};
  result=body.expectedVersion===0?
   await db.prepare('INSERT OR IGNORE INTO cofre_settings (user_id, data, version, updated_at) VALUES (?, ?, 1, ?) RETURNING version').bind(user,JSON.stringify(settings),now).first():
   await db.prepare('UPDATE cofre_settings SET data = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND version = ? RETURNING version').bind(JSON.stringify(settings),now,user,body.expectedVersion).first();
 }else if(path.startsWith('/api/months/')){
  const month=path.slice('/api/months/'.length),m=body.month,updates=body.recurrenceUpdates??[];
  if(!Array.isArray(updates)||updates.length>200||new Set(updates.map(u=>u?.rule?.id)).size!==updates.length||updates.some(u=>!u||!validateRecurrence(u.rule)||!Number.isSafeInteger(u.expectedVersion)||u.expectedVersion<0))return json({error:'Configuração de recorrência inválida.'},400);
  // Older clients may omit the monthly card goal and recurrence fields.
  if(m&&Array.isArray(m.bills)){
   const previous=await db.prepare('SELECT data FROM cofre_months WHERE user_id = ? AND month = ?').bind(user,month).first();
   if(previous){const previousMonth=JSON.parse(previous.data),oldBills=previousMonth.bills;if(m.cardGoal===undefined&&previousMonth.cardGoal!==undefined)m.cardGoal=previousMonth.cardGoal;for(const bill of m.bills){const old=oldBills.find(b=>b.id===bill?.id);if(bill&&old?.recurrenceId&&bill.recurring===undefined)Object.assign(bill,{recurring:old.recurring,recurrenceId:old.recurrenceId,recurrenceDay:old.recurrenceDay})}}
  }
  if(!validateMonth(m)||month!==m.month)return json({error:'Dados do mês inválidos. Confira salário, contas, recorrência e datas.'},400);
  const data={month:m.month,salary:m.salary,salaryDate:m.salaryDate,cardGoal:m.cardGoal??null,selectionMode:m.selectionMode,statementIds:m.statementIds,bills:m.bills.map(b=>({id:b.id,title:b.title.trim(),amount:b.amount,dueDate:b.dueDate,paid:b.paid,archived:b.archived,statementId:b.statementId,recurring:b.recurring??false,recurrenceId:b.recurrenceId??null,recurrenceDay:b.recurrenceDay??null}))};
  const serialized=JSON.stringify(data);
  if(new TextEncoder().encode(serialized).length>128000)return json({error:'Limite de tamanho para os dados deste mês.'},413);
  if(data.statementIds.length||data.bills.some(b=>b.statementId)){
   const owned=await db.prepare('SELECT id FROM cofre_statements WHERE user_id = ?').bind(user).all();const ids=new Set(owned.results.map(row=>row.id));
   if(data.statementIds.some(id=>!ids.has(id))||data.bills.some(b=>b.statementId&&!ids.has(b.statementId)))return json({error:'Uma fatura vinculada não está disponível nesta conta. Sincronize os dados antes de salvar.'},400);
  }
  if(updates.length||data.bills.some(b=>b.recurrenceId)){
   const owned=await db.prepare('SELECT id, data FROM cofre_recurrences WHERE user_id = ?').bind(user).all();const allowed=new Set([...owned.results.map(row=>row.id),...updates.map(u=>u.rule.id)]);
   if(data.bills.some(b=>b.recurrenceId&&!allowed.has(b.recurrenceId)))return json({error:'A recorrência vinculada não está disponível nesta conta.'},400);
   const updating=new Set(updates.map(u=>u.rule.id));const used=owned.results.filter(row=>!updating.has(row.id)).reduce((sum,row)=>sum+new TextEncoder().encode(row.data).length,0)+updates.reduce((sum,u)=>sum+new TextEncoder().encode(JSON.stringify(u.rule)).length,0);
   if(used>2000000)return json({error:'Limite de tamanho do histórico de recorrências.'},422);
  }
  const usage=await db.prepare('SELECT coalesce(sum(length(CAST(data AS BLOB))), 0) AS used FROM cofre_months WHERE user_id = ? AND month != ?').bind(user,month).first();
  if(usage.used+new TextEncoder().encode(serialized).length>2000000)return json({error:'Limite de 2 MB para o histórico de salários e contas extras.'},422);
  const operationId=crypto.randomUUID(),guards=updates.map(u=>({id:u.rule.id,version:u.expectedVersion}));
  const guard=updates.length?' AND (SELECT count(*) FROM cofre_recurrences WHERE user_id = ?) + ? <= 200 AND NOT EXISTS (SELECT 1 FROM json_each(?) AS u LEFT JOIN cofre_recurrences AS r ON r.user_id = ? AND r.id = json_extract(u.value, \'$.id\') WHERE coalesce(r.version, 0) != json_extract(u.value, \'$.version\'))':'';
  const guardArgs=updates.length?[user,updates.filter(u=>u.expectedVersion===0).length,JSON.stringify(guards),user]:[];
  const writeMonth=body.expectedVersion===0?
   db.prepare('INSERT OR IGNORE INTO cofre_months (user_id, month, data, version, updated_at, operation_id) SELECT ?, ?, ?, 1, ?, ? WHERE (SELECT count(*) FROM cofre_months WHERE user_id = ?) < 240'+guard+' RETURNING version').bind(user,month,serialized,now,operationId,user,...guardArgs):
   db.prepare('UPDATE cofre_months SET data = ?, version = version + 1, updated_at = ?, operation_id = ? WHERE user_id = ? AND month = ? AND version = ?'+guard+' RETURNING version').bind(serialized,now,operationId,user,month,body.expectedVersion,...guardArgs);
  if(updates.length){
   const ruleWrites=updates.map(u=>{const rule={id:u.rule.id,changes:u.rule.changes.map(c=>({month:c.month,title:c.title.trim(),amount:c.amount,day:c.day,enabled:c.enabled}))};return db.prepare('INSERT INTO cofre_recurrences (user_id, id, data, version, updated_at) SELECT ?, ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM cofre_months WHERE user_id = ? AND month = ? AND operation_id = ?) ON CONFLICT (user_id, id) DO UPDATE SET data = excluded.data, version = cofre_recurrences.version + 1, updated_at = excluded.updated_at RETURNING id, version').bind(user,rule.id,JSON.stringify(rule),now,user,month,operationId)});
   const batch=await db.batch([writeMonth,...ruleWrites]);result=batch[0].results[0]||null;recurrenceVersions=batch.slice(1).flatMap(item=>item.results);
  }else result=await writeMonth.first();
  if(!result){const count=await db.prepare('SELECT count(*) AS total FROM cofre_months WHERE user_id = ?').bind(user).first();if(count.total>=240&&body.expectedVersion===0)return json({error:'Limite de 240 meses no histórico.'},422);const rules=await db.prepare('SELECT count(*) AS total FROM cofre_recurrences WHERE user_id = ?').bind(user).first();if(rules.total+updates.filter(u=>u.expectedVersion===0).length>200)return json({error:'Limite de 200 contas recorrentes.'},422)}
 }else if(path.startsWith('/api/statements/')){
  const id=path.slice('/api/statements/'.length),s=body.statement;
  if(!validateStatement(s)||id!==s.id||s.asOf>todayBR())return json({error:'Fatura inválida. Confira datas, valores e lançamentos.'},400);
  let transactions=s.transactions,pluggy=s.pluggy;
  if(body.expectedVersion>0){
   const previous=await db.prepare('SELECT data, version FROM cofre_statements WHERE user_id = ? AND id = ?').bind(user,id).first();
   if(!previous||previous.version!==body.expectedVersion)return json({error:'Os dados mudaram em outro dispositivo. Exporte sua cópia pendente e recarregue os dados do servidor.'},409);
   // Older clients omit descriptions and goal exclusions. Consume each matching
   // purchase once, even when an edit is explicitly cleared.
   const previousStatement=JSON.parse(previous.data);if(pluggy===undefined)pluggy=previousStatement.pluggy;
   const pools=new Map();
   for(const t of previousStatement.transactions){const key=transactionKey(t);if(!pools.has(key))pools.set(key,[]);pools.get(key).push(t)}
   transactions=transactions.map(t=>{const old=pools.get(transactionKey(t))?.shift();return {...t,...(t.description===undefined&&old?.description!==undefined?{description:old.description}:{}),...(t.excludeFromGoal===undefined&&typeof old?.excludeFromGoal==='boolean'?{excludeFromGoal:old.excludeFromGoal}:{}),...(t.importId===undefined&&old?.importId?{importId:old.importId}:{})}});
  }
  // Retained for compatibility; the statement ID is the only identity.
  const cycleKey=s.confirmed&&!s.archived?s.card.trim().toLowerCase()+'|'+s.start+'|'+s.closing:null;

  const data={id:s.id,name:s.name,card:s.card.trim(),source:s.source,start:s.start,closing:s.closing,asOf:s.asOf,confirmed:s.confirmed,archived:s.archived,goal:s.goal,reserved:s.reserved,...(pluggy?{pluggy}:{}),transactions:transactions.map(t=>({date:t.date,...(t.importId?{importId:t.importId}:{}),...(t.csvDate?{csvDate:t.csvDate}:{}),title:t.title,...(t.description!==undefined?{description:t.description}:{}),...(t.excludeFromGoal!==undefined?{excludeFromGoal:t.excludeFromGoal}:{}),amount:t.amount,category:t.category,essential:t.essential}))};
  const serialized=JSON.stringify(data),bytes=new TextEncoder().encode(serialized).length;
  if(bytes>limits.bytes)return json({error:'Fatura muito grande. Máximo de 1,8 MB após processamento.'},413);
  const usage=await db.prepare('SELECT coalesce(sum(length(CAST(data AS BLOB))), 0) AS used FROM cofre_statements WHERE user_id = ? AND id != ?').bind(user,id).first();
  if(usage.used+bytes>limits.accountBytes)return json({error:'Seu histórico atingiu o limite de 10 MB deste aplicativo. Baixe um backup antes de adicionar mais faturas.'},422);
  if(body.expectedVersion===0){
   result=await db.prepare('INSERT OR IGNORE INTO cofre_statements (user_id, id, cycle_key, data, version, updated_at) SELECT ?, ?, ?, ?, 1, ? WHERE (SELECT count(*) FROM cofre_statements WHERE user_id = ?) < 200 RETURNING version').bind(user,id,cycleKey,serialized,now,user).first();
   if(!result){const count=await db.prepare('SELECT count(*) AS total FROM cofre_statements WHERE user_id = ?').bind(user).first();if(count.total>=limits.statements)return json({error:'Limite de 200 faturas por conta, incluindo arquivadas.'},422)}
  }else result=await db.prepare('UPDATE cofre_statements SET data = ?, cycle_key = ?, version = version + 1, updated_at = ? WHERE user_id = ? AND id = ? AND version = ? RETURNING version').bind(serialized,cycleKey,now,user,id,body.expectedVersion).first();
 }else return json({error:'Não encontrado.'},404);
 if(!result)return json({error:'Os dados mudaram em outro dispositivo. Exporte sua cópia pendente e recarregue os dados do servidor.'},409);
 return json({version:result.version,updatedAt:now,...(recurrenceVersions?{recurrences:recurrenceVersions}:{})});
}
