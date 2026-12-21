const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,daily,today,snapshot}=require('../lib/coach');
const date=today(),plan={rates:{Premia:4,USD:1.1},months:{[date.slice(0,7)]:{Food:60,Other:0}},travel:{}};
const input={date,merchant:'Test',category:'Food',amount:40,account:'Premia',currency:'PEN'};
test('limits, currencies and no false green',()=>{
  const entry=normalize(input,plan);
  assert.equal(entry.eur,10);
  assert.equal(daily(plan,[],date).health,null);
  assert.equal(daily(plan,[entry],date).categories[0].remaining,50);
  assert.equal(daily(plan,[{...entry,eur:70}],date).categories[0].today,0);
  assert.throws(()=>normalize({...input,amount:-10},plan));
  assert.throws(()=>normalize({...input,category:'untrusted'},plan));
  assert(!snapshot(plan,[entry]).includes('Test'));
});
test('MCP initialization, auth, quote and settlement',async t=>{
  const store=require('../lib/coach-store'),rows=[];
  store.auth=async k=>k?plan:null;store.ledger=async()=>rows;
  store.save=async items=>{for(const r of items){const old=rows.find(x=>x.id===r.id);if(old)Object.assign(old,r);else rows.push(r)}};
  store.sync=async()=>{};
  const handler=require('../api/mcp');
  const srv=require('node:http').createServer(async(req,res)=>{
    res.status=c=>{res.statusCode=c;return res};res.json=body=>res.end(JSON.stringify(body));
    let s='';for await(const chunk of req)s+=chunk;
    req.body=JSON.parse(s);await handler(req,res);
  });
  await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));t.after(()=>srv.close());
  const post=async(body,key=true)=>fetch('http://127.0.0.1:'+srv.address().port,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:key?'Bearer '+'a'.repeat(48):''},body:JSON.stringify(body)});
  assert.equal((await post({},false)).status,401);
  const browser=(action,cookie='',origin='https://cashflow-berlin.vercel.app')=>fetch('http://127.0.0.1:'+srv.address().port,{method:'POST',headers:{origin,cookie,'X-Cashflow':'1','Content-Type':'application/json'},body:JSON.stringify({action})});
  store.history=async()=>[];store.device=async()=>null;
  const pair=await browser('pair'),cookie=pair.headers.get('set-cookie').split(';')[0];
  assert.equal((await browser('budget',cookie)).status,401);
  const {fingerprint}=await pair.json();
  store.device=async key=>require('../lib/coach').sha(key)===fingerprint?plan:null;
  assert.equal((await browser('budget',cookie)).status,200);
  assert.equal((await browser('budget',cookie,'https://example.org')).status,403);
  const rpc=async(method,params)=>(await post({jsonrpc:'2.0',id:1,method,params})).json();
  assert.equal((await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'test',version:'1'}})).result.serverInfo.name,'cashflow-berlin');
  assert.equal((await rpc('tools/list',{})).result.tools.length,4);
  const call=async(name,confirm,status='confirmed')=>JSON.parse((await rpc('tools/call',{name,arguments:{items:[{...input,status}],confirm}})).result.content[0].text);
  assert.equal((await call('quote',true)).saved,false);
  await call('record',false);assert.equal(rows.length,0);
  await call('record',true,'pending');await call('record',true);await call('record',true);
  assert.equal(rows.length,1);assert.equal(rows[0].status,'confirmed');
  assert.notEqual(normalize({...input,reference:'12:00'},plan).id,rows[0].id);
});
test('trip line items, pending expenses and group total',()=>{
  const travel={...plan,months:{},travel:{[date]:50},trip:{[date]:['City',{Lunch:20,Market:30}]}};
  assert.equal(daily(travel,[],date).health,null);
  const x=normalize({...input,category:'Lunch',status:'pending'},travel);
  const a=daily(travel,[x],date);
  assert.equal(a.remaining,40);assert.equal(a.categories[0].remaining,10);
  const b=daily(travel,[x,{...x,category:'Viaje',eur:45}],date);
  assert.equal(b.remaining,-5);assert.equal(b.health,90);
  assert.equal(b.categories.at(-1).spent,45);
});
test('bank names, merchant, signs, dynamic accounts and budget',()=>{
  const {bankRow}=require('../lib/coach-bank');
  for(const account of ['BCP','N26 Family','N26','Amex','Premia','Visa Travel']){
    const x=normalize({...input,account,currency:'EUR'},plan);
    const bank=bankRow(x);
    assert.equal(bank.eur_amount,-40);assert.equal(bank.original_amount,-40);
    assert.equal(bank.bankCategory,'Food');
    assert.equal(daily(plan,[x],date).categories[0].remaining,20);
    assert.equal(bankRow({...x,trip:true}).bankCategory,'Trip');
  }
});
test('device cookie is HTTP-only, host-only and fingerprint is not the cookie',()=>{
  const {issue,read}=require('../lib/coach-session');
  let header;
  const fp=issue({setHeader:(_,h)=>header=h});
  assert.match(header,/Secure; HttpOnly; SameSite=Strict/);
  const cookie=read({headers:{cookie:header}});
  assert.equal(require('../lib/coach').sha(cookie),fp);
  assert(!header.includes(fp));
});
test('trip detail is independent of budget allocation and identity',()=>{
  const journey={months:{},travel:{[date]:100},trip:{[date]:['Llegada a París',{Lunch:40}]}};
  const raw={...input,merchant:'Starbucks',category:'Viaje',currency:'EUR'};
  const x=normalize(raw,journey);
  assert.deepEqual([x.city,x.expenseGroup,x.expenseDetail],['París','Alimentación','Cafeterías']);
  const y=normalize({...raw,city:'Gante',expenseDetail:'Desayuno'},journey);
  assert.equal(y.id,x.id);
  assert.equal(y.city,'Gante');
  assert.equal(y.expenseDetail,'Desayuno');
  assert.equal(require('../lib/coach-bank').bankRow(y).bankCategory,'Trip');
  assert.equal(daily(journey,[y],date).remaining,60);
  assert.equal(normalize({...raw,merchant:'Uber Eats'},journey).expenseDetail,'Delivery');
  assert.equal(normalize({...raw,merchant:'Unknown'},journey).expenseDetail,'Por revisar');
});
