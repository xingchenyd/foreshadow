'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {parseFile} = require('../../desktop/deliverables.cjs');
const {selectEvidence} = require('../../desktop/context-policy.cjs');
const {TurnContext} = require('../../desktop/context.cjs');
const read = key => fs.readFileSync(path.join(process.argv[2], key));
const tasks = JSON.parse(read('tasks'));
const db = JSON.parse(read('db'));
const words = s => new Set(s.toLowerCase().match(/[a-z]{5,}|\d{3,}/g) || []);

async function evidence(f, index) {
  const ext = path.extname(f.ref);
  const {text,truncated} = await parseFile({name:'fixture'+ext, bytes:read('file'+index)});
  assert.ok(text.trim().length);
  const query = read('prompt'+index).toString();
  const vocabulary = words(text);
  const common = [...words(query)].filter(x => vocabulary.has(x));
  const count = s => {
    const found = words(s);
    return common.filter(x => found.has(x)).length;
  };
  const windows = [1500,6000].map(budget => {
    const r = selectEvidence({text,query,budget,name:f.ref});
    let end = 0;
    for (const span of r.spans) {
      assert.ok(span.offset >= end);
      end = span.offset + span.text.length;
      assert.equal(text.slice(span.offset,end),span.text);
    }
    assert.ok(r.text.length <= budget);
    return {budget,mode:r.reason,chars:r.text.length,spans:r.spans.length,
      selectedTerms:count(r.text),openingTerms:count(text.slice(0,budget))};
  });
  return {row:f.i,ext,chars:text.length,truncated,commonTerms:common.length,windows};
}

// Only project read arguments onto the public initial database. Never run an action.
const lookup = {get_product_details:'product',get_user_details:'user',get_order_details:'order'};
function retail(contextBudget) {
  const metrics = {contextBudget,eligibleTasks:0,unresolved:0,mappedReads:0,serialized:0,
    failedBudget:0,finalReads:0,completeResults:0,identifierPreserved:0,latestPreserved:0,peak:0,duplicate:0,otherReduced:0};
  for (const task of tasks) {
    const ctx = new TurnContext({model:'offline',contextBudget},'Read-only.',[],
      {role:'user',content:'Review the retail details.'});
    const mapped = [];
    let last;
    for (const a of task.evaluation_criteria?.actions || []) {
      if (!Object.hasOwn(lookup,a.name)) continue;
      const kind = lookup[a.name], key = kind+'_id', value = a.arguments[key];
      const src = db[kind+'s'][value];
      if (!src || src[key] !== value) {metrics.unresolved++;continue;}
      const id = 'r'+mapped.length;
      const raw = JSON.stringify(src), args = JSON.stringify(a.arguments);
      ctx.current.push({role:'assistant',content:'',tool_calls:[{id,type:'function',function:{name:a.name,arguments:args}}]});
      ctx.result(id,a.name+':'+args,{text:raw,failed:false,source:'offline'});
      mapped.push({id,raw,key,value});
      metrics.mappedReads++;
      let body;
      try {body=ctx.payload([]);}
      catch(e) {
        if (!/预算/.test(e.message)) throw e;
        metrics.failedBudget++; last=null;break;
      }
      assert.ok(body.length <= contextBudget);
      metrics.peak = Math.max(metrics.peak,body.length);
      metrics.serialized++;
      last = JSON.parse(body).messages.filter(x => x.role==='tool');
    }
    if (!mapped.length) continue;
    metrics.eligibleTasks++;
    if (!last) continue;
    assert.equal(last.length,mapped.length);
    for (const [i,item] of last.entries()) {
      const {id,raw,key,value} = mapped[i];
      assert.equal(item.tool_call_id,id);
      metrics.finalReads++;
      if (item.content===raw) metrics.completeResults++;
      else if (JSON.parse(item.content).notice?.startsWith('Duplicate.')) metrics.duplicate++;
      else metrics.otherReduced++;
      if (JSON.parse(item.content)[key]===value) {
        metrics.identifierPreserved++;
        if(i===last.length-1)metrics.latestPreserved++;
      }
    }
  }
  return metrics;
}

(async()=>{
  const files=[];
  for(const [i,f] of require('./sources.json').files.entries())files.push(await evidence(f,i));
  const result={scope:'offline components only',files,retailTasks:tasks.length,retail:[12000,32000].map(retail)};
  fs.writeFileSync('results.json',JSON.stringify(result,null,2)+'\n');
  console.log(result);
})().catch(err=>{console.error(err);process.exitCode=1;});
