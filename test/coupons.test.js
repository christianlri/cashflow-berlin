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
const {allocateWeek}=require('../wallet');
test('Ahorro al cierre, sin arrastre, y cupón más pequeño suficiente',()=>{
 const day='2026-12-29';
 const weeks=coupons([{...row,day,eur:-40},{...row,day,category:'Food',commerce:'KFC',eur:-32}],day);
 const a=allocateWeek(weeks[0],day);
 assert.equal(a.reserve,1100);
 assert.deepEqual(a.open.map(p=>p.value),[3500,1400]);
 const b=allocateWeek(weeks[0],'2027-01-01');
 assert.equal(b.reserve,6000);
 assert.equal(b.open.length,0);
 assert.equal(allocateWeek(weeks[1],'2027-01-01').left,10900);
});
test('Intercambio y exceso no crean saldo',()=>{
 const day='2026-12-29';
 const w=coupons([{...row,day,eur:-39,category:'Delivery'}],day)[0];
 assert.equal(allocateWeek(w,day).extra.length,1);
 const result=allocateWeek(w,day,{'0-0':2});
 assert.equal(result.extra.length,0);
 assert.equal(result.reserve,-400);
 assert.equal(result.left,9300);
});
test('Cuatro cargos pequeños dejan el mismo saldo aunque cambie la tarjeta',()=>{
 const day='2026-12-28';
 const rows=[7,5,16,7].map((n,i)=>({...row,day,commerce:i?'REWE':'Kaufland',card:i<2?'Amex':'Premia',eur:-n}));
 const {flexible}=require('../wallet');
 const w=coupons(rows,day)[0];
 assert.equal(flexible(w,day).left,9700);
 assert.deepEqual(flexible(w,day).groups[0].values,[2950,2950]);
 assert.deepEqual(flexible(w,day,{},[3]).groups[0].values,[1967,1967,1966]);
 assert.equal(flexible(w,day).groups[1].available,3800);
});
test('El exceso en delivery descuenta del total sin crear dinero',()=>{
 const day='2026-12-28';
 const w=coupons([{...row,day,category:'Delivery',eur:-20.01}],day)[0];
 const a=require('../wallet').flexible(w,day);
 assert.equal(a.groups.flatMap(g=>g.values).reduce((a,b)=>a+b),11199);
});
test('Reconocer comercios de Berlín en el dictado',()=>{
 const {fixStores}=require('../lib/coach-reader');
 assert.equal(fixStores('Coflan, Rebe, Reve, Rebecca'),'Kaufland, REWE, REWE, Rebecca');
});
