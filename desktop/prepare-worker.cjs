'use strict';
// No project, provider or app APIs. This worker receives only explicitly
// attached text and, for a table or source file, the current draft question.
const {parentPort}=require('node:worker_threads');
const {buildIndex}=require('./context-policy.cjs');
const {analyze}=require('./evidence.cjs');

parentPort.on('message',({id,item,kind,query})=>{
  const start=performance.now();
  try{
    if(kind==='index'){
      const value=buildIndex(item.text);
      parentPort.postMessage({id,value,ms:performance.now()-start},
        Object.values(value).map(array=>array.buffer));
    }else{
      const value=analyze({...item,query,budget:2200});
      parentPort.postMessage({id,value,ms:performance.now()-start});
    }
  }catch{
    parentPort.postMessage({id,failed:true});
  }
});
