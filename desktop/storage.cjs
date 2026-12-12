'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { serialize, deserialize } = require('node:v8');
const { deflateRawSync, inflateRawSync } = require('node:zlib');
const { beginReview } = require('./review.cjs');

function saveFile(file, bytes) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function validateServer({name,command,args=[],enabled=false}={}) {
  if (typeof name!=='string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(name) ||
      /^(foreshadow|constructor|prototype)$/i.test(name)) throw new Error('请输入可用的服务名称，foreshadow 为内置服务。');
  if (typeof command!=='string' || !path.isAbsolute(command) || /[\r\n\0]/.test(command) ||
      (process.platform==='win32' && (!/^[a-z]:[\\/]/i.test(command) || !/\.exe$/i.test(command)))) {
    throw new Error('请选择本机可执行程序的绝对路径。Windows 需要 .exe 文件。');
  }
  if (enabled && !fs.statSync(command,{throwIfNoEntry:false})?.isFile()) throw new Error('找不到插件程序。');
  if (!Array.isArray(args) || args.length>32 || args.some(a=>typeof a!=='string' || /[\r\n\0]/.test(a) || a.length>2048)) {
    throw new Error('最多 32 项启动参数，每项不超过 2048 个字符。');
  }
  if (args.some(a=>/(api[-_]?key|password|token=|secret=|bearer\s+|^sk-.{10})/i.test(a))) throw new Error('请勿在参数中保存密钥。');
  return {name,command,args:[...args],enabled:enabled===true};
}

class LocalStore {
  constructor(folder,vault) {
    this.dir = path.join(folder,'checkpoints');
    this.vault = vault;
    this.serverFile = path.join(folder,'servers.json');
    this.servers = [];
    if (fs.existsSync(this.serverFile)) {
      const entries = JSON.parse(fs.readFileSync(this.serverFile,'utf8'));
      this.servers = entries.slice(0,12).map(s => {
        try { return validateServer(s); }
        catch { return validateServer({...s,enabled:false}); }
      });
    }
    this.list = [];
    if (fs.existsSync(this.dir) && this.available()) {
      for (const file of fs.readdirSync(this.dir)) {
        if (!/^[0-9a-f-]{36}\.point$/.test(file)) continue;
        try {
          const record = this.read(file.slice(0,36),true);
          if (record.id+'.point' === file) this.list.push(record);
        } catch { /* Independent records survive a moved or unreadable checkpoint. */ }
      }
    }
    this.list.sort((a,b)=>b.createdAt-a.createdAt);
  }
  available() {
    return this.vault?.isEncryptionAvailable() &&
      (process.platform!=='linux' || this.vault.getSelectedStorageBackend?.()!=='basic_text');
  }
  updateServers(list) {
    if (list.length>12) throw new Error('最多保存 12 个自定义 MCP 服务。');
    saveFile(this.serverFile,JSON.stringify(list,null,2));
    this.servers = list;
  }
  saveServer(settings) {
    const item = validateServer(settings);
    this.updateServers([...this.servers.filter(s=>s.name!==item.name),item]);
  }
  removeServer(name) { this.updateServers(this.servers.filter(s=>s.name!==name)); }
  // Encrypt the small index and the full snapshot separately so startup only
  // decrypts the index. Neither plaintext file bytes nor paths are persisted here.
  write(info,snapshot) {
    if (!this.available()) throw new Error('系统加密服务不可用，无法保存检查点。');
    const header = this.vault.encryptString(JSON.stringify(info));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(header.length);
    const content = deflateRawSync(serialize({id:info.id,data:snapshot.checkpoint()}),{level:2});
    const bytes = this.vault.encryptString(content.toString('base64'));
    saveFile(path.join(this.dir,info.id+'.point'),Buffer.concat([size,header,bytes]));
  }
  read(id,metadataOnly=false) {
    if (!this.available() || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('检查点不可用。');
    const file = path.join(this.dir,id+'.point');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size>55000000) throw new Error('检查点无效。');
    const fd = fs.openSync(file,'r');
    try {
      const size = Buffer.alloc(4);
      fs.readSync(fd,size);
      const length = size.readUInt32LE();
      if (!length || length>65536 || length+4>=stat.size) throw new Error('检查点已损坏。');
      const header=Buffer.alloc(length);
      fs.readSync(fd,header);
      const info = JSON.parse(this.vault.decryptString(header));
      if (info.id!==id) throw new Error('检查点不匹配。');
      if (metadataOnly) return info;
      const body=Buffer.alloc(stat.size-4-length);
      fs.readSync(fd,body);
      const record = deserialize(inflateRawSync(Buffer.from(this.vault.decryptString(body),'base64'),{maxOutputLength:40000000}));
      if (record.id!==id || record.data.root!==info.cwd) throw new Error('检查点内容不匹配。');
      return record.data;
    } finally { fs.closeSync(fd); }
  }
  saveCheckpoint(task,snapshot) {
    if (this.list.length>=20) throw new Error('已保存 20 个检查点，请先删除旧的检查点。');
    const count = snapshot.state().files.filter(f=>f.status==='pending').length;
    if (!count) throw new Error('没有待审查文件。');
    const info={id:randomUUID(),title:task.title,cwd:task.cwd,count,createdAt:Date.now()};
    this.write(info,snapshot);
    this.list.unshift(info);
    return info.id;
  }
  lookup(id,cwd) {
    const info=this.list.find(i=>i.id===id&&i.cwd===cwd);
    if (!info) throw new Error('本项目中没有这个检查点。');
    return info;
  }
  async load(id,cwd) {
    const info=this.lookup(id,cwd);
    return {info,snapshot:await beginReview(cwd,this.read(id))};
  }
  refresh(id,cwd,snapshot) {
    const info=this.lookup(id,cwd);
    const count=snapshot.state().files.filter(f=>f.status==='pending').length;
    this.write({...info,count},snapshot);
    info.count=count;
  }
  remove(id,cwd) {
    this.lookup(id,cwd);
    fs.unlinkSync(path.join(this.dir,id+'.point'));
    this.list=this.list.filter(i=>i.id!==id);
  }
}
module.exports={LocalStore,validateServer};
