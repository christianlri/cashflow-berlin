const test=require('node:test');
const assert=require('node:assert/strict');
const {coupons,schedule}=require('../lib/coupons');
const {allocateWeek,flexible}=require('../wallet');
const settings={
  months:{'2027-01':{Supermercado:451.44,Restaurantes:281.37,Delivery:100,Bares:30,'Transporte variable':50},
    '2027-02':{Supermercado:450,Restaurantes:250,Delivery:80}},
  weekPlan:{
    '2027-01-01':{Supermercado:[65,15.44],Restaurantes:[26,22.19],Delivery:[44]},
    '2027-01-04':{Supermercado:[81,15],Restaurantes:[26,26]},
    '2027-01-11':{Supermercado:[50,45],Restaurantes:[25.63,25.63,25.63],Delivery:[28]},
    '2027-01-18':{Supermercado:[45,45],Restaurantes:[25.63,25.63],Delivery:[28]},
    '2027-01-25':{Supermercado:[45,45],Restaurantes:[25.63,27.40]}
  }
};
const cents=w=>w.slice(2).map(v=>v.reduce((n,x)=>n+Math.round(x*100),0));
test('planned weeks keep their exact coupons and add up to the monthly limits',()=>{
  const weeks=schedule(settings);
  const week=weeks.find(w=>w[0]==='2027-01-04');
  assert.deepEqual(week.slice(2),[[81,15],[26,26],[]]);
  assert.deepEqual(weeks.filter(w=>w[0]>='2027-01-04'&&w[0]<'2027-02').map(w=>cents(w).reduce((a,b)=>a+b)),[14800,19989,16926,14303]);
  // The New Year week also holds 94 + 38 EUR of December coupons.
  const total=weeks.filter(w=>w[0]<'2027-02').map(cents).reduce((a,w)=>a.map((n,i)=>n+w[i]),[-9400,-3800,0]);
  assert.deepEqual(total,[45144,28137,10000]);
});
test('a changed monthly limit scales the plan and other months ignore it',()=>{
  const half={...settings,months:{...settings.months,'2027-01':{...settings.months['2027-01'],Supermercado:225.72}}};
  assert.deepEqual(schedule(half).find(w=>w[0]==='2027-01-04')[2],[40.5,7.5]);
  const feb=s=>schedule(s).filter(w=>w[0]>='2027-02');
  assert.deepEqual(feb(settings),feb({months:settings.months}));
});
test('bars beyond their own budget use the planned restaurant coupons',()=>{
  const buy=(day,eur)=>({day,commerce:'Pub',category:'Food',subcategory:'Bares',eur:-eur});
  const date='2027-01-09';
  const week=coupons([buy('2026-12-29',44.9),buy('2027-01-05',26),buy(date,26)],date,settings).find(w=>w.start==='2027-01-04');
  const result=flexible(week,date);
  assert.deepEqual(result.groups.map(g=>g.available),[9600,0,0]);
  assert.equal(allocateWeek(week,date).left,9600);
});
