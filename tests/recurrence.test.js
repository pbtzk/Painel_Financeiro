import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateRecurrence,effectiveRecurrence,nextMonth,recurrenceDate,setRecurrenceChange,resolveRecurringMonth} from '../web/recurrence.js';
import {newMonth,monthlySummary} from '../web/monthly.js';
const event=(extra={})=>({month:'2026-11',title:'Condomínio',amount:500,day:31,enabled:true,...extra});
const rule=(extra={})=>({id:'rule-one',changes:[event()],version:1,...extra});
const override=(extra={})=>({id:'saved-bill',title:'Condomínio editado',amount:520,dueDate:'2026-12-30',paid:true,archived:false,statementId:'card-one',recurring:true,recurrenceId:'rule-one',recurrenceDay:31,...extra});

test('recorrência exige campos válidos e mantém IDs de ocorrências dentro do limite',()=>{
 assert.equal(validateRecurrence(rule()),true);
 for(const invalid of [{id:''},{id:'bad/id'},{id:'x'.repeat(61)},{changes:[]},{changes:[event({day:0})]},{changes:[event({day:32})]},{changes:[event({amount:-1})]},{changes:[event({amount:1.234})]},{changes:[event({amount:Infinity})]},{changes:[event({title:' '})]},{changes:[event({enabled:'yes'})]},{changes:[event({month:'2026-13'})]}])assert.equal(validateRecurrence(rule(invalid)),false);
 const long=rule({id:'x'.repeat(60)});assert.equal(validateRecurrence(long),true);assert.ok(resolveRecurringMonth(newMonth('2026-11'),[long]).bills[0].id.length<=80);
});

test('mudanças têm meses únicos, ordenados e no máximo 240 entradas',()=>{
 assert.equal(validateRecurrence(rule({changes:[event(),event()]})),false);
 assert.equal(validateRecurrence(rule({changes:[event({month:'2026-12'}),event()]})),false);
 assert.equal(validateRecurrence(rule({changes:[event(),event({month:'2026-12'})]})),true);
 const changes=Array.from({length:241},(_,i)=>event({month:(2000+Math.floor(i/12))+'-'+String(i%12+1).padStart(2,'0')}));assert.equal(validateRecurrence(rule({changes})),false);
});

test('dia 31 usa último dia do mês sem perder o dia original nos meses seguintes',()=>{
 assert.equal(recurrenceDate('2026-11',31),'2026-11-30');assert.equal(recurrenceDate('2027-01',31),'2027-01-31');assert.equal(recurrenceDate('2027-02',31),'2027-02-28');assert.equal(recurrenceDate('2027-03',31),'2027-03-31');assert.equal(recurrenceDate('2028-02',31),'2028-02-29');assert.equal(recurrenceDate('2028-03',31),'2028-03-31');
 assert.equal(recurrenceDate('2026-11',15),'2026-11-15');assert.throws(()=>recurrenceDate('2026-13',1),RangeError);assert.throws(()=>recurrenceDate('2026-11',32),RangeError);
});

test('próximo mês atravessa dezembro e valida os limites do calendário suportado',()=>{
 assert.equal(nextMonth('2026-11'),'2026-12');assert.equal(nextMonth('2026-12'),'2027-01');assert.throws(()=>nextMonth('2199-12'),RangeError);assert.throws(()=>nextMonth('invalid'),RangeError);
});

test('regra só começa no mês configurado e respeita interrupção efetiva',()=>{
 const r=rule({changes:[event(),event({month:'2027-02',enabled:false})]});assert.equal(effectiveRecurrence(r,'2026-10'),null);assert.equal(effectiveRecurrence(r,'2027-01').enabled,true);assert.equal(effectiveRecurrence(r,'2027-02').enabled,false);assert.equal(resolveRecurringMonth(newMonth('2026-10'),[r]).bills.length,0);assert.equal(resolveRecurringMonth(newMonth('2027-01'),[r]).bills.length,1);assert.equal(resolveRecurringMonth(newMonth('2027-02'),[r]).bills.length,0);
});

test('novos meses geram ocorrência única, não paga e sem vínculo com fatura anterior',()=>{
 const r=rule();const m=resolveRecurringMonth(newMonth('2026-12'),[r,r]);assert.equal(m.bills.length,1);assert.deepEqual(m.bills[0],{id:'rec-rule-one-2026-12',title:'Condomínio',amount:500,dueDate:'2026-12-31',paid:false,archived:false,statementId:null,recurring:true,recurrenceId:'rule-one',recurrenceDay:31});
 assert.equal(resolveRecurringMonth(m,[r]).bills.length,1);assert.equal(resolveRecurringMonth(newMonth('2026-12'),[r]).bills[0].id,m.bills[0].id);assert.equal(monthlySummary({...m,salary:1000},[]).balance,500);
});

