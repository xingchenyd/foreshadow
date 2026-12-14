import type { RankedCandidate } from './prediction.js';

// Deliberately coarse. A profile is 36 small counts, without paths, prompts,
// project names or user text. Never turn a remembered path into a candidate.
export const groups = ['implementation','test','types','entry','ui','data'] as const;
export function group(file:string) {
  const f=file.replaceAll('\\','/').toLowerCase();
  if (/(?:^|\/)(?:tests?|spec|__tests__)(?:\/|$)|(?:^|\/)test_|[._-](?:spec|test)[._]/.test(f)) return 1;
  if (/\.d\.ts$|(?:^|\/)(?:types?|interfaces?|schema)(?:[./])/.test(f)) return 2;
  if (/(?:^|\/)(?:index|main|bootstrap|entry|__init__)\./.test(f)) return 3;
  if (/\.[jt]sx$|(?:^|\/)(?:views?|components?|pages?|ui)\//.test(f)) return 4;
  if (/(?:^|\/)(?:repo|db|data|storage|database|models?|store|api)(?:[./])/.test(f)) return 5;
  return 0;
}
export function parseHabits(raw = ''):number[] {
  if (!raw || raw.length > 180) return [];
  let data;
  try { data=JSON.parse(raw); } catch { return []; }
  return Array.isArray(data) && data.length===36 && data.every(i=>Number.isInteger(i)&&i>=0&&i<=255) ? data : [];
}
export function favor(source:string, candidates:RankedCandidate[], counts:number[]) {
  if (!counts.length || candidates.length<2) return candidates;
  const index=group(source)*6;
  const row=counts.slice(index,index+6);
  const total=row.reduce((a,b)=>a+b,0);
  if(total<3) return candidates;
  const best=Math.max(...row);
  if(best<3 || best/total<0.6) return candidates;
  const target=row.indexOf(best);
  const matches=(item:RankedCandidate)=> group(item.path)===target;
  if(!candidates.some(matches)||candidates.every(matches)) return candidates;
  const boost=Math.min(12,Math.round(4+best/total*6+Math.log2(best)));
  return candidates.map((item):RankedCandidate=>matches(item)
    ? {...item,score:Math.min(100,item.score+boost),reasons:[...item.reasons,'habit']}
    : item).sort((a,b)=>b.score-a.score).map((item,i)=>({...item,rank:i+1}));
}
