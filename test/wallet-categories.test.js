const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,daily}=require('../lib/coach');
const {bankRow}=require('../lib/coach-bank');
const {coupons}=require('../lib/coupons');
const {flexible,transportBalance}=require('../wallet');
const date='2026-12-29';
const plan={travel:{},months:{},berlin:{[date]:50}};
const input={date,category:'Berlín',currency:'EUR',amount:3,account:'Premia'};
test('Berlin notes, screenshots and old draft labels resolve before writing both tables',()=>{
 for(const [merchant,category,bank] of [
  ['Asia-Mekong Supermarket','Supermercado','Groceries'],['BioMarkt','Supermercado','Groceries'],
  ['The Castle Pub','Bares','Food'],['Kodex Bierhaus','Bares','Food'],
  ['Lime German* Ride','Transporte variable','Transport'],['Wolt','Delivery','Delivery'],
  ['Spotify','Suscripciones','Subscription']
 ]){
   const row=normalize({...input,merchant},plan);
   assert.equal(row.category,category);
   assert.equal(row.city,'Berlín');
   assert.equal(bankRow(row).bankCategory,bank);
   assert.equal(normalize({...input,merchant,category},plan).id,row.id);
   assert.equal(daily(plan,[row],date).categories[0].spent,3);
 }
});
test('use known detail, require a choice for unknown generic charges and preserve trips',()=>{
 const x={...input,merchant:'Unknown'};
 assert.throws(()=>normalize(x,plan),/category/);
 assert.throws(()=>bankRow(x),/category/);
 assert.equal(normalize({...x,expenseDetail:'Bares y Pubs'},plan).category,'Bares');
 assert.equal(normalize({...x,expenseDetail:'Micromovilidad'},plan).category,'Transporte variable');
 const trip=normalize({...x,category:'Viaje',merchant:'BioMarkt'},{months:{},travel:{[date]:30}});
 assert.equal(bankRow(trip).bankCategory,'Trip');
});
test('bank reporting and weekly funding are independent',()=>{
 const rows=['The Castle Pub','BioMarkt','Lime','Wolt'].map(merchant=>{
   const r=bankRow(normalize({...input,merchant},plan));
   return {day:date,commerce:merchant,category:r.bankCategory,subcategory:r.category,detail:r.expenseDetail,eur:-r.eur};
 });
 const w=coupons(rows,date,plan)[0];
 assert.deepEqual(w.items.map(x=>x.spent),[300,0,300]);
 assert.equal(w.bars.length,1);
 assert.equal(transportBalance(w).spent,300);
 assert.equal(flexible(w,date).spent,900);
});
