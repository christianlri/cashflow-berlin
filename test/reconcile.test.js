const test=require('node:test');
const assert=require('node:assert/strict');
const {review}=require('../lib/reconcile');
const x={id:'a',payer:'Meli',source:'Apple Pay',date:'2026-12-28',account:'Amex',merchant:'REWE',currency:'EUR',amount:7,eur:7,status:'confirmed'};
test('Overlapping screenshots only add one debit',()=>{
 const r=review([x,x],[]);
 assert.deepEqual(r.checks.map(c=>c.state),['new','duplicate']);
 assert.equal(r.accepted.length,1);
 assert.equal(r.checks[1].matches[0].batchRow,1);
 assert.equal(review([x],[x]).accepted.length,0);
});
test('Check Interbank across midnight with another currency',()=>{
 const bank={...x,id:'bank:x',date:'2026-12-27',merchant:'Rewe Market 12',account:'Interbank AMEX 6765',amount:30,currency:'PEN',eur:7.02};
 const r=review([x],[bank]);
 assert.equal(r.checks[0].state,'review');
 assert.equal(r.accepted.length,0);
 const distinct={...x,separate:r.checks[0].token};
 assert.equal(review([distinct],[bank]).accepted.length,1);
 assert.equal(review([distinct],[bank,{...bank,id:'bank:y'}]).accepted.length,0);
});
test('Two payers can distinguish genuine separate charges on the same card',()=>{
 const other={...x,payer:'Christian'};
 assert.equal(review([other],[x]).checks[0].state,'conflict');
 other.id='b';
 const a=review([other],[x]);
 assert.equal(a.checks[0].state,'review');
 const b=review([{...other,separate:a.checks[0].token}],[x]);
 assert.equal(b.accepted[0].payer,'Christian');
 assert.equal(b.accepted[0].distinctPurchase,true);
});
test('Pending settlement does not change owner',()=>{
 assert.equal(review([x],[{...x,status:'pending'}]).checks[0].state,'settle');
 assert.equal(review([x],[{...x,payer:'Christian',status:'pending'}]).checks[0].state,'conflict');
});
