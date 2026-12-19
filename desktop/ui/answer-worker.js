'use strict';
// This worker tokenizes plain text only. It never renders model HTML or
// follows links. The UI bounds DOM work and can abandon a long parse.
importScripts('../node_modules/marked/lib/marked.umd.js');
self.onmessage=({data})=>{
  try{
    const tokens=marked.lexer(data,{gfm:true});
    let count=0;
    marked.walkTokens(tokens,()=>{if(++count>14000)throw new RangeError();});
    self.postMessage({tokens,refs:Object.keys(tokens.links).length>0});
  }catch{self.postMessage({});}
};
