const {BigQuery}=require('@google-cloud/bigquery');
const {GoogleAuth}=require('google-auth-library');
const {sha,snapshot}=require('./coach');
const {timingSafeEqual}=require('node:crypto');
const credentials=()=>JSON.parse(process.env.GCP_CREDENTIALS);
let client;
async function query(query,params={},maximumBytesBilled='50000000') {
  client??=new BigQuery({projectId:process.env.GCP_PROJECT_ID,credentials:credentials()});
  const [rows]=await client.query({location:'US',query,params,maximumBytesBilled});
  return rows;
}
async function auth(key){
  if(!/^[a-zA-Z0-9_-]{48}$/.test(key||''))return null;
  client??=new BigQuery({projectId:process.env.GCP_PROJECT_ID,credentials:credentials()});
  const [rows]=await client.dataset('cashflow').table('coach_settings').getRows({maxResults:2,autoPaginate:false});
  if(rows.length!==1||!timingSafeEqual(Buffer.from(sha(key)),Buffer.from(rows[0].owner_hash)))return null;
  return JSON.parse(rows[0].settings);
}
async function ledger(){
  return query(`SELECT id,CAST(dt AS STRING) AS date,payer,origin AS source,purchase_ref AS reference,account,merchant,category,CAST(amount AS FLOAT64) amount,
    currency,CAST(eur AS FLOAT64) eur,status,city,expense_group AS expenseGroup,expense_detail AS expenseDetail FROM cashflow.coach_ledger
    QUALIFY ROW_NUMBER() OVER (PARTITION BY id ORDER BY (status='confirmed') DESC,changed DESC)=1`);
}
async function imported(items){
  const dates=items.map(x=>x.date).sort();
  return query(`SELECT CONCAT('bank:',COALESCE(id,CAST(FARM_FINGERPRINT(TO_JSON_STRING(t)) AS STRING))) id,
    CAST(date AS STRING) date,card account,commerce merchant,ABS(original_amount) amount,
    UPPER(currency_original_amount) currency,ABS(eur_amount) eur,'Banco' source
    FROM cashflow.data_bank_native t
    WHERE date BETWEEN DATE_SUB(DATE(@first),INTERVAL 1 DAY) AND DATE_ADD(DATE(@last),INTERVAL 1 DAY)
    AND NOT STARTS_WITH(IFNULL(id,''),'coach:') AND eur_amount<0 AND commerce IS NOT NULL AND card IS NOT NULL`,
    {first:dates[0],last:dates.at(-1)});
}
async function save(items,expected){
  const {bankRow,sql}=require('./coach-bank');
  // BigQuery charges the script budget cumulatively across statements.
  await query(sql,{expected,batch:JSON.stringify(items.map(bankRow))},'200000000');
}
async function enroll(fingerprint){
  await query('INSERT INTO cashflow.coach_devices VALUES (@fingerprint,TIMESTAMP_ADD(CURRENT_TIMESTAMP(),INTERVAL 90 DAY),CURRENT_TIMESTAMP())',{fingerprint});
}
async function revoke(key){
  if(key)await query('DELETE FROM cashflow.coach_devices WHERE fingerprint=@fp',{fp:sha(key)});
}
async function device(key){
  if(!key)return null;
  const rows=await query('SELECT settings FROM cashflow.coach_settings WHERE EXISTS (SELECT 1 FROM cashflow.coach_devices WHERE fingerprint=@fp AND expires>CURRENT_TIMESTAMP()) LIMIT 2',{fp:sha(key)});
  return rows.length===1?JSON.parse(rows[0].settings):null;
}
async function history(){
  return query(`SELECT merchant,category FROM (SELECT LOWER(TRIM(commerce)) merchant,category,COUNT(*) n,MAX(date) dt FROM cashflow.data_bank_native
    WHERE category IS NOT NULL AND commerce IS NOT NULL AND category NOT IN ('Trip','Finance','Income','Not Considered')
    GROUP BY 1,2) QUALIFY ROW_NUMBER() OVER(PARTITION BY merchant ORDER BY n DESC,dt DESC)=1 ORDER BY n DESC LIMIT 2000`);
}
async function sync(plan,rows){
  const auth=new GoogleAuth({credentials:credentials(),scopes:['https://www.googleapis.com/auth/drive']});
  const c=await auth.getClient();
  await c.request({url:'https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(plan.drive)+'?uploadType=media',
    method:'PATCH',data:snapshot(plan,rows),headers:{'Content-Type':'text/plain; charset=UTF-8'}});
}
// Compare the revision in the UPDATE itself, including when two devices read the same plan.
async function updateWeek({start,revision,swaps,counts,kind,source},settings,date,run=query){
  const week=require('./coupons').schedule(settings).find(([day])=>day===start);
  if(!week||week[1]<date)throw Error('week');
  const current=settings.walletFunding?.[start]||{};
  if((current.revision||'')!==revision)throw Error('stale week');
  const next={...current,revision:require('node:crypto').randomUUID()};
  if(kind){
    if(!['bars','delivery'].includes(kind)||![0,1].includes(source))throw Error('funding');
    next[kind]=source;
  }else{
    const ids=new Set(week.slice(2).flatMap((values,i)=>values.map((_,j)=>i+'-'+j)));
    if(Object.entries(swaps).some(([id,v])=>!ids.has(id)||![0,1,2].includes(v))||
      Object.entries(counts).some(([id,n])=>!(/^[012]$/).test(id)||!Number.isInteger(n)||n<1||n>12))throw Error('layout');
    next.swaps=swaps;next.counts=counts;
  }
  const path='$.walletFunding."'+start+'"';
  const [result]=await run(`UPDATE cashflow.coach_settings SET settings=TO_JSON_STRING(
    JSON_SET(PARSE_JSON(settings),'${path}',PARSE_JSON(@layout)))
    WHERE COALESCE(JSON_VALUE(settings,'${path}.revision'),'')=@revision;
    SELECT @@row_count AS affected`,{revision,layout:JSON.stringify(next)});
  if(Number(result?.affected)!==1)throw Error('stale week');
  return {saved:true,revision:next.revision};
}
async function coupons(date,settings){
  const c=require('./coupons');
  return {date,weeks:c.coupons(await query(c.sql),date,settings)};
}
module.exports={updateWeek,imported,coupons,auth,ledger,save,sync,enroll,revoke,device,history};
