'use strict';
// Laboratory launcher for scripts/expanded/navigation.cjs only. Use the
// production three-tool runtime. Collect the existing --stats counters
// outside the disposable workspace. No wrapper around the model endpoint.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createDirectMcp}=require('../../dist/mcp/direct.js');
const {parseTaskHints}=require('../../dist/mcp/task-hints.js');

function trace(folder){
  const base=path.dirname(folder);
  assert.equal(path.dirname(base),fs.realpathSync.native(os.tmpdir()));
  assert.match(path.basename(base),/^fs-public-[A-Za-z0-9_-]{6}$/);
  assert.match(path.basename(folder),/^project-[A-Za-z0-9_-]{6}$/);
  assert.equal(fs.realpathSync.native(folder),folder);
  return folder+'.metrics';
}
async function main(args){
  const [mode,source,workspaceRoot,setting,prefetch,...extra]=args;
  assert(mode==='direct'&&source==='--workspace'&&setting==='--prefetch');
  assert(['adaptive','off'].includes(prefetch));
  assert.deepEqual(extra,prefetch==='off'?[]:['--task-type','auto']);
  const file=trace(workspaceRoot);
  const fd=fs.openSync(file,'ax',0o600);
  const session=createDirectMcp({workspaceRoot,prefetch,taskType:'auto',gitHistory:false,
    searchContext:process.env.FORESHADOW_TRIAL_CONTEXT==='1',
    taskPaths:parseTaskHints(process.env.FORESHADOW_SOURCE_HINTS),
    onStats({attempted,completed,failed,admittedBytes}){
      fs.writeSync(fd,[attempted,completed,failed,admittedBytes].join(' ')+'\n');
    }
  });
  const stdio=session.server.startStdio();
  process.once('SIGINT',stdio.close);
  process.once('SIGTERM',stdio.close);
  try{await stdio.closed;}finally{await session.close();fs.closeSync(fd);}
}
module.exports={trace};
if(require.main===module)main(process.argv.slice(2)).catch(()=>{process.exitCode=1;});
