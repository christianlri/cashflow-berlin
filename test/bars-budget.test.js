const test=require('node:test');
const assert=require('node:assert/strict');
const {coupons}=require('../lib/coupons');
const {daily}=require('../lib/coach');
const {flexible,barsBalance,transportBalance}=require('../wallet');
const months={'2027-01':{Supermercado:450,Restaurantes:320,Delivery:100,Bares:30,'Transporte variable':50}};
const buy=(day,commerce,category,subcategory,eur)=>({day,commerce,category,subcategory,eur:-eur});
test('bars spend their own budget first and only the excess uses food coupons',()=>{
 const date='2026-12-30';
 const rows=[buy('2026-12-29','Pub','Food','Bares',44.9),buy(date,'Mutter Hoppe','Food','Restaurantes',92),
  buy('2026-12-28','REWE','Groceries','',55.47),buy(date,'Wolt','Delivery','',12.77),buy(date,'Lime','Transport','',11.49)];
 const before=flexible(coupons(rows,date,{months:{'2027-01':{...months['2027-01'],Bares:0}}})[0],date);
 const [w]=coupons(rows,date,{months}),after=flexible(w,date);
 assert.equal(before.left,3586);
 assert.deepEqual([after.left,after.cap,after.spent],[6586,27100,20514]);
 assert.deepEqual(after.groups.map(g=>g.available),[3463,0,3123]);
 assert.deepEqual(after.coverage.find(c=>c.kind==='bars').sources,[{i:0,cents:1490}]);
 assert.equal(barsBalance(w).left,-1490);
 assert.equal(transportBalance(w).left,3851);
});
test('the bars balance carries across weeks, never covers a cent twice and resets in February',()=>{
 const settings={months:{...months,'2027-02':{Supermercado:1,Bares:30}}},date='2027-02-02';
 const rows=['2027-01-02','2027-01-06','2027-01-20'].map(d=>buy(d,'Pub','Food','Bares',20)).concat(buy('2026-12-27','Pub','Food','Bares',9));
 const weeks=coupons(rows,date,settings);
 const jan=weeks.filter(w=>w.start<'2027-02-01');
 for(const w of jan)assert.equal(barsBalance(w).left,-3000);
 assert.deepEqual(jan.map(w=>barsBalance(w).covered),[2000,1000,0,0,0]);
 assert.equal(barsBalance(weeks.find(w=>w.start==='2027-02-01')).left,3000);
});
test('the daily report counts late December bars in the January budget only when it exists',()=>{
 const day='2026-12-29',row={merchant:'Pub',category:'Bares',date:day,eur:44.9};
 const plan={months,travel:{},berlin:{[day]:48.39}};
 const jan=daily(plan,[row],'2027-01-01');
 assert.equal(jan.categories.find(c=>c.category==='Bares').spent,44.9);
 assert.equal(jan.categories.find(c=>c.category==='Transporte variable').spent,0);
 // A December day still lists everything bought that day, as it does for transport.
 assert.equal(daily(plan,[row],day).categories[0].spent,44.9);
 const old={...plan,months:{'2027-01':{...months['2027-01'],Bares:0}}};
 assert.equal(daily(old,[row],'2027-01-01').categories.find(c=>c.category==='Bares').spent,0);
});
