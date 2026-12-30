// One source for mobile, MCP and bank imports. A coach confirmation keeps its bank ID.
const sql = `SELECT CAST(date AS STRING) AS day, card, commerce, category,
 subcategory, expense_detail AS detail, eur_amount AS eur
 FROM cashflow.data_bank_native
 WHERE date BETWEEN DATE '2026-12-28' AND LEAST(CURRENT_DATE('Europe/Berlin'), DATE '2027-01-31')
 QUALIFY id IS NULL OR ROW_NUMBER() OVER(PARTITION BY id ORDER BY loaded_at DESC)=1`;

const plan = [
  ['2026-12-28','2026-12-31', [35,14,45],[38],[]],
  ['2027-01-01','2027-01-03', [65],[],[44]],
  ['2027-01-04','2027-01-10', [28,52,20,60],[40,42,33],[]],
  ['2027-01-11','2027-01-17', [33,12],[29,29,29],[28]],
  ['2027-01-18','2027-01-24', [33,12,33,12],[29,29],[28]],
  ['2027-01-25','2027-01-31', [33,12,33,12],[29,31],[]]
];
const {walletSide}=require('../wallet');
function group(r){
  if(r.category==='Trip'||r.subcategory==='Bares'||r.detail==='Bares')return -1;
  if(r.category==='Groceries')return 0;
  if(r.category==='Delivery')return 2;
  if(['Other','Berlín','Food','Restaurants'].includes(r.category)){
    if(r.detail==='Delivery')return 2;
    if(r.detail==='Supermercado')return 0;
    if(['Restaurantes','Comida rápida','Cafeterías'].includes(r.detail))return 1;
    if(['Food','Restaurants'].includes(r.category))return 1;
  }
  return -1;
}
function coupons(rows,date,settings={}){
  return plan.map(([start,end,...limits])=>{
    const items=limits.map(values=>({values,count:values.length,cap:values.reduce((a,b)=>a+b,0),spent:0,visits:[]}));
    const visits=new Map();
    const december=start==='2026-12-28';
    const bars=[],mobility=[],other=[];
    const ceiling=december?[28,29,30,31].reduce((n,d)=>n+Math.round((settings.berlin?.['2026-12-'+d]||0)*100),0):null;
    let dinner=false;
    for(const r of rows){
      if(r.day>date||!(r.eur<0)||r.category==='Trip')continue;
      const type=walletSide(r);
      const purchase={day:r.day,name:r.commerce||'Compra',card:r.card||'',cents:Math.round(-100*r.eur)};
      if(type==='mobility'&&r.day>= (december?start:'2027-01-01')&&r.day<=(december?end:'2027-01-31')){
        mobility.push(purchase);continue;
      }
      if(r.day<start||r.day>end)continue;
      if(type==='bars'){bars.push(purchase);continue}
      // The late dinner was already deducted before setting the Dec 28–31 envelope.
      if(!dinner&&r.day==='2026-12-28'&&/uber\s*eats/i.test(r.commerce)&&Math.round(-100*r.eur)===1818){dinner=true;continue}
      const i=group(r);
      if(i<0){
        if(december&&!['Income','Finance','Not Considered','Transfer'].includes(r.category))other.push(purchase);
        continue;
      }
      const key=JSON.stringify([i,r.day,r.card,(r.commerce||'').trim().toLowerCase()]);
      if(!visits.has(key)){
        const v={day:r.day,name:r.commerce,cents:0};
        visits.set(key,v);
        items[i].visits.push(v);
      }
      const cents=Math.round(-100*r.eur);
      visits.get(key).cents+=cents;
      items[i].spent+=cents;
    }
    for(const item of items)item.visits.sort((a,b)=>a.day.localeCompare(b.day)||a.cents-b.cents||a.name.localeCompare(b.name));
    const order=settings.walletFunding?.[start]||{};
    return {start,end,items,bars,mobility,other,ceiling,transportCap:december?null:8000,
      funding:{bars:order.bars,delivery:order.delivery}};
  });
}
module.exports={sql,coupons,plan};
