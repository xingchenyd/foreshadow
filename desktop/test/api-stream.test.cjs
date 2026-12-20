'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {responseReader}=require('../api-stream.cjs');
const {preview,visible,createStream}=require('../stream.cjs');
const chat=content=>({choices:[{index:0,delta:{content},finish_reason:'stop'}]});
const frame=data=>'data: '+(typeof data==='string'?data:JSON.stringify(data))+'\r\n\r\n';
function read(type,rows){
  const r=responseReader(type);
  r.write(Buffer.from(rows.map(frame).join('')));
  return r.finish();
}

test('one-byte input, comments, BOM, multiline events and UTF-8 character boundaries',()=>{
  const seen=[];
  const r=responseReader('openai',s=>seen.push(s));
  const wire='\uFEFF: greeting\r\n\r\n'+frame(chat('摘要 🌟')).replace(':[{',':\r\ndata: [{')+frame('[DONE]');
  for(const byte of Buffer.from(wire))r.write(Uint8Array.of(byte));
  assert.deepEqual(seen,['摘要 🌟']);
  assert.equal(r.finish().choices[0].message.content,'摘要 🌟');
});

test('partial events, broken UTF8, missing stops, trailing calls and malformed sequence never yield a response',()=>{
  for(const text of [
    frame(chat('ok'))+'data: [DONE]\r\n',
    frame({choices:[{delta:{content:'part'}}]})+frame('[DONE]'),
    frame(chat('ok'))+frame('[DONE]')+frame(chat('again')),
    frame('{"choices":')+frame('[DONE]'),
    frame({choices:[{delta:{tool_calls:[{index:2,function:{arguments:'{}'}}]},finish_reason:'tool_calls'}]})+frame('[DONE]'),
    frame(chat('ok'))+'event: error\r\ndata: {}\r\n\r\n'
  ])assert.throws(()=>{
    const r=responseReader('openai');r.write(Buffer.from(text));r.finish();
  });
  assert.throws(()=>responseReader('openai').write(Uint8Array.of(255)));
  assert.throws(()=>read('gemini',[{candidates:[{content:{parts:[{text:'part'}]}}]}]));
  assert.throws(()=>read('gemini',[{candidates:[{finishReason:'STOP',content:{parts:[
    {functionCall:{name:'list_dir',partialArgs:[]}}
  ]}}]}]));
  assert.throws(()=>read('anthropic',[{type:'message_start',message:{content:[]}},
    {type:'content_block_start',index:0,content_block:{type:'tool_use',name:'list_dir',input:{}}},
    {type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}]));
  assert.throws(()=>read('anthropic',[{type:'message_start',message:{content:[]}},
    {type:'message_delta',delta:{stop_reason:'end_turn'}}]));
});

test('a preview remains virtual, can be withdrawn, and is replaced by a durable final message even if text is identical',()=>{
  const task={id:'active',messages:[{role:'user',text:'question'}]};
  const queue=[],frames=[];
  const output=createStream({
    getState:()=>({activeId:task.id,messages:visible(task),busy:true}),
    schedule:fn=>queue.push(fn),send:x=>frames.push(structuredClone(x))
  });
  function flush(){output.text(task);queue.shift()();}
  preview(task,'part');flush();
  assert(frames.at(-1).messages[1].partial);
  preview(task,'partial');flush();
  assert.equal(frames.at(-1).append,'ial');
  assert(!JSON.stringify(task).includes('part'));
  preview(task);flush();
  assert.equal(frames.at(-1).messages.length,1);
  preview(task,'final');flush();
  preview(task);
  task.messages.push({role:'assistant',text:'final'});
  flush();
  assert.deepEqual(frames.at(-1).messages,task.messages);
  assert(!visible(task)[1].partial);
});
