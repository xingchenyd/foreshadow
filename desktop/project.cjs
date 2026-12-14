'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn,execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { isUtf8 } = require('node:buffer');
const exec=promisify(execFile);
const win=process.platform==='win32';
const omit=/^(?:\.git|node_modules|\.venv|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.foreshadow-.*|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx))$/i;
const generatedDir=/^(?:dist|dist-test|build|vendor|venv|__pycache__|coverage|\.cache|\.next|\.turbo|\.idea|target)$/i;

function projectRoot(cwd) {
  if (!cwd || !path.isAbsolute(cwd) || !fs.statSync(cwd,{throwIfNoEntry:false})?.isDirectory() ||
      path.relative(cwd,fs.realpathSync.native(cwd))) throw new Error('请重新选择可用的项目目录。');
  return cwd;
}
function child(cwd,relative) {
  const root=projectRoot(cwd);
  if (!relative || relative==='.') return root;
  if (typeof relative!=='string' || relative.length>4096) throw new Error('无效的相对路径。');
  let item=root;
  for (const part of relative.split('/')) {
    if (!part || part==='.' || part==='..' || omit.test(part) || /[\\:\x00-\x1f]|[. ]$/.test(part)) {
      throw new Error('只允许预览项目内的普通文件。');
    }
    item=path.join(item,part);
    if (fs.lstatSync(item).isSymbolicLink() || path.relative(item,fs.realpathSync.native(item))) throw new Error('不跟随链接。');
  }
  return item;
}
async function listFiles(cwd,relative='') {
  const folder=child(cwd,relative);
  const items=[];
  const dir=await fsp.opendir(folder);
  for await (const entry of dir) {
    if (omit.test(entry.name)||entry.isSymbolicLink()||(!entry.isDirectory()&&!entry.isFile())) continue;
    items.push({name:entry.name,path:path.posix.join(relative,entry.name),isDirectory:entry.isDirectory()});
    if (items.length>=1000) break;
  }
  return items.sort((a,b)=>Number(b.isDirectory)-Number(a.isDirectory)||a.name.localeCompare(b.name,'zh-CN'));
}
// Search names only. Prefer exact names, then path fragments, then an ordered
// subsequence such as "crtts". All matches are relative to the current project.
function fileScore(relative,query) {
  const lower=relative.toLowerCase(), name=path.posix.basename(lower);
  if(!query) return /^(?:readme\.md|package\.json|pyproject\.toml|cargo\.toml|(?:index|main)\.[^.]+)$/.test(name)?0:1;
  if(name===query || lower===query) return 0;
  if(name.startsWith(query)) return 1;
  if(name.includes(query)) return 2;
  if(lower.includes(query)) return 3;
  let offset=0;
  for(const char of query) {
    const found=lower.indexOf(char,offset);
    if(found<0) return -1;
    offset=found+char.length;
  }
  return 4;
}
async function findFiles(cwd,{query='',limit=30}={},signal) {
  if(typeof query!=='string'||query.length>512||!Number.isInteger(limit)||limit<1) throw new Error('无效的搜索条件。');
  if(!cwd) return {paths:[],truncated:false};
  limit=Math.min(80,limit);
  query=query.trim().replaceAll('\\','/').replace(/^\.\//,'').toLowerCase();
  const root=projectRoot(cwd);
  const queue=[''],matches=[],paths=[];
  let visited=0,truncated=false;
  const deadline=performance.now()+650;
  // Breadth first with a strict entry and directory budget. No project index
  // survives a request, and typing a new query cancels the preceding walk.
  scan: for(const folder of queue) {
    if(signal?.aborted||performance.now()>=deadline) {truncated=true;break;}
    const abs=path.join(root,folder);
    try {
      if(!(await fsp.lstat(abs)).isDirectory()||path.relative(abs,await fsp.realpath(abs))) continue;
      const dir=await fsp.opendir(abs);
      for await (const entry of dir) {
        if(signal?.aborted||++visited>10000||performance.now()>=deadline) {truncated=true;break scan;}
        const {name}=entry;
        if(omit.test(name)||entry.isSymbolicLink()||/[\\:\x00-\x1f]|[. ]$/.test(name)) continue;
        const relative=folder?folder+'/'+name:name;
        if(relative.length>4096) continue;
        if(entry.isDirectory()&&!generatedDir.test(name)) {
          if(queue.length>=400) truncated=true;
          else queue.push(relative);
        } else if(entry.isFile()) {
          const score=fileScore(relative,query);
          if(score>=0) matches.push({relative,score});
        }
      }
    } catch(error) {
      if(!folder) throw error;
      truncated=true;
    }
  }
  matches.sort((a,b)=>a.score-b.score || a.relative.length-b.relative.length || a.relative.localeCompare(b.relative));
  // Recheck the best results against the same ordinary-file boundaries as preview.
  for(const {relative} of matches) {
    if(signal?.aborted||paths.length>=limit||performance.now()>deadline+150) {truncated=true;break;}
    try {
      const abs=path.join(root,relative);
      const stat=await fsp.lstat(abs);
      if(stat.isFile()&&stat.nlink===1&&!path.relative(abs,await fsp.realpath(abs))) paths.push(relative);
    } catch { /* Removed between enumeration and selection. */ }
  }
  return {paths,truncated};
}
async function previewFile(cwd,relative) {
  const file=child(cwd,relative);
  const stat=fs.lstatSync(file,{bigint:true});
  if (!stat.isFile()||stat.nlink!==1n) throw new Error('仅支持普通文本文件。');
  const fd=await fsp.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try {
    const current=await fd.stat({bigint:true});
    if (stat.ino!==current.ino || stat.dev!==current.dev || !current.isFile() || child(cwd,relative)!==file) throw new Error('文件已变更。');
    const limit=256*1024;
    const bytes=Buffer.alloc(limit);
    const {bytesRead}=await fd.read(bytes,0,limit,0);
    const truncated=current.size>BigInt(bytesRead);
    let slice=bytes.subarray(0,bytesRead);
    for (let n=0; n<3 && truncated && !isUtf8(slice);n++) slice=slice.subarray(0,-1);
    if (!isUtf8(slice)||slice.includes(0)) throw new Error('二进制或非 UTF-8 内容无法显示。');
    return {content:slice.toString('utf8'),truncated};
  } finally { await fd.close(); }
}
function gitPath() {
  const dirs=(process.env.PATH||'').split(path.delimiter);
  if(win&&process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles,'Git','cmd'));
  const file=dirs.filter(p=>path.isAbsolute(p)).map(d=>path.join(d,win?'git.exe':'git'))
    .find(f=>fs.statSync(f,{throwIfNoEntry:false})?.isFile());
  if(!file) throw new Error('未找到 Git。');
  return file;
}
async function git(cwd,args) {
  const env={...process.env};
  for(const k of Object.keys(env)) if (/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|CONFIG|OBJECT_DIRECTORY)/i.test(k)) delete env[k];
  const {stdout}=await exec(gitPath(),['--no-pager','--no-optional-locks','-c','core.fsmonitor=false',...args],{
    cwd:projectRoot(cwd),windowsHide:true,timeout:15000,maxBuffer:4*1024*1024,env
  });
  return stdout;
}
async function gitInfo(cwd) {
  if(!cwd) return null;
  const root=await git(cwd,['rev-parse','--show-toplevel']).catch(()=>null);
  if(!root) return null;
  const [branch,branches,status]=await Promise.all([
    git(cwd,['symbolic-ref','--short','HEAD']).catch(()=>'(detached)'),
    git(cwd,['for-each-ref','--format=%(refname:short)','refs/heads']),
    git(cwd,['status','--porcelain=v1','-z','--no-renames','--untracked-files=normal'])
  ]);
  const rows=status.split('\0').filter(Boolean);
  return {root:root.trim(),branch:branch.trim(),branches:branches.trim().split(/\r?\n/).filter(Boolean),
    changes:rows.slice(0,500).map(line=>({path:line.slice(3),status:line.slice(0,2).trim()})),total:rows.length};
}
async function switchBranch(cwd,{name,create=false}) {
  if(typeof name!=='string'|| !name || name.startsWith('-') || name.length>180 || /[\s\0]/.test(name)) throw new Error('无效的分支名称。');
  const info=await gitInfo(cwd);
  if(!info || path.relative(cwd,info.root)) throw new Error('请先选择 Git 仓库根目录。');
  if(info.total) throw new Error('工作区存在改动，请先自行提交或暂存到 stash，再切换分支。');
  if(!create&&!info.branches.includes(name)) throw new Error('只能切换到已有的本地分支。');
  try {
    await git(cwd,['check-ref-format','--branch',name]);
    await git(cwd,['switch','--no-guess',...(create?['-c']:[]),name]);
  } catch { throw new Error('切换失败。请检查分支名称或其他工作区占用。'); }
  return gitInfo(cwd);
}

