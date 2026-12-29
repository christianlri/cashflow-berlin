const {test}=require('node:test');
const assert=require('node:assert/strict');
const {describe}=require('../lib/coach-reader');
test('Bilingual dictation stops at editable text',async t=>{
  const saved=process.env.OPENAI_API_KEY,gemini=process.env.GEMINI_API_KEY;
  t.after(()=>{for(const [k,v] of [['OPENAI_API_KEY',saved],['GEMINI_API_KEY',gemini]]){if(v===undefined)delete process.env[k];else process.env[k]=v}});
  process.env.OPENAI_API_KEY='test';
  const audio='A'.repeat(60);
  const mock=t.mock.method(global,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(init.body.get('model'),'gpt-transcribe');
    return {ok:true,json:async()=>({text:'I spent 7 euros en Rebe'})};
  });
  assert.deepEqual(await describe({audio}),{transcript:'I spent 7 euros en REWE'});
  assert.equal(mock.mock.callCount(),1);
  delete process.env.OPENAI_API_KEY;
  process.env.GEMINI_API_KEY='test';
  mock.mock.mockImplementation(async(url,init)=>{
    assert.match(init.body,/inglés/);
    return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:'Coflan'}]}}]})};
  });
  assert.deepEqual(await describe({audio}),{transcript:'Kaufland'});
});
