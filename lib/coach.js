const {transportMonth,walletSide,berlinCategory}=require('../wallet');
// Transport always starts December 28. Bars do too once they have a budget.
function carried(plan,r){
  const side=walletSide({category:r.category,commerce:r.merchant,detail:r.expenseDetail,subcategory:r.expenseGroup});
  if(side==='mobility')return 'Transporte variable';
  if((side==='bars'||r.category==='Bares')&&plan.months[transportMonth(r.date)]?.Bares>0)return 'Bares';
}
function budgetPeriod(plan,r){
  if(plan.travel[r.date])return r.date;
  if(carried(plan,r))return transportMonth(r.date);
  return plan.berlin?.[r.date]?r.date:r.date.slice(0,7);
}
const {createHash}=require('node:crypto');
const {z}=require('zod');
const money=n=>Math.round(n*100)/100;
const sha=s=>createHash('sha256').update(s).digest('hex');
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin'}).format(new Date());
const detail=z.string().trim().max(64).regex(/^[^\x00-\x1f]*$/).optional();
const item=z.object({
  city:detail,expenseGroup:detail,expenseDetail:detail,kind:detail,
  date:z.iso.date(), account:z.string().trim().min(1).max(32).regex(/^[\p{L}\d][\p{L}\d ._-]*$/u).refine(v=>!/[0-9]{7}/.test(v)),
  merchant:z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/),
  category:z.string().trim().max(48), amount:z.number().positive().max(100000).multipleOf(.01),
  currency:z.enum(['EUR','PEN','USD']), status:z.enum(['pending','confirmed']).default('confirmed'),
  payer:z.enum(['Christian','Meli','']).optional(),
  source:z.enum(['Apple Pay','Interbank','Manual','Otra captura','']).optional(),
  separate:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  reference:z.string().regex(/^[\w:.-]{0,40}$/).default('')
}).strict();
function normalize(input,plan) {
  const x=item.parse(input);
  const limits=plan.months[x.date.slice(0,7)];
  const berlin=plan.berlin?.[x.date]&&!plan.travel[x.date];
  if(!plan.travel[x.date]&&x.category==='Berlín')x.category=berlinCategory(x);

  if(!(limits?Object.hasOwn(limits,x.category):(plan.travel[x.date]&&(x.category==='Viaje'||Object.hasOwn(plan.trip?.[x.date]?.[1]||{},x.category)))||(berlin&&require('./coach-bank').berlinCategories.includes(x.category))))throw Error('category');
  const rate=x.currency==='EUR'?1:x.currency==='USD'?plan.rates.USD:(Object.hasOwn(plan.rates,x.account)?plan.rates[x.account]:plan.rates.Premia);
  if(!rate)throw Error('rate');
  const name=x.merchant.normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
  const id=sha(JSON.stringify([x.date,x.account,name,x.amount,x.currency,x.reference]));
  return {...x,...require('./coach-detail').classify(x,plan),id,trip:!!plan.travel[x.date],eur:money(x.amount/rate)};
}
function daily(plan,ledger,date) {
  const month=date.slice(0,7),day=Number(date.slice(8));
  let days=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).getUTCDate();
  const travel=!!(plan.travel[date]||plan.berlin?.[date]);
  const limits=plan.travel[date]?{Viaje:plan.travel[date]}:plan.berlin?.[date]?{'Berlín':plan.berlin[date]}:plan.months[month];
  if(!limits)return {date,health:null,message:'Sin topes aprobados para la fecha',categories:[]};
  const rows=ledger.filter(r=>r.date<=date&&(travel?r.date===date:budgetPeriod(plan,r)===month));
  const trip=plan.trip?.[date];
  if(trip){
    const [city,parts]=trip;
    const cap=plan.travel[date],spent=money(rows.reduce((s,r)=>s+Number(r.eur),0));
    const remaining=money(cap-spent);
    const categories=Object.entries(parts).map(([category,limit])=>{
      const used=money(rows.filter(r=>r.category===category).reduce((s,r)=>s+Number(r.eur),0));
      return {category,cap:limit,spent:used,remaining:money(limit-used)};
    });
    const other=money(spent-categories.reduce((s,c)=>s+c.spent,0));
    if(other>0)categories.push({category:'Otros del viaje',cap:0,spent:other,remaining:-other});
    return {date,city,cap,spent,remaining,categories,entries:rows.length,
      health:rows.length?Math.max(0,Math.round(100*(1-Math.max(0,-remaining)/cap))):null};
  }
  const elapsed=travel?1:day/days,left=travel?1:days-day+1;
  let over=0,total=0;
  const shared=new Set(travel?[]:plan.pooledCategories);
  const bucket=r=>plan.berlin?.[date]&&!plan.travel[date]?'Berlín':!travel&&r.date.slice(0,7)!==month?carried(plan,r):shared.has(r.category)?'Sin asignar':r.category;
  const categories=Object.entries(limits).filter(([k])=>!shared.has(k)).map(([category,cap])=>{
    const spent=money(rows.filter(r=>bucket(r)===category).reduce((s,r)=>s+Number(r.eur),0));
    const remaining=money(cap-spent),pace=cap*(['Transporte variable','Bares'].includes(category)&&month==='2027-01'?(day+4)/(days+4):elapsed);
    total+=pace;over+=Math.max(0,spent-pace);
    return {category,cap,spent,remaining,today:Math.floor(100*Math.max(0,remaining)/left+1e-8)/100,
      ahead:money(Math.max(0,spent-pace)),alert:remaining<0?'exceso':spent>pace+.1*cap?'revisar':'dentro'};
  });
  const cap=money(categories.reduce((s,c)=>s+c.cap,0));
  const spent=money(categories.reduce((s,c)=>s+c.spent,0));
  return {date,monthly:travel?undefined:{cap,spent,remaining:money(cap-spent),goal:plan.budgetGoals?.[month]},health:rows.length&&total?Math.max(0,Math.round(100*(1-over/total))):null,
    metric:'Ritmo presupuestario parcial, no solvencia. Incluye pendientes. Hoy = restante / días incluido hoy.',
    last:rows.map(r=>r.date).sort().at(-1)||null,entries:rows.length,categories};
}
function snapshot(plan,ledger){
  const totals={};
  for(const r of ledger){
    const period=budgetPeriod(plan,r);
    const key=period+' · '+(period.length===7&&!r.date.startsWith(period)?carried(plan,r):r.category);
    totals[key]=money((totals[key]||0)+Number(r.eur));
  }
  return JSON.stringify({updated:new Date().toISOString(),currency:'EUR',months:plan.months,pooledCategories:plan.pooledCategories,budgetGoals:plan.budgetGoals,travel:plan.travel,trip:plan.trip,berlin:plan.berlin,spentIncludingPending:totals,
    dates:[...new Set(ledger.map(r=>r.date))].sort(),source:'Solo compras registradas en el asistente. Cobertura no conciliada.'},null,2);
}
module.exports={sha,today,item,normalize,daily,snapshot};
