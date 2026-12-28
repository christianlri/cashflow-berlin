// One source for mobile, MCP and bank imports. A coach confirmation keeps its bank ID.
const sql = `SELECT CAST(date AS STRING) AS day, card, commerce, category,
 subcategory, expense_detail AS detail, eur_amount AS eur
 FROM cashflow.data_bank_native
 WHERE date BETWEEN DATE '2026-12-28' AND LEAST(CURRENT_DATE('Europe/Berlin'), DATE '2027-01-31')
 QUALIFY id IS NULL OR ROW_NUMBER() OVER(PARTITION BY id ORDER BY loaded_at DESC)=1`;

const plan = [
  ['2026-12-28','2026-12-31', [3,94],[1,38],[0,0]],
  ['2027-01-01','2027-01-03', [1,65],[0,0],[1,44]],
  ['2027-01-04','2027-01-10', [4,160],[3,115],[0,0]],
  ['2027-01-11','2027-01-17', [2,45],[3,87],[1,28]],
  ['2027-01-18','2027-01-24', [4,90],[2,58],[1,28]],
  ['2027-01-25','2027-01-31', [4,90],[2,60],[0,0]]
];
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
function coupons(rows,date){
  return plan.map(([start,end,...limits])=>{
    const items=limits.map(([count,cap])=>({count,cap,spent:0,visits:[]}));
    const visits=new Map();
    for(const r of rows){
      if(r.day<start||r.day>end||r.day>date||!(r.eur<0))continue;
      // The late dinner was already deducted before setting the Dec 28–31 envelope.
      if(r.day==='2026-12-28'&&/uber\s*eats/i.test(r.commerce)&&Math.round(-100*r.eur)===1818)continue;
      const i=group(r);
      if(i<0)continue;
      const key=JSON.stringify([i,r.day,r.card,r.commerce.trim().toLowerCase()]);
      if(!visits.has(key)){
        const v={day:r.day,name:r.commerce,cents:0};
        visits.set(key,v);
        items[i].visits.push(v);
      }
      const cents=Math.round(-100*r.eur);
      visits.get(key).cents+=cents;
      items[i].spent+=cents;
    }
    return {start,end,items};
  });
}
module.exports={sql,coupons};
