const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize}=require('../lib/coach');
const js=require('node:fs').readFileSync(require.resolve('../coach.js'),'utf8');
const {purchaseAmount,simpleNote}=require('node:vm').runInNewContext(
  js.slice(js.indexOf('function purchaseAmount'),js.indexOf('function draftRows'))+
  js.slice(js.indexOf('function simpleNote'),js.indexOf("by('interpret').onclick"))+
  '({purchaseAmount,simpleNote})',{by:()=>({options:[{value:'Premia'}]})});
test('Manual debit amounts accept common decimal formats and reject invalid prices',()=>{
  for(const s of ['12.77','12,77','-12.77','−12,77'])assert.equal(purchaseAmount(s),12.77);
  for(const s of ['','0','12.777','12,7.7','100001'])assert.ok(Number.isNaN(purchaseAmount(s)));
});
test('A single Wolt purchase on Premia passes the actual Berlin record validator',()=>{
  const date='2026-12-30';
  const [x]=simpleNote('Acabamos de gastar en Wolt 12.77 euros desde la premia',date).items;
  const row=normalize({...x,source:'Manual',category:'Berlín'},{travel:{},months:{},berlin:{[date]:45}});
  assert.equal(row.eur,12.77);
  assert.equal(row.account,'Premia');
  assert.equal(row.expenseDetail,'Delivery');
  assert.equal(row.expenseGroup,'Alimentación');
  for(const note of ['Devolución Wolt 12,77 euros Premia','Wolt 12 euros Premia y 4 euros Amex','Ayer Wolt 12 euros Premia'])assert.equal(simpleNote(note,date),null);
});
