'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const runtime=fs.existsSync(path.join(__dirname,'../dist/mcp/habits.js')) ? path.join(__dirname,'../dist') : path.join(process.resourcesPath,'dist');
const {group}=require(path.join(runtime,'mcp/habits.js'));
const key=cwd=>createHash('sha256').update(cwd||'').digest('hex');
const source=/\.(?:[cm]?[jt]sx?|py|rs|go|java|cs|c|cc|cpp|h|hpp)$/i;
function profile(tasks,after=0,excluded=[]){
  const counts=Array(36).fill(0);let used=0;
  for(const t of tasks.slice(0,40)){
    if(t.provider==='local'||t.status!=='completed'||(t.createdAt??t.updatedAt)<=after||excluded.includes(t.id))continue;
    const seen=new Set();let prev;
    for(const m of t.messages){
      if(m.role==='user'){prev=null;continue;}
      if(m.role!=='tool'||m.name!=='read_file'||m.status!=='done'||!source.test(m.detail))continue;
      if(prev && prev!==m.detail)seen.add(group(prev)*6+group(m.detail));
      prev=m.detail;
    }
    if(seen.size)used++;
    for(const i of seen)counts[i]++;
  }
  return {counts,used};
}
class Memory {
  constructor(root,vault){
    this.vault=vault;
    this.path=path.join(root,'preferences.bin');
    this.data={notes:{},learn:false,since:0};
    if(fs.existsSync(this.path)){
      try{
        const data=JSON.parse(vault.decryptString(fs.readFileSync(this.path)));
        if(!data.notes||typeof data.notes!=='object')throw new Error();
        this.data=data;
      }catch{this.locked=true;}
    }
  }
  action(input,cwd,tasks){
    const {learn,notes,since}=this.data;
    if(!input||typeof input!=='object')throw new Error('请选择记忆操作。');
    if(input.action==='inspect'){
      const {counts,used}=profile(tasks,since,this.data.excluded);
      return {learn,available:!this.locked&&this.vault.isEncryptionAvailable(),used,counts,
        global:notes.all||'',project:cwd?notes[key(cwd)]||'':'',cwd:cwd||''};
    }
    if(this.locked||!this.vault.isEncryptionAvailable())throw new Error('本机加密存储不可用，未更改记忆。');
    if(input.cwd!==(cwd||''))throw new Error('工作区已切换，请重新打开记忆。');
    const updated={...this.data,notes:{...notes}};
    if(input.action==='save'){
      for(const value of [input.global,input.project]){
        if(typeof value!=='string'||value.length>900)throw new Error('每项偏好最多 900 字符。');
      }
      updated.learn=input.learn===true;
      updated.notes.all=input.global.trim();
      if(cwd)updated.notes[key(cwd)]=input.project.trim();
    }else if(input.action==='reset'){
      updated.since=Date.now();
      // A follow-up refreshes updatedAt on legacy tasks without a creation time.
      updated.excluded=tasks.filter(t=>!t.createdAt&&t.id).map(t=>t.id);
      updated.learn=false;updated.notes={};
    }else throw new Error('无效的记忆操作。');
    const temp=this.path+'.'+randomUUID();
    try{
      fs.writeFileSync(temp,this.vault.encryptString(JSON.stringify(updated)),{flag:'wx',mode:0o600});
      fs.renameSync(temp,this.path);
    } finally {if(fs.existsSync(temp))fs.unlinkSync(temp);}
    this.data=updated;
    return this.action({action:'inspect'},cwd,tasks);
  }
  context(cwd,tasks,include){
    const {learn,since,notes}=this.data;
    const {used,counts}=learn?profile(tasks,since,this.data.excluded):{};
    const content=include===true?[notes.all,notes[key(cwd)]].filter(Boolean).join('\n'):'';
    return {content,habits:used>=3?JSON.stringify(counts):undefined};
  }
}
module.exports={Memory,profile};
