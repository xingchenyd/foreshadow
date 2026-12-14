'use strict';

const clean = s => s.toWellFormed().replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
const xml = s => clean(String(s)).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

// Render a small common subset of Markdown. Link destinations are printed
// as text. No URLs are loaded and no executable document objects are emitted.
function inline(text) {
  const result = [];
  const pattern = /\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60|!?\[([^\]\n]{1,360})\]\(([^)\n]{1,1800})\)|(?<![\w*])\*([^\s*\n][^*\n]*?)\*(?![\w*])/g;
  let offset = 0;
  for (const part of text.matchAll(pattern)) {
    if (part.index > offset) result.push({ text:text.slice(offset, part.index) });
    if (part[1]) result.push({ text:part[1], bold:true });
    else if (part[2]) result.push({ text:part[2], code:true });
    else if (part[5]) result.push({ text:part[5], italic:true });
    else result.push({ text:part[3] ? part[3] + ' (' + part[4] + ')' : part[4] });
    offset = part.index + part[0].length;
  }
  if (offset < text.length || !result.length) result.push({ text:text.slice(offset) });
  return result;
}
const plain = text => inline(text).map(part => part.text).join('');

function cells(line) {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0,-1);
  return text.split(/(?<!\\)\|/).map(s => s.trim().replaceAll('\\|', '|'));
}

function parse(source) {
  const lines = source.split('\n');
  const blocks = [];
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], text = raw.trim();
    const delimiter = text.match(/^(\x60{3,}|~{3,})/);
    if (fence) {
      if (text.startsWith(fence)) fence = '';
      else blocks.push({ kind:'code', text:raw.replaceAll('\t','    ') });
      continue;
    }
    if (delimiter) { fence = delimiter[1]; continue; }
    if (!text || /^(?:-{3,}|\*{3,}|_{3,})$/.test(text)) continue;
    if (text.includes('|') && lines[i+1]?.includes('|')) {
      const sep = cells(lines[i+1]);
      if (sep.every(s => /^:?-+:?$/.test(s)) && sep.length === cells(text).length) {
        const rows = [cells(text)];
        i++;
        while (i + 1 < lines.length && lines[i+1].includes('|')) rows.push(cells(lines[++i]));
        blocks.push({ kind:'table', rows:rows.map(row => row.map(plain)) });
        continue;
      }
    }
    const heading = text.match(/^(#{1,6})\s+(.+)/);
    const bullet = text.match(/^([-*+]|\d{1,8}[.)、])\s+(.+)/);
    if (heading) blocks.push({ kind:'heading', level:heading[1].length, text:heading[2] });
    else if (bullet) blocks.push({ kind:'list', prefix:bullet[1].length === 1 ? '•' : bullet[1], text:bullet[2] });
    else if (/^>\s?/.test(text)) blocks.push({ kind:'quote', text:text.replace(/^>\s?/, '') });
    else blocks.push({ kind:'paragraph', text });
  }
  if (blocks.length > 8000) throw new Error('段落过多，请分段导出。');
  return blocks;
}

// Approximate display width in half-width units. Account for full-width CJK
// and very wide Latin glyphs when laying out mixed-language slides and tables.
function width(s) {
  let size = 0;
  for (const c of s) size += c.codePointAt(0) > 0x2ff ? 2 : /[MW%@#]/.test(c) ? 1.85 : /[A-Z]/.test(c) ? 1.48 : 1.13;
  return size;
}

module.exports = { clean, xml, inline, plain, parse, width };
