const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js');
const {StreamableHTTPServerTransport}=require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const {z}=require('zod');
const {daily,today,normalize,item,sha}=require('../lib/coach');
const store=require('../lib/coach-store');
const session=require('../lib/coach-session');
const batch=z.object({items:z.array(item).min(1).max(40),confirm:z.boolean().default(false)}).strict();
const selectionSchema=z.array(z.object({index:z.number().int().min(0).max(39),state:z.string(),token:z.string().length(64)})).min(1).max(40);
// Recompute the full preview on submit. A changed candidate set invalidates the
// decision, including a retry after a successful write with a lost response.
function selectedRows(items,checks,selection,plan,existing){
  const indices=new Set(),ids=new Set(existing.map(r=>r.id));
  const result=[];
  for(const {index,token,state} of selection){
    const c=checks[index];
    if(!c||indices.has(index)||c.token!==token||c.state!==state)throw Error('review');
    indices.add(index);
    let x=items[index];
    // Identical rows in one batch can all be in review and share an id.
    if(['review','conflict','duplicate'].includes(state)&&ids.has(x.id)){
      const reference='extra-'+sha([x.id,token,index].join(':')).slice(0,24);
      const {id,eur,trip,...input}=x;
      x=normalize({...input,reference},plan);
      if(ids.has(x.id))throw Error('review');
    }
    if(state!=='settle'&&ids.has(x.id))throw Error('review');
    ids.add(x.id);
    result.push({...x,distinctPurchase:['review','conflict','duplicate'].includes(state)});
  }
  return result;
}
async function action(plan,name,args){
  if(name==='manual')return {manual:plan.manual};
  const date=today();
  if(name==='coupons')return store.coupons(date,plan);
  if(name==='walletVersions')return Object.fromEntries(Object.entries(plan.walletFunding||{}).map(([k,v])=>[k,v.revision||'']));
  if(name==='fundWeek'||name==='layoutWeek'){
    const base={start:z.iso.date(),revision:z.union([z.literal(''),z.uuid()])};
    const schema=name==='fundWeek'?z.object({...base,kind:z.enum(['bars','delivery']),source:z.union([z.literal(0),z.literal(1)])}):
      z.object({...base,swaps:z.record(z.string().regex(/^[012]-[0-9]+$/),z.int().min(0).max(2)),counts:z.record(z.string().regex(/^[012]$/),z.int().min(1).max(12))});
    return store.updateWeek(schema.strict().parse(args),plan,date);
  }
  if(name==='describe')return require('../lib/coach-reader').describe(args,plan,date);
  if(name==='scan')return require('../lib/coach-reader').extract(args,date);
  let rows=await store.ledger();
  if(name==='budget')return {date,berlinCategories:require('../lib/coach-bank').berlinCategories,voiceProvider:process.env.OPENAI_API_KEY?'OpenAI':'Gemini',recent:rows.filter(r=>r.date===date),history:await store.history().catch(()=>[]),today:daily(plan,rows,date),limits:plan.months,pooledCategories:plan.pooledCategories,budgetGoals:plan.budgetGoals,travel:plan.travel,trip:plan.trip,berlin:plan.berlin||{}};
  if(name==='shared')return {rows:rows.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,60)};
  if(name==='sync'){
    await store.sync(plan,rows);
    return {synced:true,rows:rows.length};
  }
  if(!['record','quote'].includes(name))throw Error('tool');
  const picking=name==='record'&&args?.confirm===true&&args?.selection!==undefined;
  const input=picking?batch.extend({selection:selectionSchema}).parse(args):batch.parse(args);
  const items=input.items.map(x=>normalize(x,plan));
  const map=new Map(rows.map(r=>[r.id,r]));
  if(name==='record'&&items.some(x=>x.date>date))throw Error('future');
  const existing=name==='record'?[...rows,...await store.imported(items)]:[];
  const {checks,accepted}=require('../lib/reconcile').review(items,existing);
  const changes=picking?selectedRows(items,checks,input.selection,plan,existing):name==='record'?accepted:items;
  if(!picking&&name==='record'&&input.confirm&&checks.some(c=>['review','conflict'].includes(c.state)))throw Error('review');
  const write=name==='record'&&input.confirm;
  let synced=null;
  if(write){
    if(changes.length)await store.save(changes,map.size);
    // The transaction already verified both tables. Drive failure must not
    // turn a committed purchase into a failed save.
    try{rows=await store.ledger();await store.sync(plan,rows);synced=true}catch{synced=false}
  }else rows=rows.concat(name==='quote'?items:changes.filter(x=>!map.has(x.id)));
  return {saved:write,checks:name==='record'?checks:undefined,newIds:write?undefined:changes.filter(x=>name==='quote'||!map.has(x.id)).map(x=>x.id),changes:write?changes.length:0,synced,items,
    ignored:name==='record'?items.length-changes.length:0,
    result:[...new Set(items.map(r=>r.date))].map(d=>daily(plan,rows,d<date&&d.slice(0,7)===date.slice(0,7)&&!plan.travel[d]&&!plan.berlin?.[d]?date:d))};
}
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.headers.origin&&req.headers.origin!=='https://cashflow-berlin.vercel.app')return res.status(403).end();
  if(req.method!=='POST')return res.status(405).end();
  try{
    const token=/^Bearer ([\w-]{48})$/.exec(req.headers.authorization||'')?.[1];
    const origin='https://cashflow-berlin.vercel.app';
    const browser=req.headers.origin===origin&&req.headers['x-cashflow']==='1';
    const actionName=req.body?.action;
    const key=browser?session.read(req):null;
    if(browser&&actionName==='logout'){
      await store.revoke(key);session.issue(res,true);return res.status(200).json({ok:true});
    }
    if(browser&&actionName==='pair'){
      if(key&&await store.device(key))return res.status(200).json({linked:true});
      const fingerprint=key?require('../lib/coach').sha(key):session.issue(res);
      return res.status(200).json({fingerprint});
    }
    const plan=token?await store.auth(token):key?await store.device(key):null;
    if(!plan){res.setHeader('WWW-Authenticate','Bearer');return res.status(401).json({error:'Acceso requerido'})}
    if(browser&&actionName==='remember'&&token){
      const fingerprint=session.issue(res);
      await store.enroll(fingerprint);return res.status(200).json({linked:true});
    }
    const body=req.body;
    if(body?.action){
      try{return res.status(200).json(await action(plan,body.action,body.args))}
      catch(e){
        if(e.message==='stale week'||/concurrent update/i.test(e.message)&&['fundWeek','layoutWeek'].includes(body.action))return res.status(409).json({error:'Otra persona cambió la semana. Actualiza la cartera y vuelve a elegir.'});
        if(['fundWeek','layoutWeek'].includes(body.action))return res.status(400).json({error:'No se pudo confirmar el reparto. Actualiza la cartera antes de reintentar.'});
        return res.status(400).json({error:body.action==='describe'?'No se pudo interpretar la nota. Prueba con texto breve, comercio, importe y cuenta.':body.action==='scan'?'No se pudo leer la captura. Revisa la imagen o añade el gasto a mano.':e.message==='review'||/Shared ledger changed|concurrent update/i.test(e.message)?'Hay coincidencias nuevas. Revisa las compras otra vez antes de guardar.':body.action==='record'&&body.args?.confirm?'No se pudo confirmar el guardado. Conservamos tu selección. Revisa antes de reintentar.':e.message==='duplicate'?'Dos cargos idénticos. Añade la hora en referencia.':'Revisa fecha, categoría, cuenta y moneda. Si persiste, comprueba el registro antes de reintentar.'})}
    }
    const server=new McpServer({name:'cashflow-berlin',version:'1.0.0'});
    for(const [name,description] of Object.entries({
      manual:'Leer reglas y supuestos privados del plan.',
      budget:'Consultar topes diarios en EUR y ritmo de gasto del registro parcial.',
      quote:'Simular una compra adicional sin guardarla. Nunca incluye pagos de tarjeta.',
      record:'Registrar gastos positivos una vez revisados. Incluir payer y source si se conocen. Revisar checks antes de confirmar. Si state=review pedir decisión y solo para una compra distinta reenviar separate con el token devuelto. Si duplicate o conflict usar referencia distinta solo cuando se confirme que son dos compras. Confirmar con el usuario antes de enviar confirm=true. Misma referencia estable para pendiente y confirmado. Nunca enviar imágenes, claves, pagos ni datos bancarios.'
    })){
      const read=name!=='record';
      server.registerTool(name,{description,inputSchema:['record','quote'].includes(name)?batch.shape:{},annotations:{readOnlyHint:read,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async args=>{
        try{return {content:[{type:'text',text:JSON.stringify(await action(plan,name,args))}]}}
        catch{return {isError:true,content:[{type:'text',text:'Revisa los datos, el período y posibles duplicados.'}]}}
      });
    }
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    res.once('close',()=>server.close().catch(()=>{}));
    await server.connect(transport);
    await transport.handleRequest(req,res,body);
  }catch{if(!res.headersSent)res.status(503).json({error:'Servicio temporalmente no disponible'})}
};
