'use strict';
const { archive, relations, office } = require('./package.cjs');
const p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const ns = 'xmlns:p="' + p + '" xmlns:a="' + a + '" xmlns:r="' + office + '"';
const emu = points => Math.round(points * 12700);
const solid = hex => '<a:solidFill><a:srgbClr val="' + hex + '"/></a:solidFill>';
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/>' +
  '<a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const canvas = (body,bg) => '<p:cSld>' + (bg ? '<p:bg><p:bgPr>' + solid(bg) + '<a:effectLst/></p:bgPr></p:bg>' : '') +
  '<p:spTree>' + group + body + '</p:spTree></p:cSld>';
const override = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const master = '<p:sldMaster ' + ns + '>' + canvas('','FFFFFF') +
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" ' +
  'accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
  '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
  '<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>';
const layout = '<p:sldLayout ' + ns + ' type="blank" preserve="1">' + canvas('') + override + '</p:sldLayout>';

function theme() {
  const colors = {dk1:'112342',lt1:'FFFFFF',dk2:'1D416C',lt2:'E9F0FA',accent1:'2654C8',accent2:'137D82',
    accent3:'ECB345',accent4:'7850BF',accent5:'3392D5',accent6:'CE6372',hlink:'2D59D8',folHlink:'7344A9'};
  const palette = Object.entries(colors).map(([k,v]) => '<a:' + k + '><a:srgbClr val="' + v + '"/></a:' + k + '>').join('');
  const fonts = '<a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/>';
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return '<a:theme xmlns:a="' + a + '" name="Cobalt"><a:themeElements><a:clrScheme name="Cobalt">' +
    palette + '</a:clrScheme><a:fontScheme name="Cobalt"><a:majorFont>' + fonts + '</a:majorFont><a:minorFont>' +
    fonts + '</a:minorFont></a:fontScheme><a:fmtScheme name="Cobalt"><a:fillStyleLst>' + fill.repeat(3) +
    '</a:fillStyleLst><a:lnStyleLst>' + [12700,25400,38100].map(v => '<a:ln w="' + v + '">' + fill +
      '<a:prstDash val="solid"/></a:ln>').join('') + '</a:lnStyleLst><a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) + '</a:effectStyleLst><a:bgFillStyleLst>' +
    fill.repeat(3) + '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
}

function deck(title,pages) {
  const types = {
    'ppt/presentation.xml':'presentationml.presentation.main',
    'ppt/slideMasters/slideMaster1.xml':'presentationml.slideMaster',
    'ppt/slideLayouts/slideLayout1.xml':'presentationml.slideLayout',
    'ppt/theme/theme1.xml':'theme'
  };
  const files = {
    'ppt/slideMasters/slideMaster1.xml':master,
    'ppt/slideLayouts/slideLayout1.xml':layout,
    'ppt/theme/theme1.xml':theme(),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels':relations([['slideLayout','../slideLayouts/slideLayout1.xml'],['theme','../theme/theme1.xml']]),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels':relations([['slideMaster','../slideMasters/slideMaster1.xml']])
  };
  const links = [['slideMaster','slideMasters/slideMaster1.xml']];
  const ids = pages.map(({body,bg},i) => {
    const name = 'slide' + (i+1) + '.xml';
    types['ppt/slides/' + name] = 'presentationml.slide';
    files['ppt/slides/' + name] = '<p:sld ' + ns + '>' + canvas(body,bg) + override + '</p:sld>';
    files['ppt/slides/_rels/' + name + '.rels'] = relations([['slideLayout','../slideLayouts/slideLayout1.xml']]);
    links.push(['slide','slides/' + name]);
    return '<p:sldId id="' + (256+i) + '" r:id="rId' + (2+i) + '"/>';
  }).join('');
  files['ppt/presentation.xml'] = '<p:presentation ' + ns + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" ' +
    'r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' + ids + '</p:sldIdLst>' +
    '<p:sldSz cx="' + emu(960) + '" cy="' + emu(540) + '"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
  files['ppt/_rels/presentation.xml.rels'] = relations(links);
  return archive(title,'ppt/presentation.xml',types,files);
}
module.exports = { deck, emu, solid };
