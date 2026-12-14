'use strict';
const { inline, width, xml } = require('./markdown.cjs');
const { archive, relations, office } = require('./package.cjs');
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const bodyWidth = 9186;
const fonts = (latin = 'Calibri') => '<w:rFonts w:ascii="' + latin + '" w:hAnsi="' + latin +
  '" w:eastAsia="Microsoft YaHei" w:cs="Arial"/>';

function style(id, label, size, color, bold, paragraph) {
  const normal = id === 'Normal';
  return '<w:style w:type="paragraph" ' + (normal ? 'w:default="1" ' : '') + 'w:styleId="' + id +
    '"><w:name w:val="' + label + '"/>' + (normal ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>') +
    '<w:qFormat/><w:pPr>' + paragraph + '</w:pPr><w:rPr>' + fonts() + (bold ? '<w:b/>' : '') +
    '<w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size +
    '"/></w:rPr></w:style>';
}
const styles = '<w:styles xmlns:w="' + w + '">' +
  style('Normal','Normal',22,'243754',false,'<w:widowControl/><w:spacing w:after="116" w:line="350" w:lineRule="auto"/>') +
  style('Title','Title',46,'112960',true,'<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="16" w:space="10" ' +
    'w:color="315DE1"/></w:pBdr><w:spacing w:before="40" w:after="336" w:line="290" w:lineRule="auto"/>') +
  [32,27,24,23,22,22].map((size,i) => style('Heading' + (i+1),'heading ' + (i+1),size,
    i === 0 ? '1745B7' : '152E58',true,'<w:keepNext/><w:keepLines/><w:spacing w:before="' +
    (i ? 186 : 264) + '" w:after="112" w:line="300" w:lineRule="auto"/><w:outlineLvl w:val="' + i + '"/>')).join('') +
  '</w:styles>';

function run(text,{bold=false,italic=false,code=false,color='',size=0}={}) {
  return '<w:r><w:rPr>' + (code ? fonts('Consolas') : '') + (bold ? '<w:b/>' : '') + (italic ? '<w:i/>' : '') +
    (color ? '<w:color w:val="' + color + '"/>' : '') + (size ? '<w:sz w:val="' + size + '"/>' : '') +
    (code ? '<w:shd w:val="clear" w:fill="EDF3FC"/>' : '') +
    '</w:rPr><w:t xml:space="preserve">' + xml(text) + '</w:t></w:r>';
}

function paragraph(block, promote) {
  const { kind, text, level, prefix } = block;
  let props = '', before = '';
  if (kind === 'title') props = '<w:pStyle w:val="Title"/>';
  if (kind === 'heading') props = '<w:pStyle w:val="Heading' + Math.max(1,level - promote) + '"/>';
  if (kind === 'quote') props = '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="4068D9"/></w:pBdr>' +
    '<w:shd w:val="clear" w:fill="F1F6FF"/><w:ind w:left="270" w:right="120"/>';
  if (kind === 'code') props = '<w:shd w:val="clear" w:fill="EDF3FC"/><w:spacing w:after="0" w:line="276" ' +
    'w:lineRule="auto"/><w:ind w:left="140" w:right="140"/>';
  if (prefix) {
    props = '<w:spacing w:after="76"/><w:ind w:left="468" w:hanging="380"/>';
    before = run(prefix + '  ',{ color:'2453CE',bold:true });
  }
  const content = kind === 'code' ? run(text,{ code:true,color:'17448B',size:19 }) :
    kind === 'title' ? run(text) : inline(text).map(part => run(part.text,part)).join('');
  return '<w:p><w:pPr>' + props + '</w:pPr>' + before + content + '</w:p>';
}

function table(rows) {
  const n = rows.reduce((m,row) => Math.max(m,row.length),0);
  if (n > 12 || rows.length * n > 12000) throw new Error('表格过大，请拆分表格或导出为 Excel。');
  const weights = Array(n).fill(7);
  rows.forEach(row => row.forEach((s,i) => { weights[i] = Math.max(weights[i],Math.min(30,width(s))); }));
  const total = weights.reduce((a,b) => a+b);
  const minimum = Math.min(960, Math.floor(bodyWidth/n*.77));
  const sizes = weights.map(v => minimum + Math.floor(v/total * (bodyWidth - n*minimum)));
  sizes[n-1] += bodyWidth - sizes.reduce((a,b) => a+b);
  const margins = ['top','left','bottom','right'].map(edge =>
    '<w:' + edge + ' w:w="93" w:type="dxa"/>').join('');
  return '<w:tbl><w:tblPr><w:tblW w:w="' + bodyWidth + '" w:type="dxa"/><w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar>' + margins + '</w:tblCellMar></w:tblPr><w:tblGrid>' +
    sizes.map(v => '<w:gridCol w:w="' + v + '"/>').join('') + '</w:tblGrid>' +
    rows.map((row,i) => {
      const fill = i ? (i % 2 ? 'EDF3FD' : 'F7F9FC') : '2149BD';
      return '<w:tr><w:trPr>' + (i ? '' : '<w:cantSplit/><w:tblHeader/>') + '</w:trPr>' +
        sizes.map((v,j) => '<w:tc><w:tcPr><w:tcW w:w="' + v + '" w:type="dxa"/><w:shd w:val="clear" w:fill="' +
          fill + '"/><w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0" w:line="278" ' +
          'w:lineRule="auto"/></w:pPr>' + run(row[j] ?? '',{ color:i ? '1C3358' : 'FFFFFF',bold:!i,size:n > 6 ? 18 : 20 }) +
          '</w:p></w:tc>').join('') + '</w:tr>';
    }).join('') + '</w:tbl><w:p><w:pPr><w:spacing w:line="80" w:lineRule="exact" w:after="0"/></w:pPr></w:p>';
}

function word(blocks, title) {
  const promote = title && !blocks.some(b => b.level === 1) ? 1 : 0;
  const body = (title ? paragraph({ kind:'title',text:title }) : '') +
    blocks.map(b => b.kind === 'table' ? table(b.rows) : paragraph(b,promote)).join('');
  const section = '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1240" w:right="1360" w:bottom="1280" w:left="1360" w:header="600" w:footer="620" ' +
    'w:gutter="0"/></w:sectPr>';
  const footer = '<w:ftr xmlns:w="' + w + '"><w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="6" ' +
    'w:color="C9D7ED" w:space="6"/></w:pBdr><w:jc w:val="right"/></w:pPr>' +
    '<w:fldSimple w:instr="PAGE">' + run('1',{color:'355896',size:18}) + '</w:fldSimple></w:p></w:ftr>';
  return archive(title,'word/document.xml',{
    'word/document.xml':'wordprocessingml.document.main',
    'word/styles.xml':'wordprocessingml.styles',
    'word/footer1.xml':'wordprocessingml.footer'
  },{
    'word/document.xml':'<w:document xmlns:w="' + w + '" xmlns:r="' + office + '"><w:body>' + body +
      section + '</w:body></w:document>',
    'word/styles.xml':styles,
    'word/footer1.xml':footer,
    'word/_rels/document.xml.rels':relations([['styles','styles.xml'],['footer','footer1.xml']])
  });
}

module.exports = { word };
