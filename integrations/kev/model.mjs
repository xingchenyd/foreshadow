// Optional offline evaluation only. Download is a separate, explicit action.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';

export const revision='5a827091b3d58fe4fdfc02a5a5b2ce364047d678';
const repo='onnx-community/kev-0.6b-ONNX';
const files={
  'config.json':'40ce1c875acf016ab7742ecdc45d3bad0fe8c51d3ead0ca2263ec5eb4e96f42d',
  'added_tokens.json':'c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680',
  'merges.txt':'8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5',
  'special_tokens_map.json':'6676f091c8bc4d1b50146427cfde92073402866b87b6e39223227931b70083e9',
  'tokenizer_config.json':'3c04ed3ca964ea2f6b2b5faf0dc4d31aec1cb1e8b4bcf63f402d295046b422b5',
  'tokenizer.json':'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539',
  'vocab.json':'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910',
  'onnx/model_q4.onnx':'db4657bb2f14f073cb4d289260dfc50af31adc1260a04cb2fe17c4f03da0881a',
  'onnx/model_q4.onnx_data':'20668ed757f5de294c254cab111910fbc37fb11addca8189e3f58b3c695f90f1'
};
async function verify(file,expected){
  const h=createHash('sha256');
  for await(const part of fs.createReadStream(file))h.update(part);
  if(h.digest('hex')!==expected)throw Error('Unexpected file digest: '+path.basename(file));
}
export async function setup(root,download=false){
  for(const [name,sum] of Object.entries(files)){
    const file=path.resolve(root,repo,name);
    if(download&&!fs.existsSync(file)){
      fs.mkdirSync(path.dirname(file),{recursive:true});
      const result=await fetch('https://huggingface.co/'+repo+'/resolve/'+revision+'/'+name+'?download=true');
      if(!result.ok)throw Error(String(result.status));
      const tmp=file+'.'+process.pid+'.part';
      try{
        await pipeline(result.body,fs.createWriteStream(tmp,{flags:'wx'}));
        await verify(tmp,sum);
        fs.renameSync(tmp,file);
      }finally{fs.rmSync(tmp,{force:true});}
    }else await verify(file,sum);
  }
}
export async function classifier(root){
  await setup(root);
  const {env}=await import('@huggingface/transformers');
  env.allowRemoteModels=false;
  env.allowLocalModels=true;
  env.localModelPath=path.resolve(root)+path.sep;
  const {OpenJev,noul}=await import('open-jev');
  const model=await OpenJev.load({model:'kev-0.6b',dtype:'q4',device:'cpu'});
  return {
    async scores(state, questions) {
      const pack = Object.fromEntries(Object.entries(questions).map(([k,q]) => [k,noul(q)]));
      const result = await model.decide(state, pack);
      return Object.fromEntries(Object.entries(result).map(([key,value]) => [key,value.probability]));
    },
    async predict(state){
      const [r]=await model.decide(state,[noul('The agent is stuck repeating an unsuccessful action without new evidence or a change in the workspace.')]);
      return r.probability;
    },
    close:()=>model.dispose()
  };
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv[2]==='download')await setup(process.argv[3]||'models',true);
  else{
    const c=await classifier(process.argv[2]||'models');
    try{console.log(await c.predict('Read A failed twice. No changes.'));}finally{await c.close();}
  }
}
