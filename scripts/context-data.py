from pathlib import Path
import zipfile,hashlib,json,subprocess
def ensure(file,url,sha):
 if not Path(file).exists():subprocess.run(['curl.exe','-fsSL','--retry','3',url,'-o',file],check=True)
 assert hashlib.sha256(Path(file).read_bytes()).hexdigest()==sha
ensure('conv.zip','https://raw.githubusercontent.com/czyssrs/ConvFinQA/cf3eed2d5984960bf06bb8145bcea5e80b0222a6/data.zip','d764271fae60d81b62e6d58dfc481807ebc8cfbcd633811241723c4a2101072a')
ensure('choice.jsonl','https://huggingface.co/datasets/microsoft/SCBench/resolve/283310bb8c5ba6909dd9a6b1be087d2937f76f6d/data/scbench_choice_eng.jsonl','646aee28b3808ad19e66010be650dc13c454732e541d632862243549e41c2947')
a=json.loads(zipfile.ZipFile('conv.zip').read('data/dev.json'))
s=[json.loads(l) for l in open('choice.jsonl',encoding='utf8')]
inputs={};keys={}
for i in sorted(range(len(a)),key=lambda i:-len(a[i]['annotation']['dialogue_break']))[:3]:
 r=a[i];k='F'+str(i)
 doc='\n'.join(r['pre_text']+[' | '.join(row) for row in r['table_ori']]+r['post_text'])
 inputs[k]={'context':doc,'qs':r['annotation']['dialogue_break']}
 keys[k]=r['annotation']['exe_ans_list']
for i in sorted(range(len(s)),key=lambda i:len(s[i]['context']))[:4]:
 r=s[i];k='S'+str(i);ts=r['multi_turns']
 inputs[k]={'context':r['context'],'qs':[{'input':t['input'],'options':t['options']} for t in ts]}
 keys[k]=['ABCD'[t['options'].index(t['answer'])] for t in ts]
for k,v in inputs.items():
 assert len(v['qs'])==len(keys[k]);print(k,len(v['context']),len(keys[k]))
for name,data in [('prompts',inputs),('labels',keys)]:
 Path(name+'.json').write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
