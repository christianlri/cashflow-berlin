const {test}=require('node:test');
const assert=require('node:assert/strict');
const {updateWeek}=require('../lib/coach-store');
const {coupons}=require('../lib/coupons');
const {flexible}=require('../wallet');
const date='2026-12-30',start='2027-01-04';
const layout={start,revision:'',counts:{1:4},swaps:{'0-0':1}};
test('shared weekly revisions preserve funding and reject a stale device at write time',async()=>{
  const initial={walletFunding:{[start]:{bars:1}}};
  const stored=structuredClone(initial);
  const run=async(sql,params)=>{
    assert.match(sql,/WHERE COALESCE.*=@revision/);
    const ok=(stored.walletFunding[start].revision||'')===params.revision;
    if(ok)stored.walletFunding[start]=JSON.parse(params.layout);
    return [{affected:Number(ok)}];
  };
  const saved=await updateWeek(layout,initial,date,run);
  await assert.rejects(updateWeek(layout,initial,date,run),/stale/);
  await assert.rejects(updateWeek(layout,stored,date,run),/stale/);
  await updateWeek({start,revision:saved.revision,kind:'delivery',source:0},stored,date,run);
  const weeks=coupons([],date,stored),week=weeks.find(w=>w.start===start);
  assert.deepEqual(week.funding,{bars:1,delivery:0});
  assert.deepEqual(week.swaps,layout.swaps);
  assert.deepEqual(week.counts,layout.counts);
  const view=flexible(week,date,week.swaps,week.counts);
  assert.equal(view.groups[1].values.length,4);
  assert.equal(view.groups[1].cap,14300);
  assert.equal(view.left,27500);
  assert.deepEqual(weeks[0].swaps,{});
});
test('reject invalid tickets, counts and closed weeks before writing',async()=>{
  for(const delta of [{start:'2026-11-11'},{swaps:{'0-999':1}},{counts:{1:13}},{swaps:{'0-0':9}}])
    await assert.rejects(updateWeek({...layout,...delta},{},date,assert.fail),/layout|week/);
  await assert.rejects(updateWeek(layout,{},'2027-01-11',assert.fail),/week/);
});
