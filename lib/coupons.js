// One source for mobile, MCP and bank imports. A coach confirmation keeps its bank ID.
const sql = `SELECT CAST(date AS STRING) AS day, card, commerce, category,
 subcategory, expense_group AS expenseGroup, expense_detail AS detail, eur_amount AS eur
 FROM cashflow.data_bank_native
 WHERE date BETWEEN DATE '2026-12-28' AND LEAST(CURRENT_DATE('Europe/Berlin'), DATE '2027-04-30')
 QUALIFY id IS NULL OR ROW_NUMBER() OVER(PARTITION BY id ORDER BY loaded_at DESC)=1`;

const plan = [
  ['2026-12-28','2026-12-31', [35,14,45],[38],[]],
  ['2027-01-01','2027-01-03', [65],[],[44]],
  ['2027-01-04','2027-01-10', [28,52,20,60],[40,42,33],[]],
  ['2027-01-11','2027-01-17', [33,12],[29,29,29],[28]],
  ['2027-01-18','2027-01-24', [33,12,33,12],[29,29],[28]],
  ['2027-01-25','2027-01-31', [33,12,33,12],[29,31],[]]
];
const {walletSide,transportMonth}=require('../wallet');
function group(r){
  if(r.category==='Trip'||r.subcategory==='Bares'||r.detail==='Bares')return -1;
  if(r.category==='Groceries')return 0;
  if(r.category==='Delivery')return 2;
  if(['Other','Berlín','Food','Restaurants'].includes(r.category)){
    if(r.detail==='Delivery')return 2;
    if(r.detail==='Supermercado')return 0;
    if(['Restaurantes','Comida rápida','Cafeterías'].includes(r.detail))return 1;
    if(['Food','Restaurants'].includes(r.category))return 1;
  }
  return -1;
}
// Dec 28 – Jan 3 is one wallet week. Monthly budgets stay split at the calendar
// boundary. December coupons go first so saved swap ids keep their meaning.
function joinNewYear([december,january,...rest]){
  if(january?.[0]!=='2027-01-01')return [december,...(january?[january]:[]),...rest];
  return [[december[0],january[1],...[2,3,4].map(i=>[...december[i],...january[i]])],...rest];
}
// January's visit pattern supplies weights only. Later weeks follow calendar days.
// weekPlan moves money between weeks: {start:{Supermercado:[81,15],Restaurantes:[26,26]}}.
// Amounts stay exact while they add up to the monthly limit, otherwise they scale to it.
// List every week of the month so planned amounts never mix with default weights.
const keys=['Supermercado','Restaurantes','Delivery'];
function schedule(settings={}){
  if(!settings.months)return joinNewYear(plan);
  const result=[plan[0]];
  for(const month of Object.keys(settings.months).sort()){
    if(!/^2027-0[1-4]$/.test(month))continue;
    const limits=settings.months[month];
    const weeks=[];
    const day=new Date(month+'-01T00:00:00Z');
    const iso=()=>day.toISOString().slice(0,10);
    while(iso().startsWith(month)){
      const start=iso();
      let end,n=0;
      do{end=iso();n++;day.setUTCDate(day.getUTCDate()+1)}
      while(iso().startsWith(month)&&day.getUTCDay()!==1);
      const planned=settings.weekPlan?.[start];
      const weights=planned?keys.map(key=>planned[key]||[]):plan.find(w=>w[0]===start)?.slice(2)||
        [3,2,1].map(visits=>Array(Math.ceil(visits*n/7)).fill(n/Math.ceil(visits*n/7)));
      weeks.push([start,end,...weights]);
    }
    keys.forEach((key,i)=>{
      const cents=Math.round((limits[key]||0)*100);
      const total=weeks.flatMap(w=>w[i+2]).reduce((a,b)=>a+b,0);
      let used=0,weight=0;
      for(const w of weeks)w[i+2]=w[i+2].map(v=>{
        weight+=v;
        const next=Math.round(weight*cents/total), value=next-used;
        used=next;
        return value/100;
      }).filter(Boolean);
    });
    result.push(...weeks);
  }
  return joinNewYear(result);
}
function coupons(rows,date,settings={}){
  return schedule(settings).map(([start,end,...limits])=>{
    const items=limits.map(values=>({values,count:values.length,cap:values.reduce((a,b)=>a+b,0),spent:0,visits:[]}));
    const visits=new Map();
    const december=start==='2026-12-28';
    const bars=[],mobility=[],other=[],subscriptions=[];
    let barsBefore=0,barsAfter=0;
    const ceiling=december?[28,29,30,31].reduce((n,d)=>n+Math.round((settings.berlin?.['2026-12-'+d]||0)*100),0):null;
    let dinner=false;
    for(const r of rows){
      if(r.day>date||!(r.eur<0)||r.category==='Trip')continue;
      const type=walletSide(r);
      const purchase={day:r.day,name:r.commerce||'Compra',card:r.card||'',cents:Math.round(-100*r.eur)};
      if(type==='subscription'){
        if(r.day.slice(0,7)===start.slice(0,7))subscriptions.push(purchase);
        continue;
      }
      if(type==='mobility'){
        if(transportMonth(r.day)===transportMonth(start))mobility.push(purchase);
        continue;
      }
      if(type==='bars'){
        if(r.day>=start&&r.day<=end)bars.push(purchase);
        else if(transportMonth(r.day)===transportMonth(start)){
          if(r.day<start)barsBefore+=purchase.cents;else barsAfter+=purchase.cents;
        }
        continue;
      }
      if(r.day<start||r.day>end)continue;
      // The late dinner was already deducted before setting the Dec 28–31 envelope.
      if(!dinner&&r.day==='2026-12-28'&&/uber\s*eats/i.test(r.commerce)&&Math.round(-100*r.eur)===1818){dinner=true;continue}
      const i=group(r);
      if(i<0){
        if(december&&r.day<'2027-01-01'&&!['Income','Finance','Not Considered','Transfer'].includes(r.category))other.push(purchase);
        continue;
      }
      const key=JSON.stringify([i,r.day,r.card,(r.commerce||'').trim().toLowerCase()]);
      if(!visits.has(key)){
        const v={day:r.day,name:r.commerce,cents:0};
        visits.set(key,v);
        items[i].visits.push(v);
      }
      const cents=Math.round(-100*r.eur);
      visits.get(key).cents+=cents;
      items[i].spent+=cents;
    }
    for(const item of items)item.visits.sort((a,b)=>a.day.localeCompare(b.day)||a.cents-b.cents||a.name.localeCompare(b.name));
    const order=settings.walletFunding?.[start]||{};
    return {start,end,items,bars,mobility,other,subscriptions,ceiling,barsBefore,barsAfter,barsCap:Math.round(100*(settings.months?.[transportMonth(start)]?.Bares||0)),transportCap:Math.round(100*(settings.months?.[transportMonth(start)]?.['Transporte variable']??80)),
      balances:settings.walletOverview?.balances,
      outlook:settings.walletOverview?.periods?.[start.slice(0,7)],
      monthLimits:settings.months?.[start.slice(0,7)],
      monthCap:december?null:Object.values(settings.months?.[start.slice(0,7)]||{}).reduce((a,b)=>a+Math.round(b*100),0),
      goal:settings.budgetGoals?.[start.slice(0,7)],
      swaps:order.swaps||{},counts:order.counts||{},revision:order.revision||'',
      funding:{bars:order.bars,delivery:order.delivery}};
  });
}
module.exports={sql,coupons,plan,schedule};
