const test=require('node:test');
const assert=require('node:assert/strict');
const {coupons}=require('../lib/coupons');
const {daily}=require('../lib/coach');
const months={};
for(let i=1;i<=4;i++)months['2027-0'+i]={Supermercado:201.01,Restaurantes:123.34,Delivery:55.67,'Transporte variable':i*10,Hogar:0,'Sin asignar':20};
const settings={months,travel:{},pooledCategories:['Hogar']};
test('wallet covers every day and preserves each monthly allocation to the cent',()=>{
 const weeks=coupons([{category:'Transport',day:'2027-01-30',eur:-3}],'2027-04-30',settings);
 for(const [month,caps] of Object.entries(months)){
   const ws=weeks.filter(w=>w.start.startsWith(month));
   // The New Year week holds January 1–3 after its December coupons.
   const joined=month==='2027-01'?weeks[0]:null;
   let day=new Date(joined?'2027-01-04':month+'-01');
   for(const w of ws){
     assert.equal(w.start,day.toISOString().slice(0,10));
     assert.ok(w.end.startsWith(month));
     day=new Date(Date.parse(w.end)+86400000);
     assert.deepEqual(w.monthLimits,caps);
     assert.equal(w.monthCap,Object.values(caps).reduce((sum,n)=>sum+Math.round(n*100),0));
     assert.equal(w.transportCap,caps['Transporte variable']*100);
     assert.equal(w.mobility.length,month==='2027-01'?1:0);
   }
   assert.equal(day.getUTCDate(),1);
   if(joined)assert.deepEqual([joined.start,joined.end],['2026-12-28','2027-01-03']);
   for(const [i,key] of ['Supermercado','Restaurantes','Delivery'].entries())
     assert.equal([...(joined?.items[i].values.slice([3,1,0][i])||[]),...ws.flatMap(w=>w.items[i].values)].reduce((a,v)=>a+Math.round(v*100),0),Math.round(caps[key]*100));
 }
});
test('shared purchases count once and keep their original category',()=>{
 const row={date:'2027-01-01',category:'Hogar',eur:7};
 const result=daily(settings,[row],row.date);
 assert.equal(result.monthly.spent,7);
 assert.equal(result.categories.find(x=>x.category==='Sin asignar').remaining,13);
 assert.equal(row.category,'Hogar');
});
test('wallet selects the correct outlook and preserves the date of the last balance',()=>{
  const jan={fixed:{housing:500},income:1250},balances={N26:{date:'2026-12-29',amount:42,currency:'EUR'}};
  const weeks=coupons([],'2026-12-30',{...settings,walletOverview:{periods:{'2027-01':jan},balances}});
  assert.deepEqual(weeks[1].outlook,jan);
  assert.deepEqual(weeks[1].balances,balances);
  assert.equal(weeks.find(w=>w.start==='2027-02-01').outlook,undefined);
});
test('transport starts Dec 28, carries through January and resets February 1',()=>{
 const {transportBalance}=require('../wallet');
 const rides=['2026-12-27','2026-12-28','2027-01-01','2027-01-31','2027-02-01'].map(day=>({day,commerce:'Lime',category:'Transport',eur:-1}));
 const weeks=coupons(rides,'2027-02-01',settings);
 for(const week of weeks.filter(w=>w.start<'2027-02-01'))assert.equal(transportBalance(week).left,700);
 assert.equal(transportBalance(weeks.find(w=>w.start==='2027-02-01')).left,1900);
 const plan={...settings,berlin:{'2026-12-28':48.39}};
 const entries=[{merchant:'Lime',category:'Berlín',date:'2026-12-28',eur:1},{merchant:'Apple',category:'Suscripciones',date:'2026-12-28',eur:12.44}];
 assert.equal(daily(plan,entries,'2027-01-01').monthly.spent,1);
});
