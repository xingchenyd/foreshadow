'use strict';
const { parse, clean, plain } = require('./exports/markdown.cjs');
const { word } = require('./exports/word.cjs');
const { presentation } = require('./exports/slides.cjs');
const { workbook } = require('./exports/book.cjs');

// Pure local conversion. The caller chooses a destination independently of
// both the supplied title and the document contents.
async function exportDocument(format, text, title = '') {
  if (typeof text !== 'string' || !text.trim()) throw new Error('没有可导出的正文。');
  if (text.length > 240000) throw new Error('内容过长，请分段导出（每次最多 240,000 个字符）。');
  const normalized = clean(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const markdown = normalized.trim().match(/^\x60{3}(?:markdown|md)[ \t]*\n([\s\S]+)\n\x60{3}$/i);
  const source = markdown ? markdown[1] : normalized;
  const blocks = parse(source);
  const name = clean(String(title || '')).replace(/\s+/g, ' ').trim().slice(0, 240);
  if (format === 'xlsx') return workbook(blocks, source, name);
  if (format !== 'docx' && format !== 'pptx') throw new Error('不支持此导出格式。');
  const heading = blocks[0]?.level === 1 ? plain(blocks.shift().text) : '';
  const label = heading || name;
  if (!blocks.length && !label) throw new Error('没有可导出的正文。');
  return format === 'docx' ? word(blocks, label) : presentation(blocks, label);
}

module.exports = { exportDocument };
