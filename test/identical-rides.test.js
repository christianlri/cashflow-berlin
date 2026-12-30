const test=require('node:test');
const assert=require('node:assert/strict');
const store=require('../lib/coach-store');
const {today}=require('../lib/coach');
const handler=require('../api/mcp');
const date=today();
const plan={travel:{},months:{},berlin:{[date]:50},rates:{Premia:4,USD:1}};
const ride={date,account:'Premia',payer:'Meli',source:'Manual',merchant:'Lime',category:'Transporte variable',currency:'EUR',amount:1.5};
const dinner={...ride,merchant:'Mutter Hoppe',category:'Restaurantes',amount:92};
async function call(args){
  let status,body;
  const res={setHeader(){},status(n){status=n;return this},json(v){body=v;return this},end(){}};
  await handler({method:'POST',headers:{authorization:'Bearer '+'a'.repeat(48)},body:{action:'record',args}},res);
  return {status,body};
}
test('two identical rides that resemble an earlier one save together, once',async t=>{
  // An earlier similar ride keeps both new ones in "review" with the same id.
  const ledger=[{id:'earlier',date,account:'Premia',merchant:'Lime',currency:'EUR',amount:1.5,eur:1.5,payer:'Meli',category:'Transporte variable'}];
  t.mock.method(store,'auth',async()=>plan);
  t.mock.method(store,'ledger',async()=>[...ledger]);
  t.mock.method(store,'imported',async()=>[]);
  t.mock.method(store,'sync',async()=>{});
  const save=t.mock.method(store,'save',async rows=>{ledger.push(...rows)});
  const items=[ride,ride,dinner];
  const preview=await call({items,confirm:false});
  assert.deepEqual(preview.body.checks.map(c=>c.state),['review','review','new']);
  const selection=preview.body.checks.map(({state,token},index)=>({index,state,token}));
  const saved=await call({items,selection,confirm:true});
  assert.equal(saved.status,200,saved.body.error);
  assert.equal(saved.body.changes,3);
  const rows=save.mock.calls[0].arguments[0];
  assert.equal(new Set(rows.map(r=>r.id)).size,3);
  assert.deepEqual(rows.map(r=>r.distinctPurchase),[true,true,false]);
  // Resubmitting after a lost response must not write twice.
  assert.equal((await call({items,selection,confirm:true})).status,400);
  assert.equal(save.mock.callCount(),1);
});
