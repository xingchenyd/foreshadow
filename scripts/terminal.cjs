'use strict';
const api=require('../desktop/terminal-job.cjs');
if(require.main===module)api.main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports=api;
