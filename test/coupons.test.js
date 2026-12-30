const test=require('node:test');
const assert=require('node:assert/strict');
const {coupons}=require('../lib/coupons');
const row={day:'2027-01-03',commerce:'REWE',card:'N26',category:'Groceries',eur:-12.25};
test('Enero 870 más los 132 de fin de diciembre',()=>{
 const jan=coupons([],row.day);
 assert.deepEqual([0,1,2].map(i=>jan.reduce(([n,b],w)=>[n+w.items[i].count,b+w.items[i].cap],[0,0])),[[18,544],[11,358],[3,100]]);
});
test('Una visita con cargos separados, otra tarjeta, viaje y semana siguiente',()=>{
 const w=coupons([row,row,{...row,card:'Amex'},{...row,category:'Trip'},{...row,day:'2027-01-04'},{...row,eur:12}],row.day);
 assert.equal(w[0].items[0].spent,3675);
 assert.equal(w[0].items[0].visits.length,2);
 assert.equal(w[1].items[0].spent,0);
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
 assert.deepEqual(a.open.map(p=>p.value),[3500,1400,6500,4400]);
 const b=allocateWeek(weeks[0],'2027-01-04');
 assert.equal(b.reserve,16900);
 assert.equal(b.open.length,0);
 assert.equal(allocateWeek(weeks[1],'2027-01-04').left,27500);
});
test('Intercambio y exceso no crean saldo',()=>{
 const day='2026-12-29';
 const w=coupons(['2026-12-28',day].map(d=>({...row,day:d,eur:-47,category:'Delivery'})),day)[0];
 assert.equal(allocateWeek(w,day).extra.length,1);
 const result=allocateWeek(w,day,{'0-0':2});
 assert.equal(result.extra.length,0);
 assert.equal(result.reserve,-1500);
 assert.equal(result.left,14700);
});
test('Cuatro cargos pequeños dejan el mismo saldo aunque cambie la tarjeta',()=>{
 const day='2026-12-28';
 const rows=[7,5,16,7].map((n,i)=>({...row,day,commerce:i?'REWE':'Kaufland',card:i<2?'Amex':'Premia',eur:-n}));
 const {flexible}=require('../wallet');
 const w=coupons(rows,day)[0];
 assert.equal(flexible(w,day).left,20600);
 assert.deepEqual(flexible(w,day).groups[0].values,[3100,3100,3100,3100]);
 assert.deepEqual(flexible(w,day,{},[3]).groups[0].values,[4134,4133,4133]);
 assert.equal(flexible(w,day).groups[1].available,3800);
});
test('El exceso en delivery descuenta del total sin crear dinero',()=>{
 const day='2026-12-28';
 const w=coupons([{...row,day,category:'Delivery',eur:-64.01}],day)[0];
 const a=require('../wallet').flexible(w,day);
 assert.equal(a.groups.flatMap(g=>g.values).reduce((a,b)=>a+b),17699);
});
test('Reconocer comercios de Berlín en el dictado',()=>{
 const {fixStores}=require('../lib/coach-reader');
 assert.equal(fixStores('Coflan, Rebe, Reve, Rebecca'),'Kaufland, REWE, REWE, Rebecca');
});
test('Lime y bares conservan cada cargo y separan el transporte del resto de diciembre',()=>{
 const day='2026-12-29';
 const buy=(commerce,category,detail,n)=>({day,commerce,category,detail,eur:-n,card:'Amex'});
 const list=[buy('Lime','Transport','Lime',.99),buy('Lime German','Other','Micromovilidad',1.50),
 buy('Otro','Other','Otro',10),buy('Test Pub','Other','Bares y Pubs',32),buy('Test','Other','Bares',10),
 buy('REWE','Groceries','',50),buy('Wolt','Other','Delivery',12),...Array(4).fill(buy('Lime','Transport','',1.50))];
 const w=coupons(list,day,{berlin:Object.fromEntries([28,29,30,31].map(d=>['2026-12-'+d,48.39]))})[0];
 const {flexible,transportBalance}=require('../wallet');
 assert.deepEqual(transportBalance(w),{cap:8000,spent:849,left:7151});
 const result=flexible(w,day);
 assert.equal(result.left,13700);
 assert.deepEqual(result.coverage[0].sources,[{i:1,cents:3800},{i:0,cents:400}]);
 w.funding={bars:0,delivery:0};
 assert.equal(flexible(w,day).groups[1].available,3800);
 assert.equal(flexible(w,day).left,13700);
});
test('Movilidad comparte el tope mensual y excluye viajes y abonos',()=>{
 const rows=['Lime','BVG abono','Uber Eats'].map(commerce=>({...row,category:'Transport',commerce}));
 const weeks=coupons([...rows,{...rows[0],category:'Trip'}],'2027-01-07');
 const {transportBalance}=require('../wallet');
 for(const w of weeks.slice(1))assert.equal(transportBalance(w).left,6775);
});
test('Apple and other purchases never reduce transport across the calendar boundary',()=>{
 const rows=[
  {day:'2026-12-28',commerce:'Apple',category:'Other',expenseGroup:'Suscripciones',eur:-12.44},
  {day:'2026-12-29',commerce:'Lime',category:'Transport',eur:-8.49},
  {day:'2027-01-01',commerce:'Apple',category:'Subscription',eur:-12.44},
  {day:'2027-01-02',commerce:'Lime',category:'Transport',eur:-2}
 ];
 const [dec,jan]=coupons(rows,'2027-01-02');
 const {transportBalance}=require('../wallet');
 assert.equal(dec.other.length,0);
 assert.equal(dec.subscriptions[0].cents,1244);
 assert.equal(jan.subscriptions.length,1);
 assert.deepEqual(transportBalance(dec),{cap:8000,spent:1049,left:6951});
 assert.deepEqual(transportBalance(jan),{cap:8000,spent:1049,left:6951});
});
test('Del 28 de diciembre al 3 de enero hay una sola semana y un solo saldo',()=>{
 const weeks=coupons([
  {...row,day:'2026-12-30',category:'Food',subcategory:'Bares',commerce:'Mutter Hoppe',eur:-92},
  {...row,day:'2027-01-02',eur:-20},
  {...row,day:'2026-12-30',category:'Clothing',commerce:'Zara',eur:-5},
  {...row,day:'2027-01-02',category:'Clothing',commerce:'Zara',eur:-7}
 ],'2027-01-02');
 assert.deepEqual([weeks[0].start,weeks[0].end,weeks[1].start],['2026-12-28','2027-01-03','2027-01-04']);
 assert.equal(allocateWeek(weeks[0],'2027-01-02').left,24100-9200-2000);
 assert.equal(allocateWeek(weeks[0],'2027-01-02').closed,false);
 assert.deepEqual(weeks[0].other.map(p=>p.cents),[500]);
});