test('override pago mantém valor, data, vínculo e ID específicos do mês',()=>{
 const saved=override(),raw={...newMonth('2026-12'),bills:[saved]},resolved=resolveRecurringMonth(raw,[rule()]);assert.equal(resolved.bills.length,1);assert.deepEqual(resolved.bills[0],saved);assert.equal(resolveRecurringMonth(newMonth('2027-01'),[rule()]).bills[0].paid,false);
});

test('exclusão mensal serve de tombstone e não interrompe a regra nos meses seguintes',()=>{
 const saved=override({archived:true}),resolved=resolveRecurringMonth({...newMonth('2026-12'),bills:[saved]},[rule()]);assert.equal(resolved.bills.length,1);assert.equal(resolved.bills[0].archived,true);assert.equal(monthlySummary({...resolved,salary:1000},[]).extras,0);assert.equal(resolveRecurringMonth(newMonth('2027-01'),[rule()]).bills.length,1);
});

test('override avulso impede recriação no mesmo mês após desmarcar recorrência',()=>{
 const saved=override({recurring:false}),resolved=resolveRecurringMonth({...newMonth('2026-12'),bills:[saved]},[rule()]);assert.equal(resolved.bills.length,1);assert.equal(resolved.bills[0].recurring,false);
});

test('regras diferentes com o mesmo nome continuam sendo contas distintas',()=>{
 const resolved=resolveRecurringMonth(newMonth('2026-12'),[rule(),rule({id:'second-rule'})]);assert.equal(resolved.bills.length,2);assert.equal(monthlySummary(resolved,[]).extras,1000);assert.notEqual(resolved.bills[0].id,resolved.bills[1].id);
});

test('alterar recorrência preserva o passado e substitui somente mudanças a partir da vigência',()=>{
 const r=rule({changes:[event(),event({month:'2026-12',amount:600}),event({month:'2027-02',amount:700})],version:3}),before=structuredClone(r);
 const updated=setRecurrenceChange(r,event({month:'2027-01',amount:650,day:30}));assert.deepEqual(r,before);assert.equal(updated.id,r.id);assert.equal(updated.version,3);assert.deepEqual(updated.changes,[event(),event({month:'2026-12',amount:600}),event({month:'2027-01',amount:650,day:30})]);assert.equal(effectiveRecurrence(updated,'2026-12').amount,600);assert.equal(effectiveRecurrence(updated,'2027-03').amount,650);
 const stopped=setRecurrenceChange(updated,event({month:'2027-02',enabled:false}));assert.equal(effectiveRecurrence(stopped,'2027-01').enabled,true);assert.equal(effectiveRecurrence(stopped,'2027-02').enabled,false);assert.throws(()=>setRecurrenceChange(r,event({amount:-5})),TypeError);
});

test('criar primeira mudança aceita regra ainda vazia e valida o resultado',()=>{
 const initial={id:'new-rule',changes:[],version:0},created=setRecurrenceChange(initial,event());assert.equal(validateRecurrence(created),true);assert.equal(initial.changes.length,0);assert.equal(created.version,0);
});

test('resolução e consulta são puras e não mudam registros ou regras originais',()=>{
 const raw={...newMonth('2026-12'),statementIds:['card-one'],bills:[{id:'normal',title:'Serviço',amount:20,dueDate:null,paid:false,archived:false,statementId:null}]},rules=[rule()],before=JSON.stringify({raw,rules});const view=resolveRecurringMonth(raw,rules);view.bills[0].amount=999;view.statementIds.push('other');const effective=effectiveRecurrence(rules[0],'2026-12');effective.amount=999;assert.equal(JSON.stringify({raw,rules}),before);
});

test('meses antigos sem metadados de recorrência continuam intactos',()=>{
 const raw={...newMonth('2026-10'),bills:[{id:'old',title:'Conta antiga',amount:10,dueDate:null,paid:true,archived:false,statementId:null}]};assert.deepEqual(resolveRecurringMonth(raw,[rule()]),raw);assert.equal(effectiveRecurrence(null,'2026-12'),null);
});
