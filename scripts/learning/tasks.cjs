'use strict';
// Original, deterministic microtasks. Model output is only parsed as data.
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const ops=['<','<=','>','>='];
const repairs=[
  ['freight','free shipping starts at 40',40,'>','>=',0,5],
  ['stock','warn strictly below 12 units',12,'<=','<',1,0],
  ['standby','admit if there are at most 7 waiting',7,'<','<=',1,0]
];
function repair(i){
  const [name,requirement,n,wrong,right,yes,no]=repairs[i];
  const src="'use strict';\nmodule.exports = function "+name+"(value) {\n  return value "+wrong+" "+n+" ? "+yes+" : "+no+";\n};\n";
  const samples=Array.from({length:7},(_,k)=>{
    const v=k+n-3;
    return [v,(i===0?v>=n:i===1?v<n:v<=n)?yes:no];
  });
  const spec='input,expected\n'+samples.map(r=>r.join(',')).join('\n');
  const code=name+'.js';
  const runner="const fn=require('./"+code+"');const assert=require('node:assert/strict');for(const [v,w] of "+JSON.stringify(samples)+")assert.equal(fn(v),w);";
  const tests=dir=>spawnSync(process.execPath,['-e',runner],{cwd:dir,timeout:3000,windowsHide:true}).status===0;
  return {files:{[code]:src,'cases.csv':spec},
    text:'Fix the boundary bug in @'+code+' ('+requirement+'). @cases.csv lists regression cases. Return only the replacement comparison operator, one of < <= > >=. No commands, edits or web. The local checker will apply the patch and run tests.',
    check(answer,dir){
      if(!ops.includes(answer))return false;
      // Start from the trusted fixture. No reply is executable.
      const target=path.join(dir,code);
      assert(!tests(dir));
      try{
        fs.writeFileSync(target,src.replace(' '+wrong+' ',' '+ops[ops.indexOf(answer)]+' '));
        return tests(dir);
      }finally{fs.writeFileSync(target,src);}
    },expected:right};
}
function dispatch(i){
  const stock=[8,11,9][i];
  const orders=[
    [['a',2,3],['b',1,6],['c',3,2],['d',4,1]],
    [['e',3,4],['f',2,7],['g',1,3],['h',4,1]],
    [['m',1,4],['n',3,2],['p',4,1],['q',2,4]]
  ][i];
  function simulate(submitted){
    const shipped=[],waiting=[];
    let remaining=stock;
    for(const [id,,qty] of [...orders].sort((x,y)=>x[1]-y[1])){
      if(submitted?submitted.includes(id):remaining>=qty){
        remaining-=qty;
        shipped.push(id);
      }else waiting.push(id);
    }
    return {shipped,waiting,remaining};
  }
  const goal=simulate();
  return {files:{
    'orders.csv':'id,priority,units\n'+orders.map(r=>r.join(',')).join('\n'),
    'inventory.log':'starting units = '+(stock+2)+'\nreserved units = 2\navailable units = '+stock+'\n'
  },text:'Dispatch the orders in @orders.csv using available units in @inventory.log. Independently verify inventory with the file reading tool before deciding. Process lower priority numbers first. Ship whole orders when they fit, skip shortages and continue. Return only the JSON array of order IDs to ship, in processing order. No commands, edits or web. A local simulator commits your plan.',
    check(answer,_,tools){
      let ids;
      try{ids=JSON.parse(answer);}catch{return false;}
      if(!Array.isArray(ids)||!tools.some(t=>t.name==='read_file'&&t.status==='done'))return false;
      const x=simulate(ids);
      return JSON.stringify(ids)===JSON.stringify(x.shipped)&&JSON.stringify(x)===JSON.stringify(goal);
    },expected:JSON.stringify(goal.shipped)};
}
function make(kind,index){
  assert(['repair','dispatch'].includes(kind)&&Number.isInteger(index)&&index>=0&&index<=2);
  return (kind==='repair'?repair:dispatch)(index);
}
module.exports={make};
