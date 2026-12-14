'use strict';
const { plain, width, xml } = require('./markdown.cjs');
const { deck, emu, solid } = require('./ppt-package.cjs');
const ink = '102852', blue = '214ED1', white = 'FFFFFF', dark = '0D2049';
const lineHeight = size => Math.ceil(size * 1.48);
const pad = n => String(n).padStart(2,'0');
const space = (x,y,w,h) => '<a:off x="' + emu(x) + '" y="' + emu(y) + '"/><a:ext cx="' + emu(w) + '" cy="' + emu(h) + '"/>';

// Pre-wrap Latin words and CJK characters instead of placing a full chapter
// in one auto-shrinking text box. Keep each paragraph editable in PowerPoint.
function wrap(text, points, size) {
  const limit = (points - 4) * 1.91 / size;
  const result = [];
  let line = '', used = 0;
  function finish() {
    result.push(line.trimEnd());
    line = '';
    used = 0;
  }
  for (const token of text.match(/[A-Za-z0-9_'-]+|./gu) || []) {
    const len = width(token);
    if (used && len + used > limit && len < limit) finish();
    if (!used && token === ' ') continue;
    for (const c of token) {
      const advance = width(c);
      if (used && used + advance > limit) finish();
      line += c;
      used += advance;
    }
  }
  if (line || !result.length) finish();
  return result;
}

function runs(lines, size, color, bold, align = 'l', mono = false) {
  return lines.map(s => '<a:p><a:pPr algn="' + align + '"><a:lnSpc><a:spcPts val="' + lineHeight(size)*100 +
    '"/></a:lnSpc><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr><a:r><a:rPr lang="zh-CN" ' +
    'altLang="en-US" sz="' + size*100 + '" b="' + (bold ? '1' : '0') + '">' + solid(color) +
    '<a:latin typeface="' + (mono ? 'Consolas' : 'Calibri') + '"/><a:ea typeface="Microsoft YaHei"/></a:rPr>' +
    '<a:t>' + xml(s) + '</a:t></a:r></a:p>').join('');
}

function page(bg) {
  let id = 1;
  const result = { bg, body:'' };
  function shape(x,y,w,h,fill,geometry='rect',body='') {
    result.body += '<p:sp><p:nvSpPr><p:cNvPr id="' + (++id) + '" name="' + (body ? 'Text ' : 'Accent ') +
      id + '"/><p:cNvSpPr' + (body ? ' txBox="1"' : '') + '/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm>' +
      space(x,y,w,h) + '</a:xfrm><a:prstGeom prst="' + geometry + '"><a:avLst/></a:prstGeom>' +
      (fill ? solid(fill) : '<a:noFill/>') + '<a:ln><a:noFill/></a:ln></p:spPr>' + body + '</p:sp>';
  }
  function text(x,y,w,lines,size,color,bold=false,align='l',mono=false) {
    const h = lineHeight(size) * lines.length + 4;
    const body = '<p:txBody><a:bodyPr wrap="none" lIns="0" rIns="0" tIns="0" bIns="0" anchor="t">' +
      '<a:noAutofit/></a:bodyPr><a:lstStyle/>' + runs(lines,size,color,bold,align,mono) + '</p:txBody>';
    shape(x,y,w,h,null,'rect',body);
    return h;
  }
  function table(y,rows,widths,size) {
    const h = rows.reduce((s,r) => s + r.height,0);
    result.body += '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + (++id) + '" name="Table ' + id +
      '"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm>' + space(52,y,856,h) + '</p:xfrm>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">' +
      '<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>' +
      widths.map(v => '<a:gridCol w="' + emu(v) + '"/>').join('') + '</a:tblGrid>' +
      rows.map(({height,cells,index}) => '<a:tr h="' + emu(height) + '">' +
        cells.map(lines => '<a:tc><a:txBody><a:bodyPr wrap="none"/><a:lstStyle/>' +
          runs(lines,size,index ? ink : white,!index) + '</a:txBody><a:tcPr marL="101600" marR="101600" ' +
          'marT="38100" marB="38100" anchor="ctr">' +
          ['L','R','T','B'].map(edge => '<a:ln' + edge + ' w="6350">' + solid(white) + '</a:ln' + edge + '>').join('') +
          solid(index ? index%2 ? 'E8F0FF' : 'F5F8FD' : blue) +
          '</a:tcPr></a:tc>').join('') + '</a:tr>').join('') +
      '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
  }
  return Object.assign(result,{shape,text,table});
}

function cover(title,subtitle) {
  const s = page(dark);
  // Original, editable geometric cover accents, outside the text column.
  [[740,0,220,540,'17377C'],[680,58,262,355,'2455D7'],[792,155,161,229,'487DFC'],
    [680,374,140,39,'91DEEA']].forEach(d => s.shape(...d,'parallelogram'));
  let size = 40;
  while (size > 22 && wrap(title,588,size).length > 4) size -= 2;
  const lines = wrap(title,588,size);
  const intro = subtitle ? wrap(subtitle,581,18) : [];
  const h = lines.length * lineHeight(size) + (intro.length ? 24 + intro.length * lineHeight(18) : 0);
  if (h > 408) throw new Error('标题过长，请缩短首个一级标题后再导出幻灯片。');
  const top = (540 - h)/2;
  s.shape(58,top-24,75,5,'72D9E7');
  s.text(58,top,588,lines,size,white,true);
  if (intro.length) s.text(58,top + lineHeight(size)*lines.length + 24,581,intro,18,'C5DCFF');
  return s;
}

function presentation(blocks, title) {
  const pages = [];
  if (title) {
    const intro = blocks[0]?.kind === 'paragraph' ? plain(blocks[0].text) : '';
    const useIntro = intro && wrap(intro,581,18).length <= 3;
    pages.push(cover(title,useIntro ? intro : ''));
    if (useIntro) blocks = blocks.slice(1);
  }
  let s, y, start, heading = '';
  const end = 476;
  function begin() {
    if (pages.length >= 100) throw new Error('演示文稿超过 100 页，请按章节分次导出。');
    s = page(white);
    pages.push(s);
    s.shape(52,33,45,5,blue);
    s.shape(97,33,14,5,'50BDC9');
    y = 55;
    if (heading) {
      let size = 29;
      while (size > 20 && wrap(heading,856,size).length > 2) size--;
      const lines = wrap(heading,856,size);
      if (lines.length > 3) throw new Error('章节标题过长，请拆成标题和正文。');
      y += s.text(52,49,856,lines,size,ink,true) + 12;
    }
    start = y;
  }
  function tabulate(rows) {
    const n = rows.reduce((m,r) => Math.max(m,r.length),0);
    if (n > 10 || rows.length > 1000) throw new Error('表格过宽或过长，请拆分表格或导出 Excel。');
    const widths = Array(n).fill(8);
    rows.forEach(row => row.forEach((t,i) => { widths[i] = Math.max(widths[i], Math.min(31,width(t))); }));
    const sum = widths.reduce((a,b) => a+b);
    const cols = widths.map(w => 54 + (856 - n*54) * w/sum);
    const size = n > 6 ? 13 : (rows.length <= 5 && n <= 4 ? 18 : 16);
    function row(r,index) {
      const cells = cols.map((w,j) => wrap(r[j] || '',w-16,size));
      return { index,cells,height:Math.max(...cells.map(c => c.length)) * lineHeight(size) + (size === 18 ? 25 : 13) };
    }
    const header = row(rows[0],0);
    let slice = [header], h = header.height;
    if (h > end - start) throw new Error('表头过长，请缩减单元格内容或导出 Excel。');
    if (h > end-y) begin();
    for (let i = 1; i < rows.length; i++) {
      const next = row(rows[i],i);
      if (header.height + next.height > end - start) throw new Error('单行表格内容过长，请拆分内容或导出 Excel。');
      if (h + next.height > end - y) {
        if (slice.length > 1) s.table(y,slice,cols,size);
        begin();
        slice = [header];
        h = header.height;
      }
      h += next.height;
      slice.push(next);
    }
    s.table(y,slice,cols,size);
    y += h + 16;
  }
  let spacious = false;
  for (const [index,b] of blocks.entries()) {
    if (b.level && b.level <= 2) {
      heading = plain(b.text);
      begin();
      // Use larger type when this section contains only a few short points.
      let height = 0;
      for (let j = index+1; j < blocks.length; j++) {
        const next = blocks[j];
        if (next.level && next.level <= 2) break;
        if (next.kind === 'table' || next.kind === 'code') { height = Infinity; break; }
        height += wrap(plain(next.text),782,22).length * lineHeight(22) + 26;
        if (height > end - start) break;
      }
      spacious = height > 0 && height < end - start - 15;
      if (spacious) y += 15;
      continue;
    }
    if (!s) begin();
    if (b.kind === 'table') { tabulate(b.rows); continue; }
    const code = b.kind === 'code', quote = b.kind === 'quote';
    const size = code ? 15 : spacious ? 22 : b.level ? 21 : 19;
    const indent = b.prefix ? Math.max(34,Math.ceil(width(b.prefix)*9 + 10)) : quote || code ? 16 : 0;
    const lines = wrap(code ? b.text : plain(b.text),856 - indent - (code ? 14 : 0),size);
    const line = lineHeight(size);
    let pos = 0;
    while (pos < lines.length) {
      const rest = lines.length - pos;
      if ((rest * line + 8 <= end - start && rest * line + 8 > end - y) ||
          end - y < line * Math.min(rest,2) + 8 || (b.level && end-y < 100)) begin();
      const count = Math.min(rest,Math.floor((end-y-8)/line));
      if (quote || code) s.shape(52,y-1,code ? 856 : 4,line*count+7,code ? 'EDF3FD' : '3BA9B6');
      if (!pos && b.prefix) s.text(52,y,indent,[b.prefix],spacious ? 21 : 18,blue,true);
      y += s.text(52+indent,y,856-indent,lines.slice(pos,pos+count),size,
        b.level || quote ? blue : ink,Boolean(b.level),'l',code) + (code ? 3 : spacious ? 22 : 10);
      pos += count;
    }
  }
  pages.forEach((slide,i) => {
    if (slide.bg === dark) return;
    slide.shape(52,496,801,1.5,'D9E3F6');
    slide.shape(52,496,801*(i+1)/pages.length,1.5,blue);
    slide.text(828,486,80,[pad(i+1) + ' / ' + pad(pages.length)],12,'466695',true,'r');
  });
  return deck(title,pages);
}

module.exports = { presentation };
