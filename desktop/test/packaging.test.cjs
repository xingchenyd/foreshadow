'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {appFiles,workerFiles}=require('../package.cjs');

// A relative require can succeed in development while the same module
// is missing from the archive or is only present in the other process.
for (const [name,files,roots] of [
  ['app',[...appFiles,'package.json'],['main.cjs','preload.cjs']],
  ['workers',[...workerFiles,'ocr'],['materials.cjs','exports.cjs','prepare-worker.cjs']]
]) {
  test(name+' distribution includes local CommonJS dependencies',()=>{
    for(const root of roots) assert(files.includes(root),root);
    for(const file of files) {
      const target=path.resolve(__dirname,'..',file);
      assert(fs.existsSync(target),file);
      if(!file.endsWith('.cjs'))continue;
      const code=fs.readFileSync(target,'utf8');
      for(const [,module] of code.matchAll(/\brequire\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)){
        assert(files.includes(module.split('/')[0]),file+' needs '+module);
      }
    }
  });
}
