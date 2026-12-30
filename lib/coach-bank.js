const {getWeek}=require('./dates');
const {computeAmounts,mappingFor,ALL_CATEGORIES}=require('./categories');
const cards={Amex:'Interbank AMEX 6765',Premia:'Interbank Premia'};
const categories={Supermercado:'Groceries',Restaurantes:'Food',Bares:'Food',Delivery:'Delivery',
  'Transporte variable':'Transport',Suscripciones:'Subscription',Hogar:'Housing',Ropa:'Clothing',
  Entretenimiento:'Entertainment',Deporte:'Health','Salud y seguros':'Health','Compras online':'Online Shopping'};
function bankRow(x){
  if(!x.trip&&x.category==='Berlín')throw Error('category');
  const category=x.trip?'Trip':Object.hasOwn(categories,x.category)?categories[x.category]:ALL_CATEGORIES.includes(x.category)?x.category:'Other';
  return {...x,bankCard:Object.hasOwn(cards,x.account)?cards[x.account]:x.account,bankCategory:category,
    ...mappingFor(category),week:getWeek(x.date),...computeAmounts(-x.eur,x.currency.toLowerCase(),-x.amount)};
}
// Serialise concurrent mobile confirmations with one mutation of the singleton settings row.
// Conflicting transactions abort together, so a retry never leaves just one ledger updated.
const sql=`BEGIN TRANSACTION;
UPDATE cashflow.coach_settings SET settings=settings WHERE TRUE;
ASSERT (SELECT COUNT(DISTINCT id) FROM cashflow.coach_ledger)=@expected
 AS 'Shared ledger changed. Review again';
CREATE TEMP TABLE incoming AS
SELECT JSON_VALUE(j,'$.payer') payer,JSON_VALUE(j,'$.source') origin,JSON_VALUE(j,'$.reference') purchase_ref,
 IFNULL(JSON_VALUE(j,'$.distinctPurchase'),'false')='true' separate_purchase,
 JSON_VALUE(j,'$.id') id,CAST(JSON_VALUE(j,'$.date') AS DATE) dt,
 NULLIF(JSON_VALUE(j,'$.city'),'') city,JSON_VALUE(j,'$.expenseGroup') expense_group,
 JSON_VALUE(j,'$.expenseDetail') expense_detail,
 JSON_VALUE(j,'$.account') account,JSON_VALUE(j,'$.merchant') merchant,JSON_VALUE(j,'$.category') category,
 CAST(JSON_VALUE(j,'$.amount') AS NUMERIC) amount,JSON_VALUE(j,'$.currency') currency,
 CAST(JSON_VALUE(j,'$.eur') AS NUMERIC) eur,JSON_VALUE(j,'$.status') status,CURRENT_TIMESTAMP() changed,
 JSON_VALUE(j,'$.bankCard') card,JSON_VALUE(j,'$.bankCategory') bank_category,
 JSON_VALUE(j,'$.finance_class') fc,JSON_VALUE(j,'$.finance_category') fcat,JSON_VALUE(j,'$.week') wk,
 CAST(JSON_VALUE(j,'$.usd_amount') AS FLOAT64) usd,CAST(JSON_VALUE(j,'$.pen_amount') AS FLOAT64) pen
FROM UNNEST(JSON_QUERY_ARRAY(@batch)) j;
MERGE cashflow.data_bank_native b USING incoming s ON b.id=CONCAT('coach:',s.id)
 OR (NOT s.separate_purchase AND NOT STARTS_WITH(IFNULL(b.id,''),'coach:') AND b.date=s.dt AND b.card=s.card
 AND LOWER(TRIM(b.commerce))=LOWER(TRIM(s.merchant)) AND LOWER(b.currency_original_amount)=LOWER(s.currency)
 AND ROUND(b.original_amount,2)=-s.amount)
WHEN NOT MATCHED THEN INSERT
(id,date,card,commerce,category,subcategory,original_amount,currency_original_amount,pen_amount,usd_amount,eur_amount,month,week,finance_class,finance_category,loaded_at,city,expense_group,expense_detail)
VALUES(CONCAT('coach:',s.id),s.dt,s.card,s.merchant,s.bank_category,
 IF(s.bank_category='Trip',CONCAT(s.expense_group,' → ',s.expense_detail),s.category),-s.amount,LOWER(s.currency),s.pen,s.usd,-s.eur,DATE_TRUNC(s.dt,MONTH),s.wk,s.fc,s.fcat,s.changed,s.city,s.expense_group,s.expense_detail);
MERGE cashflow.coach_ledger t USING incoming s ON t.id=s.id
WHEN MATCHED AND t.status='pending' AND s.status='confirmed' THEN UPDATE SET status=s.status,changed=s.changed
WHEN NOT MATCHED THEN INSERT (id,dt,payer,origin,purchase_ref,account,merchant,category,amount,currency,eur,status,changed,city,expense_group,expense_detail)
VALUES(s.id,s.dt,s.payer,s.origin,s.purchase_ref,s.account,s.merchant,s.category,s.amount,s.currency,s.eur,s.status,s.changed,s.city,s.expense_group,s.expense_detail);
ASSERT NOT EXISTS (
 SELECT 1 FROM incoming s
 WHERE NOT EXISTS (SELECT 1 FROM cashflow.coach_ledger t WHERE t.id=s.id)
 OR NOT EXISTS (SELECT 1 FROM cashflow.data_bank_native b WHERE b.id=CONCAT('coach:',s.id)
    OR (NOT s.separate_purchase AND NOT STARTS_WITH(IFNULL(b.id,''),'coach:') AND b.date=s.dt AND b.card=s.card
    AND LOWER(TRIM(b.commerce))=LOWER(TRIM(s.merchant)) AND LOWER(b.currency_original_amount)=LOWER(s.currency)
    AND ROUND(b.original_amount,2)=-s.amount))
) AS 'Incomplete batch';
COMMIT TRANSACTION;`;
module.exports={bankRow,sql,berlinCategories:[...Object.keys(categories),'Otros','Family Support']};
