const rules=[
  [/starbucks|coffee|caf[eé](?:ter[ií]a)?\b/,'Alimentación','Cafeterías'],
  [/uber eats|deliveroo|wolt|delivery/,'Alimentación','Delivery'],
  [/supermercado|biomarkt|asia[- ]mekong|supermarket|groceries|franprix|monoprix|albert heijn|kaufland|rewe|lidl|aldi/,'Alimentación','Supermercado'],
  [/waterhuis|bierhaus|castle pub|kilkenny|cervezas|bares|irish pub/,'Alimentación','Bares'],
  [/waffle|gaufre|papas fritas|frites/,'Alimentación','Snacks'],
  [/desayuno|comida en el camino/,'Alimentación',null],
  [/burger king|mcdonald|kfc|five guys/,'Alimentación','Comida rápida'],
  [/chartier|plumeau|restaurante|\bfood\b/,'Alimentación','Restaurantes'],
  [/navigo|bvg|metro/,'Transporte','Transporte público'],
  [/uber|taxi|bolt/,'Transporte','Taxi'],
  [/lime/,'Transporte','Micromovilidad'],
  [/transport/,'Transporte','Transporte local'],
  [/crucero|museo|entradas|entertainment/,'Entretenimiento','Actividades'],
  [/consigna|locker|bounce/,'Equipaje','Consigna'],
  [/airbnb|hotel/,'Alojamiento','Hospedaje'],
  [/clothing|ropa|zara/,'Compras','Ropa']
];
function classify(x,plan){
  const label=plan.trip?.[x.date]?.[0]||'';
  const destination=label.split(' · ')[0].replace(/^(Llegada a |Regreso a )/i,'');
  const rule=[x.merchant,x.category,x.kind].filter(Boolean)
    .map(s=>rules.find(([re])=>re.test(s.toLowerCase()))).find(Boolean);
  const generic=['Viaje','Berlín','Other','Margen'].includes(x.category);
  return {
    city:x.city||destination||(!plan.travel[x.date]?'Berlín':''),
    expenseGroup:x.expenseGroup||rule?.[1]||(generic?'Otros':x.category),
    expenseDetail:x.expenseDetail||rule?.[2]||(generic?'Por revisar':x.category)
  };
}
function suggest(row){
  const known=rules.find(([re])=>re.test(row.merchant.toLowerCase()));
  if(known&&known[2])return {...row,expenseGroup:known[1],expenseDetail:known[2]};
  return row;
}
module.exports={classify,suggest};
