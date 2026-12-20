'use strict';

// A transport adapter only. Collect whole calls and terminal markers before
// handing the response to the regular permission, history and usage logic.
// No retries. No calls are dispatched from individual server-sent events.
const {createParser}=require('eventsource-parser');

function check(value){
  if(!value)throw new Error('Invalid stream');
}
const string=value=>typeof value==='string';
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
function chat(preview){
  const calls=[];
  let text='',refusal='',stop,usage,done=false;
  return {
    event(row){
      check(!done);
      if(row==='[DONE]'){check(stop);done=true;return;}
      if(row.usage)usage=row.usage;
      check(Array.isArray(row.choices)&&row.choices.length<=1);
      if(!row.choices.length)return;
      const choice=row.choices[0],delta=choice.delta||{};
      check(!stop&&(choice.index??0)===0&&object(delta)&&!delta.function_call);
      if(delta.content!=null){
        check(string(delta.content));
        text+=delta.content;
        if(!calls.length)preview(text);
      }
      if(delta.refusal!=null){check(string(delta.refusal));refusal+=delta.refusal;}
      if(delta.tool_calls!=null){
        check(Array.isArray(delta.tool_calls));
        for(const call of delta.tool_calls){
          const i=call.index;
          check(Number.isInteger(i)&&i>=0&&i<=calls.length&&i<16&&object(call.function));
          if(!calls[i])calls.push({id:call.id,type:call.type,function:{name:'',arguments:''}});
          const current=calls[i];
          check((call.id==null||current.id===call.id)&&(call.type==null||current.type===call.type));
          for(const key of ['name','arguments']){
            if(call.function[key]==null)continue;
            check(string(call.function[key]));
            current.function[key]+=call.function[key];
          }
        }
      }
      if(choice.finish_reason!=null)stop=choice.finish_reason;
    },
    value(){
      check(done&&['stop','length','content_filter','tool_calls'].includes(stop));
      if(calls.length)check(stop==='tool_calls');
      else check(stop!=='tool_calls');
      const message={role:'assistant',content:text||null,tool_calls:calls,...(refusal?{refusal}:{})};
      return {choices:[{message,finish_reason:stop}],usage};
    }
  };
}

function messages(preview){
  let started=false,done=false,usage,stop,text='',last=-1,block,partial,calling=false;
  const content=[];
  return {
    event(row){
      check(!done&&string(row.type));
      if(row.type==='ping')return;
      if(row.type==='message_start'){
        check(!started&&object(row.message)&&!row.message.content?.length);
        started=true;
        usage=row.message.usage;
        return;
      }
      check(started);
      switch(row.type){
        case 'content_block_start':
          check(!block&&!stop&&row.index===last+1&&object(row.content_block));
          last=row.index;
          block=row.content_block;
          partial='';
          if(block.type==='text'){
            check(string(block.text));
            text+=block.text;
            if(!calling)preview(text);
          }else if(block.type==='tool_use'){
            check(object(block.input));
            calling=true;
          }
          break;
        case 'content_block_delta': {
          check(block&&row.index===last&&object(row.delta));
          const delta=row.delta;
          if(delta.type==='text_delta'){
            check(block.type==='text'&&string(delta.text));
            text+=delta.text;
            if(!calling)preview(text);
          }else if(delta.type==='input_json_delta'){
            check(block.type==='tool_use'&&string(delta.partial_json));
            partial+=delta.partial_json;
          }else check(block.type!=='tool_use');
          break;
        }
        case 'content_block_stop':
          check(block&&row.index===last);
          if(block.type==='tool_use'){
            if(partial){
              check(!Object.keys(block.input).length);
              block.input=JSON.parse(partial);
            }
            content.push(block);
          }
          block=null;
          break;
        case 'message_delta':
          check(!block&&object(row.delta));
          if(row.delta.stop_reason!=null)stop=row.delta.stop_reason;
          usage={...usage,...row.usage};
          break;
        case 'message_stop':
          check(!block&&stop);
          done=true;
          break;
        // Unknown future metadata and thought blocks are never sent on.
      }
    },
    value(){
      check(done&&(!content.length?stop!=='tool_use':stop==='tool_use'));
      if(text)content.push({type:'text',text});
      return {content,usage,stop_reason:stop};
    }
  };
}

function gemini(preview){
  let text='',finishReason,usageMetadata;
  const calls=[];
  return {
    event(row){
      if(row.usageMetadata)usageMetadata={...usageMetadata,...row.usageMetadata};
      if(!row.candidates?.length)return;
      check(!finishReason&&Array.isArray(row.candidates)&&row.candidates.length===1);
      const choice=row.candidates[0];
      check((choice.index??0)===0);
      const parts=choice.content?.parts??[];
      check(Array.isArray(parts));
      for(const part of parts){
        if(part.thought===true)continue;
        if(part.text!=null){
          check(string(part.text));text+=part.text;
          if(!calls.length)preview(text);
        }
        if(part.functionCall){
          // Only complete function objects are supported. Preserve their
          // original signatures for the existing Gemini round trip.
          const call=part.functionCall;
          check(!('partialArgs' in call)&&!('willContinue' in call)&&calls.length<16);
          calls.push(part);
        }
      }
      if(choice.finishReason)finishReason=choice.finishReason;
    },
    value(){
      check(finishReason&&(!calls.length||finishReason==='STOP'));
      const parts=text?[{text},...calls]:calls;
      return {candidates:[{finishReason,content:{parts}}],usageMetadata};
    }
  };
}

function responseReader(protocol,preview=()=>{}){
  const buffer=2*1024*1024;
  let count=0,total=0;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const response=(protocol==='anthropic'?messages:protocol==='gemini'?gemini:chat)(preview);
  const parser=createParser({
    maxBufferSize:buffer,
    onError:()=>check(false),
    onEvent({data,event}){
      check(++count<=65536&&event!=='error'&&(total+=Buffer.byteLength(data))<=buffer);
      const value=data==='[DONE]'?data:JSON.parse(data);
      check(value==='[DONE]'||object(value)&&!value.error&&value.type!=='error');
      response.event(value);
    },
  });
  return {
    write(bytes){parser.feed(decoder.decode(bytes,{stream:true}));},
    finish(){
      parser.feed(decoder.decode());
      // End-of-file cannot complete a partially received SSE event.
      return response.value();
    }
  };
}
module.exports={responseReader};
