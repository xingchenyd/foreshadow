// Runs only on explicit opt-in. Never use live mode in CI.
// Normal stdout is JSONL. No account data, responses, commands or project paths.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CodexSession } from '../desktop/codex.cjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stage = path.join(root, 'dist', 'cli.js');
const load = file => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
const source = file => ({[file]: load(file)});
const cases = [
  {
    id:'cart', taskType:'explore',
    files:{
      'src/cart.ts':load('examples/northwind-cart/src/cart.ts'),
      'src/price.ts':load('examples/northwind-cart/src/price.ts'),
      'src/format.ts':load('examples/northwind-cart/src/format.ts'),
    },
    prompt:'Trace the exported total in src/cart.ts. Report the imported unit price, the quantity and the total as a JSON object with numeric fields price, quantity, total.',
    expected:{price:42,quantity:3,total:126},
  },
  {
    id:'shipping', taskType:'debug',
    files:{
      'orders/__init__.py':'',
      'orders/invoice.py':'from .shipping import fee\n\ndef total(subtotal, member):\n    return subtotal + fee(subtotal, member)\n',
      'orders/shipping.py':'from .policy import STANDARD, LIMIT\n\ndef fee(cents, member):\n    return 0 if member or cents > LIMIT else STANDARD\n',
      'orders/policy.py':'LIMIT = 8300\nSTANDARD = 650\n',
      'tests/test_total.py':'from orders.invoice import total\n\ndef test_minimum():\n    assert total(8300, False) == 8300\n',
    },
    prompt:'Diagnose test_minimum in tests/test_total.py. Follow the source to find the current returned total, the expected total and the comparison operator needed to make the free shipping boundary inclusive. Return JSON fields actual, expected, operator.',
    expected:{actual:8950,expected:8300,operator:'>='},
  },
  {
    id:'wire',taskType:'explore',
    files:{...source('src/mcp/mcp-server.ts'),...source('src/mcp/compact.ts'),
      ...source('src/types.ts'),...source('src/version.ts')},
    prompt:'In src/mcp/mcp-server.ts, trace compact output to its implementation. For grep_search, report its only required argument and the compact match columns in wire order. Return JSON with fields required (a string) and columns (an array).',
    expected:{required:'pattern',columns:['file','lineNumber','column','lineText']},
  },
  {
    id:'repair',taskType:'edit', edit:'config.json',
    files:{
      'src/billing.js':'import { net } from "./net.js";\nexport const total = (qty, config) => net(qty * config.price, config.rebate);\n',
      'src/net.js':'export const net = (base, bps) => Math.round(base * (10000 - bps) / 10000);\n',
      'config.json':'{"price":400,"rebate":12,"currency":"CNY"}\n',
      'tests/receipt.js':'import { total } from "../src/billing.js";\nexport function check(config) {return total(5, config) === 1750;}\n',
    },
    prompt:'The check in tests/receipt.js fails. Trace the calculation and fix the rebate for a 12.5 percent discount by editing only the rebate field of config.json. Preserve all other values. Do not run any code. Return JSON with the new numeric rebate field.',
    expected:{rebate:1250},
  },
];