class Terminal {
  constructor(update) {
    this.update=update;
    this.state={cwd:'',running:false,command:'',output:'',exitCode:null};
  }
  run(cwd,command) {
    if(this.state.running) throw new Error('上一条命令尚未完成。');
    if(typeof command!=='string'||!command.trim()||command.length>4096||command.includes('\0')) throw new Error('请输入有效的命令。');
    projectRoot(cwd);
    const file=win?path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'):'/bin/sh';
    const args=win?['-NoLogo','-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)\n'+command]:['-c',command];
    const proc=spawn(file,args,{cwd,detached:!win,stdio:['ignore','pipe','pipe'],windowsHide:true});
    const state=this.state={cwd,command,running:true,output:'',exitCode:null};
    this.child=proc;
    this.done=new Promise(r=>proc.once('close',code=>{
      clearTimeout(this.timer);
      state.running=false;
      state.exitCode=code??-1;
      this.child=null;
      this.update();r();
    }));
    const append=data=>{state.output=(state.output+data).slice(-65536);this.update();};
    proc.stdout.setEncoding('utf8').on('data',append);
    proc.stderr.setEncoding('utf8').on('data',append);
    proc.on('error',()=>append('无法启动本机终端。'));
    this.timer=setTimeout(()=>this.stop(),10*60*1000);
    this.update();
  }
  async stop() {
    const proc=this.child;
    if(!proc?.pid) return;
    if(win) {
      const tool=path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe');
      await exec(tool,['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,timeout:4000}).catch(()=>proc.kill());
    } else { try { process.kill(-proc.pid,'SIGKILL'); } catch { proc.kill(); } }
    await this.done;
  }
}
module.exports={listFiles,findFiles,previewFile,gitInfo,switchBranch,projectRoot,Terminal};
