'use strict';
const { plain, width, xml } = require('./markdown.cjs');
const { archive, relations, office } = require('./package.cjs');
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function csv(source) {
  const enclosure = source.match(/(?:^|\n)\x60{3}(?:csv|tsv)[ \t]*\n([\s\S]*?)\n\x60{3}/i);
  const data = (enclosure?.[1] || source).trim();
  const first = data.split('\n', 1)[0];
  const delim = first.includes('\t') ? '\t' : first.includes(',') ? ',' : ';';
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i <= data.length; i++) {
    const c = data[i] ?? '\n';
    if (quoted) {
      if (c === '"' && data[i+1] === '"') { value += '"'; i++; }
      else if (c === '"') quoted = false;
      else value += c;
    } else if (c === '"' && !value) quoted = true;
    else if (c === delim || c === '\n') {
      row.push(value);
      value = '';
      if (c === '\n') {
        if (row.length > 1 || row[0].trim()) rows.push(row);
        row = [];
      }
    } else value += c;
  }
  if (quoted) throw new Error('CSV 中的引号未闭合，请检查数据。');
  if (rows.length < 2 || rows[0].length < 2 || rows.some(row => row.length !== rows[0].length)) {
    throw new Error('请提供含表头的 Markdown 表格，或各行列数一致的 CSV / TSV 数据。');
  }
  return rows;
}

function column(n) {
  let s = '';
  for (; n; n = Math.floor((n - 1)/26)) s = String.fromCharCode(65 + (n - 1)%26) + s;
  return s;
}

const font = (color, bold) => '<font>' + (bold ? '<b/>' : '') + '<sz val="11"/><color rgb="FF' +
  color + '"/><name val="Microsoft YaHei"/></font>';
const fill = color => '<fill><patternFill patternType="solid"><fgColor rgb="FF' + color +
  '"/><bgColor indexed="64"/></patternFill></fill>';
const style = (fontId, fillId) => '<xf numFmtId="0" fontId="' + fontId + '" fillId="' + fillId +
  '" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>';
const styles = '<styleSheet xmlns="' + ns + '"><fonts count="2">' + font('172B4D') + font('FFFFFF', true) +
  '</fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  fill('2149BD') + fill('EDF4FF') + '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  style(1,2) + style(0,0) + style(0,3) + '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function cell(value, row, col) {
  if (value.length > 32767) throw new Error('Excel 单元格超过 32,767 个字符，请拆分内容。');
  const ref = '<c r="' + column(col + 1) + (row + 1) + '" s="' + (row ? 3 - row % 2 : 1) + '"';
  // Numeric literals only, with at most 15 significant digits. Preserve
  // identifier-like leading zeroes, long IDs and all formulas as plain text.
  if (row && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) && value.replace(/\D/g,'').length <= 15) {
    return ref + ' t="n"><v>' + value + '</v></c>';
  }
  return ref + ' t="inlineStr"><is><t xml:space="preserve">' +
    xml(value.replace(/_x([a-fA-F\d]{4})_/g, '_x005F_x$1_')) + '</t></is></c>';
}

function sheet(rows) {
  const cols = rows.reduce((m,row) => Math.max(m,row.length), 0);
  if (cols > 256) throw new Error('每张工作表最多导出 256 列。');
  const range = 'A1:' + column(cols) + rows.length;
  const widths = Array(cols).fill(13);
  rows.forEach((row,i) => row.forEach((s,j) => {
    widths[j] = Math.min(65,Math.max(widths[j],Math.ceil(width(s)) + (i ? 3 : 6)));
  }));
  const header = widths.map((w,i) =>
    '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + w + '" customWidth="1"/>').join('');
  const data = rows.map((row,i) => {
    const lines = row.reduce((n,s,j) => Math.max(n, s.split('\n').reduce((sum,l) =>
      sum + Math.max(1,Math.ceil(width(l)/(widths[j] - 3))), 0)),1);
    return '<row r="' + (i + 1) + '" ht="' + Math.min(409,lines * 17 + (i ? 7 : 13)) +
      '" customHeight="1">' + row.map((s,j) => cell(s,i,j)).join('') + '</row>';
  }).join('');
  return '<worksheet xmlns="' + ns + '"><sheetPr><tabColor rgb="FF315DE1"/></sheetPr><dimension ref="' +
    range + '"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" ' +
    'activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + header + '</cols><sheetData>' +
    data + '</sheetData><autoFilter ref="' + range + '"/></worksheet>';
}

function workbook(blocks, source, title) {
  const tables = [];
  let heading = title;
  for (const b of blocks) {
    if (b.kind === 'heading') heading = plain(b.text);
    if (b.kind === 'table') tables.push({ heading, rows:b.rows });
  }
  if (!tables.length) tables.push({ heading:title, rows:csv(source) });
  const count = tables.reduce((n,t) => t.rows.reduce((m,row) => m + row.length,n),0);
  if (tables.length > 40 || count > 50000) throw new Error('每次最多导出 40 张表和 50,000 个单元格。');
  const files = { 'xl/styles.xml':styles };
  const types = { 'xl/workbook.xml':'spreadsheetml.sheet.main', 'xl/styles.xml':'spreadsheetml.styles' };
  const links = [];
  const names = new Set(['history']);
  const sheets = tables.map(({heading,rows},i) => {
    let base = heading.replace(/[\\/:*?\[\]\t\r\n]/g, ' ').replaceAll("'",'’').trim().slice(0,31).toWellFormed() || 'Sheet';
    let name = base;
    for (let k = 2; names.has(name.toLowerCase()); k++) {
      const suffix = ' ' + k;
      name = base.slice(0,31 - suffix.length).toWellFormed() + suffix;
    }
    names.add(name.toLowerCase());
    const part = 'worksheets/sheet' + (i+1) + '.xml';
    links.push(['worksheet',part]);
    types['xl/' + part] = 'spreadsheetml.worksheet';
    files['xl/' + part] = sheet(rows);
    return '<sheet name="' + xml(name) + '" sheetId="' + (i+1) + '" r:id="rId' + (i+1) + '"/>';
  }).join('');
  links.push(['styles','styles.xml']);
  files['xl/_rels/workbook.xml.rels'] = relations(links);
  files['xl/workbook.xml'] = '<workbook xmlns="' + ns + '" xmlns:r="' + office + '"><sheets>' +
    sheets + '</sheets></workbook>';
  return archive(title,'xl/workbook.xml',types,files);
}

module.exports = { workbook };
