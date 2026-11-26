import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import worker from './dist/server/index.js';
import {addDays,defaultSettings,todayBR} from './web/finance.js';
import {validateStatement} from './web/model.js';
import {newMonth,validateMonth} from './web/monthly.js';

// Development only: nothing is read from production or written to disk.
const sql=new DatabaseSync(':memory:');
const migrations=new URL('./drizzle/',import.meta.url);
for(const file of readdirSync(migrations).filter(file=>file.endsWith('.sql')).sort())sql.exec(readFileSync(new URL(file,migrations),'utf8'));
const DB={
 withSession(){return this},
 prepare(query){
  const statement=sql.prepare(query);let args=[];
  return {
   bind(...values){args=values;return this},
   async first(column){const row=statement.get(...args)||null;return column&&row?row[column]:row},
   async all(){return {success:true,results:statement.all(...args)}},
   async run(){const result=statement.run(...args);return {success:true,results:[],meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}}},
   execute(){if(statement.columns().length)return {success:true,results:statement.all(...args)};const result=statement.run(...args);return {success:true,results:[],meta:{changes:Number(result.changes),last_row_id:Number(result.lastInsertRowid)}}},
  };
 },
 async batch(statements){sql.exec('BEGIN');try{const results=statements.map(statement=>statement.execute());sql.exec('COMMIT');return results}catch(error){sql.exec('ROLLBACK');throw error}},
};

const previewUser='local-preview',day=todayBR(),month=day.slice(0,7),updatedAt=new Date().toISOString();
const lastDay=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
const demoCards=[['Cartão A',23,400,280],['Cartão B',25,220,160],['Cartão C',27,350,210],['Cartão D',lastDay,360,320]];
for(const [index,[card,closingDay,market,food]] of demoCards.entries()){
 const accountId='00000000-0000-4000-8000-'+String(index+1).padStart(12,'0');
 const statement={
  id:'demo-card-'+(index+1),name:card+' · Demonstração',source:'Demonstração',card,
  start:month+'-01',closing:month+'-'+String(closingDay).padStart(2,'0'),asOf:day,confirmed:true,archived:false,goal:5000,reserved:0,
  pluggy:{accountId,itemId:'00000000-0000-4000-8000-000000000099',groupKey:'pluggy:'+accountId+':forecast:'+month,forecastMonth:month,dueDate:null},
  transactions:[
   {date:addDays(day,-2),title:'Mercado de demonstração',amount:market,category:'Mercado',essential:true,importId:'demo:'+accountId+':market'},
   {date:addDays(day,-1),title:'Restaurante de demonstração',amount:food,category:'Alimentação',essential:false,importId:'demo:'+accountId+':food'},
  ],
 };
 if(!validateStatement(statement))throw Error('Invalid synthetic preview statement');
 sql.prepare('INSERT INTO cofre_statements(user_id,id,data,version,updated_at) VALUES(?,?,?,1,?)').run(previewUser,statement.id,JSON.stringify(statement),updatedAt);
}
const demoMonth={...newMonth(month),salary:10000,salaryDate:month+'-05',cardGoal:5000};
if(!validateMonth(demoMonth))throw Error('Invalid synthetic preview month');
sql.prepare('INSERT INTO cofre_months(user_id,month,data,version,updated_at) VALUES(?,?,?,1,?)').run(previewUser,month,JSON.stringify(demoMonth),updatedAt);
sql.prepare('INSERT INTO cofre_settings(user_id,data,version,updated_at) VALUES(?,?,1,?)').run(previewUser,JSON.stringify({...defaultSettings,goal:5000}),updatedAt);

const memory=new Map(),env={DB,BUCKET:{
 get:async key=>memory.has(key)?{json:async()=>JSON.parse(memory.get(key)),text:async()=>memory.get(key)}:null,
 put:async(key,value)=>{memory.set(key,value)},
 delete:async key=>{memory.delete(key)},
}};
http.createServer(async(req,res)=>{
 try{
  const origin='http://'+req.headers.host,body=[];for await(const chunk of req)body.push(chunk);
  const request=new Request(origin+req.url,{method:req.method,headers:{...req.headers,'oai-authenticated-user-id':previewUser},...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(body)}:{})});
  const response=await worker.fetch(request,env);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch{res.writeHead(500);res.end('Preview error')}
}).listen(Number(process.env.PORT)||4173,'0.0.0.0');