function promptFor(c) {
  return c.prompt+' Inspect files using only Foreshadow MCP tools. '+(c.edit?'Use a local edit tool for the change. ':'Do not change files. ')+
    'Do not access other projects or use external services. Give only the final JSON object without commentary or Markdown.';
}
function fingerprint(c) {
  return createHash('sha256').update(JSON.stringify([promptFor(c),c.files,c.taskType])).digest('hex');
}
function prepare(c,cwd) {
  for (const [name,text] of Object.entries(c.files)) {
    const file = path.join(cwd,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text,'utf8');
  }
}
function evaluate(c,cwd,text) {
  const result = { answer:false, files:false };
  // Require an exact JSON object on the final line(s), allowing prose before it.
  const match = text.trim().replace(/\x60{3}json|\x60{3}/gi,'').match(/\{[^{}]*\}\s*$/);
  try { if (match) result.answer = isDeepStrictEqual(JSON.parse(match[0]), c.expected); } catch { /* incorrect */ }
  try {
    const actual = [];
    for (const file of fs.readdirSync(cwd,{recursive:true})) {
      const name = file.replaceAll('\\','/');
      const target = path.join(cwd,file);
      const stat = fs.lstatSync(target);
      if (stat.isDirectory()) continue;
      if (!stat.isFile() || stat.size > 1024 * 1024 || !Object.hasOwn(c.files,name)) return result;
      const data = fs.readFileSync(target,'utf8');
      if (c.edit === name) {
        const config = JSON.parse(data);
        if (!isDeepStrictEqual(config,{...JSON.parse(c.files[name]), ...c.expected})) return result;
        const receipt = Math.round(5 * config.price * (10000 - config.rebate) / 10000);
        if (receipt !== 1750) return result;
      } else if (data !== c.files[name]) return result;
      actual.push(name);
    }
    result.files = isDeepStrictEqual(actual.sort(),Object.keys(c.files).sort());
  } catch { /* missing/invalid output */ }
  return result;
}
async function withProject(c,fn) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const cwd = fs.mkdtempSync(path.join(parent, 'foreshadow-pair-'));
  try { prepare(c,cwd);return await fn(cwd); }
  finally {
    if (path.dirname(cwd) === parent && path.basename(cwd).startsWith('foreshadow-pair-') &&
        !fs.lstatSync(cwd).isSymbolicLink()) fs.rmSync(cwd,{recursive:true,force:true,maxRetries:15});
  }
}
function order(index) { return index % 2 === 0 ? ['off','adaptive'] : ['adaptive','off']; }
async function live(selected) {
  const codexPath = process.env.FORESHADOW_CODEX_PATH;
  assert(codexPath && path.isAbsolute(codexPath) && fs.statSync(codexPath).isFile(), 'Set FORESHADOW_CODEX_PATH to the official binary.');
  assert(fs.existsSync(stage),'Run npm run build first.');
  let model = process.env.FORESHADOW_EVAL_MODEL || '';
  const previous = process.env.FORESHADOW_EVAL_PREFIX;
  const rows = previous ? JSON.parse('['+fs.readFileSync(previous,'utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).join(',')+']') : [];
  assert(rows.length < selected.length * 2, 'Nothing left to run.');
  let i = 0;
  for (const c of selected) {
    for (const policy of order(cases.indexOf(c))) {
      if (i < rows.length) {
        const row = rows[i++];
        assert(row.id===c.id && row.policy===policy && row.status==='completed' && row.fixture===fingerprint(c),'Invalid prefix');
        if (model) assert.equal(row.model,model);
        model = row.model;
        continue;
      }
      await withProject(c,async cwd => {
        const events = [];
        const session = new CodexSession({ codexPath, nodePath:process.execPath, cliPath:stage,
          turnTimeout:150000, emit:e => { if (e.type==='tool' || e.type==='usage') events.push(e); } });
        try {
          const connection = await session.connect();
          assert(connection.ready && connection.auth==='chatgpt','This experiment requires a signed-in ChatGPT account.');
          if (rows.length) assert.equal(connection.version,rows[0].cli);
          const t0 = performance.now();
          const started = await session.start({cwd,model,prefetch:policy,mode:c.edit?'workspace-write':'read-only',taskType:c.taskType});
          assert(started.model && (!model || started.model===model),'Resolved model changed. Stop the comparison.');
          model = started.model;
          events.length = 0;
          const start = performance.now();
          const response = await session.send(promptFor(c));
          const end = performance.now();
          const checks = evaluate(c,cwd,response.text);
          const calls = events.filter(e=>e.type==='tool' && e.status!=='running');
          const tools = calls.filter(e=>e.source);
          const usage = events.filter(e=>e.type==='usage');
          const sum = key => usage.length && usage.every(e=>Number.isSafeInteger(e[key])) ?
            usage.reduce((n,e)=>n+e[key],0) : null;
          const row = {
            id:c.id,fixture:fingerprint(c),policy,model,cli:connection.version,status:response.status,...checks,
            passed:response.status==='completed' && checks.answer && checks.files,
            startupMs:Math.round(start-t0),turnMs:Math.round(end-start),
            input:sum('input'),cached:sum('cached'),output:sum('output'),
            calls:tools.length,otherTools:calls.length-tools.length,
            toolErrors:calls.filter(e=>e.status==='error').length,
            predictions:tools.filter(e=>e.prediction && e.source!=='direct_execution').length,
            toolWaitMs:tools.every(e=>Number.isFinite(e.waitMs)) ?
              Number(tools.reduce((n,e)=>n+e.waitMs,0).toFixed(3)) : null,
          };
          console.log(JSON.stringify(row));
          if (response.status!=='completed' || !usage.length) throw Error('Incomplete turn or missing usage. Stopping.');
        } finally {
          // On Windows the MCP process can keep its current directory locked.
          await session.close();
        }
      });
    }
  }
}
function summarize(rows,selected) {
  assert.equal(rows.length,selected.length*2);
  assert.equal(new Set(rows.map(r=>r.model)).size,1);
  assert.equal(new Set(rows.map(r=>r.cli)).size,1);
  let sameFixtures = true;
  for (const c of selected) {
    const pair = rows.filter(r=>r.id===c.id);
    assert.deepEqual(pair.map(r=>r.policy),order(cases.indexOf(c)));
    for (const r of pair) {
      assert.match(r.fixture,/^[a-f0-9]{64}$/);
      assert.equal(r.fixture,pair[0].fixture,'Different fixtures in '+c.id);
      if (r.fixture !== fingerprint(c)) sameFixtures = false;
      for (const key of ['input','output','cached','calls','predictions','turnMs','startupMs']) {
        assert(Number.isSafeInteger(r[key]) && r[key]>=0, key);
      }
      assert(r.cached<=r.input && r.predictions<=r.calls && (r.policy!=='off'||r.predictions===0));
      assert.equal(r.passed,r.status==='completed'&&r.answer&&r.files);
    }
  }
  return ['off','adaptive'].map(policy=>{
    const data=rows.filter(r=>r.policy===policy);
    const total=key=>data.reduce((n,r)=>n+Number(r[key]),0);
    const input=total('input'), output=total('output'), cached=total('cached');
    return {policy,sameFixtures,turns:data.length,passed:total('passed'),turnMs:total('turnMs'),startupMs:total('startupMs'),
      input,cached,uncached:input-cached,output,total:input+output,
      toolWaitMs:data.every(r=>Number.isFinite(r.toolWaitMs)) ? Number(total('toolWaitMs').toFixed(3)) : null,
      calls:total('calls'),predictions:total('predictions'),otherTools:total('otherTools'),toolErrors:total('toolErrors')};
  });
}
const args=process.argv.slice(2);
const selected=cases.filter(c=>args.length<2 || args.slice(1).includes(c.id));
assert(selected.length && (args.length<2 || selected.length===args.length-1),'Invalid or duplicate case');
if (args[0]==='--live') {
  await live(selected);
} else if (args[0]==='--report') {
  const json=fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(s=>JSON.parse(s));
  console.log(JSON.stringify(summarize(json,selected),null,2));
} else {
  assert(!args.length || args[0]==='--dry-run','Expected --live, --report or --dry-run');
  for (const c of selected) await withProject(c,async cwd=>{
    assert.equal(evaluate(c,cwd,'{}').answer,false);
    if (c.edit) {
      assert(!evaluate(c,cwd,JSON.stringify(c.expected)).files);
      fs.writeFileSync(path.join(cwd,c.edit),JSON.stringify({...JSON.parse(c.files[c.edit]),...c.expected}));
    }
    assert.deepEqual(evaluate(c,cwd,JSON.stringify(c.expected)),{answer:true,files:true});
    fs.writeFileSync(path.join(cwd,'unexpected.txt'),'unplanned change');
    assert(!evaluate(c,cwd,JSON.stringify(c.expected)).files);
  });
  console.log('Offline verifier checks passed. No model used. --live uses your ChatGPT allowance.');
}
