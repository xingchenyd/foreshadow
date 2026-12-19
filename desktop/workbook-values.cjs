'use strict';

// Only add a human-readable value when the cell has an unambiguous numeric
// format. Keep the stored number as-is. Never evaluate workbook expressions.
const builtIn=new Map([
  [9,'percent'],[10,'percent'],[14,'date'],[15,'date'],[16,'date'],[17,'date'],
  [18,'time'],[19,'time'],[20,'time'],[21,'time'],[22,'datetime'],
  [45,'time'],[46,'duration'],[47,'time']
]);
function customKind(code){
  if(typeof code!=='string'||code.length>300)return;
  // Skip conditional/locale-dependent calendars. Quoted and escaped
  // literals, colors, international locale names and padding are not fields.
  const pattern=code.replace(/"[^"]*"|\\.|\[\$-[a-f0-9]+\]|\[(?:black|blue|cyan|green|magenta|red|white|yellow)\]|[_*]./gi,'');
  if(/["\\]|\[[^\]]*[<>=]/.test(pattern))return;
  const first=pattern.split(';')[0].trim();
  if(/^[#,0.?]+%$/.test(first))return 'percent';
  if(/\[(?:h{1,2}|m{1,2}|s{1,2})\]/i.test(first))return 'duration';
  const tokens=first.replace(/am\/pm|a\/p/gi,'');
  if(!/^[ymdhs./:\- 0年月日时分秒]+$/i.test(tokens))return;
  const date=/[yd]|mmm/i.test(tokens);
  const time=/[hs]/i.test(tokens);
  if(date)return time?'datetime':'date';
  if(time)return 'time';
}

function styles(xml,parse){
  const formats=new Map(builtIn),ids=[];
  let section=false;
  parse(xml,{
    open(tag,a){
      if(tag==='numFmt')formats.set(Number(a.numFmtId),customKind(a.formatCode));
      if(tag==='cellXfs')section=true;
      if(section&&tag==='xf')ids.push(a.applyNumberFormat==='0'||a.applyNumberFormat==='false'?null:Number(a.numFmtId));
    },
    close(tag){if(tag==='cellXfs')section=false;}
  });
  return ids.map(id=>formats.get(id));
}

const day=86400000;
const pad=n=>String(n).padStart(2,'0');
function calendar(number,kind,mac){
  if(!Number.isFinite(number)||number<0||number>2958466)return;
  let days=Math.floor(number);
  let ticks=Math.round((number-days)*day);
  if(ticks===day){ticks=0;days++;}
  const h=Math.floor(ticks/3600000)+(kind==='duration'?days*24:0);
  const clock=pad(h)+':'+pad(Math.floor(ticks/60000)%60)+':'+pad(Math.floor(ticks/1000)%60)+
    (ticks%1000?'.'+String(ticks%1000).padStart(3,'0'):'');
  if(kind==='duration'||kind==='time')return clock;
  // Day 60 on the Windows epoch refers to Excel's fictitious 1900-02-29.
  if(!mac&&(days===0||days===60))return;
  const epoch=mac?Date.UTC(1904,0,1):Date.UTC(1899,11,31);
  const date=new Date(epoch+(days-(!mac&&days>60?1:0))*day);
  if(date.getUTCFullYear()>9999)return;
  return date.toISOString().slice(0,10)+(kind==='datetime'||ticks?' '+clock:'');
}

function percentage(raw){
  // Shift the decimal point of the stored value exactly. Avoid rounding
  // or inventing binary floating-point digits (e.g. 0.29 * 100).
  const m=/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(raw.replace(/^([-+]?)\./,(_,sign)=>sign+'0.'));
  if(!m)return;
  const digits=m[2]+(m[3]||'');
  const dot=m[2].length+Number(m[4]||0)+2;
  if(dot < -16||dot>24)return;
  const whole=(dot>0?digits.slice(0,dot).padEnd(dot,'0'):'0').replace(/^0+(?=\d)/,'');
  const decimal=('0'.repeat(Math.max(-dot,0))+digits.slice(Math.max(0,dot))).replace(/0+$/,'');
  return m[1]+whole+(decimal?'.'+decimal:'')+'%';
}

function annotate(raw,kind,mac=false){
  if(!kind||!raw||raw.length>48||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw))return raw;
  const formatted=kind==='percent'?percentage(raw):calendar(Number(raw),kind,mac);
  return formatted?raw+' ['+formatted+']':raw;
}
module.exports={annotate,styles,customKind};
