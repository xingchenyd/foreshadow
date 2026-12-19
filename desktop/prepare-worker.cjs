'use strict';
// Structured analysis can take substantially longer than a text index.
// Accept only explicitly attached data, never paths, accounts or app APIs.
const {parentPort}=require('node:worker_threads');
const {analyze}=require('./evidence.cjs');

parentPort.on('message',({id,item,kind,query})=>{
  const start=performance.now();
  try{
    if(kind!=='analysis')throw Error('Unsupported preparation');
    const value=analyze({...item,query,budget:2200});
    parentPort.postMessage({id,value,ms:performance.now()-start});
  }catch{
    parentPort.postMessage({id,failed:true});
  }
});
