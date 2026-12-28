const test=require('node:test');
const assert=require('node:assert/strict');
const {coupons}=require('../lib/coupons');
const row={day:'2027-01-03',commerce:'REWE',card:'N26',category:'Groceries',eur:-12.25};
test('Enero 870, 15/10/3',()=>{
 const jan=coupons([],row.day).slice(1);
 assert.deepEqual([0,1,2].map(i=>jan.reduce(([n,b],w)=>[n+w.items[i].count,b+w.items[i].cap],[0,0])),[[15,450],[10,320],[3,100]]);
});
test('Una visita con cargos separados, otra tarjeta, viaje y semana siguiente',()=>{
 const w=coupons([row,row,{...row,card:'Amex'},{...row,category:'Trip'},{...row,day:'2027-01-04'},{...row,eur:12}],row.day);
 assert.equal(w[1].items[0].spent,3675);
 assert.equal(w[1].items[0].visits.length,2);
 assert.equal(w[2].items[0].spent,0);
});
test('Cena ya descontada y registro genérico de Berlín',()=>{
 const dinner={...row,day:'2026-12-28',category:'Other',detail:'Delivery',commerce:'Uber Eats P',eur:-18.18};
 const w=coupons([dinner,{...dinner,eur:-20},{...dinner,category:'Food',detail:'Restaurantes',commerce:'Mostro'}],dinner.day);
 assert.deepEqual(w[0].items.map(x=>x.spent),[0,1818,2000]);
});
