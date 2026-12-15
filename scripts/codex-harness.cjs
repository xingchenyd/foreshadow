'use strict';

// Opt-in live measurement. Importing this module never starts Codex.
// Supply test fixtures only. The optional history file contains prompts and
// answers for local replay and must not be part of a published timing report.
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { Workspace } = require('../desktop/workspace.cjs');
const { CodexSession } = require('../desktop/codex.cjs');

const cliPath = path.resolve(__dirname,'../dist/cli.js');

async function limited(operation,label) {
  let timer;
  const timeout = new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('Codex '+label+' timed out.')),75_000);
  });
  try { return await Promise.race([operation,timeout]); }
  finally { clearTimeout(timer); }
}

// Keep desktop prompt assembly, dynamic tools and prefetch policy identical.
// The normal Codex client owns the ephemeral thread and read-only sandbox.
// Measure only a pinned model after the first turn has resolved the default.
class TrialSession extends CodexSession {
  async start(opts) {
    const started=await limited(super.start(opts),'thread setup');
    if(opts.effort && started.effort!==opts.effort)throw new Error('Reasoning effort mismatch');
    if (!started.model || (opts.model && opts.model !== started.model)) {
      throw new Error('The selected Codex model changed. Stop the comparison.');
    }
    return started;
  }
  async send(text,options) {
    const response=await super.send(text,{...options,finalOnly:true});
    this.answer=response.finalText ?? response.text;
    return response;
  }
}

// Do not load, autosave to or merge with the desktop user's profile.
class TrialWorkspace extends Workspace {
  save() {}
}

function outputFile(cwd,file) {
  if (!file) return null;
  if (!path.isAbsolute(file)) throw new Error('Use an absolute trial history path.');
  const dir=fs.realpathSync.native(path.dirname(file));
  const rel=path.relative(cwd,dir);
  if (!(path.isAbsolute(rel) || rel==='..' || rel.startsWith('..'+path.sep))) {
    throw new Error('Keep trial history outside the measured workspace.');
  }
  const out=path.join(dir,path.basename(file));
  if (fs.lstatSync(out,{throwIfNoEntry:false})) throw new Error('Trial history file already exists.');
  return out;
}

async function runCodex({cwd,text,materials=[],anticipate=false,historyFile,model=''}) {
  const codexPath=process.env.FORESHADOW_CODEX_PATH;
  if (!codexPath || !path.isAbsolute(codexPath) || !fs.statSync(codexPath,{throwIfNoEntry:false})?.isFile()) {
    throw new Error('Set FORESHADOW_CODEX_PATH to the official Codex binary.');
  }
  if (!fs.existsSync(cliPath)) throw new Error('Run npm run build first.');
  if (!path.isAbsolute(cwd) || !fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory()) {
    throw new Error('Expected an absolute trial workspace.');
  }
  if (typeof anticipate!=='boolean' || typeof model!=='string') throw new Error('Invalid trial options.');
  const root=fs.realpathSync.native(cwd), out=outputFile(root,historyFile);
  const usageEvents=[], calls=new Map();
  const workspace=new TrialWorkspace({
    history:{cwd:root,tasks:[]}, update(){},
    createCodex:emit=>new TrialSession({
      codexPath,nodePath:process.execPath,cliPath,turnTimeout:150_000,
      emit(event) {
        if (event.type==='usage') usageEvents.push(event);
        if (event.type==='tool') calls.set(event.id,{name:event.name,status:event.status});
        emit(event);
      }
    })
  });
  try {
    await limited(workspace.reconnect(),'connection');
    const info=workspace.connection;
    if (!info.ready || info.auth!=='chatgpt') {
      throw new Error(info.error || 'A signed-in ChatGPT account is required for Codex trials.');
    }
    const start=performance.now();
    workspace.run({provider:'codex',mode:'read-only',prefetch:'adaptive',text,materials,anticipate,model,effort:process.env.FORESHADOW_TRIAL_EFFORT});
    await workspace.pending?.done;
    const elapsedMs=Math.round(performance.now()-start);
    const task=workspace.current;
    if (task?.status!=='completed') {
      throw new Error(task?.messages.findLast(m=>m.role==='error')?.text || 'Codex trial was interrupted.');
    }
    // Usage notifications are cumulative token deltas in CodexSession. They
    // are neither request counters nor evidence of a particular billable tier.
    const sum=key=>usageEvents.length && usageEvents.every(e=>Number.isSafeInteger(e[key]) && e[key]>=0)
      ? usageEvents.reduce((total,event)=>total+event[key],0) : null;
    const usage={input:sum('input'),output:sum('output'),cached:sum('cached')};
    if (out) fs.writeFileSync(out,JSON.stringify(workspace.history),{flag:'wx',mode:0o600});
    return {
      answer:workspace.codex.answer || '',usage,tools:[...calls.values()],elapsedMs,
      model:task.model,effort:task.effort,trace:task.anticipation || null,requests:null
    };
  } finally {
    await workspace.close();
  }
}
module.exports={runCodex};
