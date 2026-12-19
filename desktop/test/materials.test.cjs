'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { deflateRawSync, crc32 } = require('node:zlib');
const { extractMaterial, extractMaterialBytes, EXTENSIONS, MAX_BYTES } = require('../materials.cjs');

async function fixture(t) {
  // The Windows runner can expose TEMP through an 8.3 alias.
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'foreshadow-mat-')));
  t.after(async () => {
    for (const name of await fs.readdir(dir)) await fs.unlink(path.join(dir,name));
    await fs.rmdir(dir);
  });
  return async (name,content,options) => {
    const file = path.join(dir,name);
    await fs.writeFile(file,content);
    return extractMaterial(file,options);
  };
}

// Make minimal compressed Open XML packages in memory. The parser only
// needs selected parts, and the tests need no Office, Python or local files.
function office(parts) {
  const entries = [], directory = [];
  let offset = 0;
  for (const [name,xml] of Object.entries(parts)) {
    const key = Buffer.from(name);
    const bytes = Buffer.from(xml);
    const compressed = deflateRawSync(bytes);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20,4);
    head.writeUInt16LE(8,8);
    head.writeUInt32LE(crc32(bytes),14);
    head.writeUInt32LE(compressed.length,18);
    head.writeUInt32LE(bytes.length,22);
    head.writeUInt16LE(key.length,26);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50);
    head.copy(row,6,4);
    row.writeUInt32LE(offset,42);
    offset += head.length + key.length + compressed.length;
    entries.push(head,key,compressed);
    directory.push(row,key);
  }
  const table = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length / 3,8);
  end.writeUInt16LE(entries.length / 3,10);
  end.writeUInt32LE(table.length,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...entries,table,end]);
}

function pdf(text, cid=false) {
  let source = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f '];
  const show = cid ? '<'+Buffer.from(text,'utf16le').swap16().toString('hex')+'>' : '('+text+')';
  const stream = text ? 'BT /F1 15 Tf 20 110 Td ' + show + ' Tj ET\n' : '';
  const objects = [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Kids [3 0 R] /Count 1',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 220 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R',
    cid ? '/Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H ' +
      '/DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light ' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 0 >> ' +
      '/FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] ' +
      '/Ascent 752 /Descent -271 /CapHeight 737 /ItalicAngle 0 /StemV 58 >> >>]' :
      '/Type /Font /Subtype /Type1 /BaseFont /Helvetica',
    '/Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream'
  ];
  for (const [index,content] of objects.entries()) {
    offsets.push(String(source.length).padStart(10,'0') + ' 00000 n ');
    source += (index+1) + ' 0 obj\n<< ' + content + (index === 4 ? '' : ' >>') + '\nendobj\n';
  }
  return Buffer.from(source + 'xref\n0 6\n' + offsets.join('\n') +
    '\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + source.length + '\n%%EOF\n');
}

test('in-memory attachments are isolated from the rest of the backing buffer',async () => {
  const source = Buffer.from('skipTHISskip');
  const pending = extractMaterialBytes('notes.txt',source.subarray(4,8));
  source.fill(65);
  const result = await pending;
  assert.equal(result.text,'THIS');
  assert.equal(result.size,4);
  assert.equal(source.length,12);
  await assert.rejects(extractMaterialBytes('../notes.txt',source),/名称/);
  await assert.rejects(extractMaterialBytes('.env.notes.txt',source),/本地附件/);
  assert.equal((await extractMaterialBytes('report.pdf',pdf('Direct input'))).text,'[第 1 页]\nDirect input');
});

test('plain text, CSV and Markdown preserve the source and report safe truncation',async t => {
  const parse = await fixture(t);
  assert.ok(EXTENSIONS.includes('json'));
  const result = await parse('资料.CSV','\uFEFF名称,数量\r\n苹果,12');
  assert.deepEqual(result,{
    format:'csv', name:'资料.CSV', size:Buffer.byteLength('\uFEFF名称,数量\r\n苹果,12'),
    text:'名称,数量\n苹果,12',truncated:false
  });
  const clipped = await parse('段落.md','中文😀报告',{maxChars:3});
  assert.equal(clipped.text,'中文');
  assert.equal(clipped.truncated,true);
  assert.equal((await parse('原文.txt','你好',{maxChars:2})).truncated,false);
});

test('Word paragraphs, tables and entities, skipping deleted text and embedded data',async t => {
  const parse = await fixture(t);
  const result = await parse('报告.docx',office({
    'word/document.xml':'<w:document><w:body><w:p><w:r><w:t>项目</w:t><w:t>A &amp; B</w:t></w:r>' +
      '<w:del><w:r><w:t>旧内容</w:t></w:r></w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>不可见</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:t>成本</w:t></w:p></w:tc><w:tc><w:p><w:t>八百元</w:t></w:p></w:tc>' +
      '</w:tr></w:tbl></w:body></w:document>',
    'word/embeddings/embedded.xml':'<t>ignore this</t>'
  }));
  assert.equal(result.text,'项目A & B\n成本\t八百元');
});

test('XLSX cells keep sparse coordinates, shared strings, formula caches and visible rows',async t => {
  const parse = await fixture(t);
  const result = await parse('账目.xlsx',office({
    'xl/workbook.xml':'<workbook><sheets><sheet name="试算" r:id="id3"/>' +
      '<sheet name="隐藏" r:id="id4" state="hidden"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="id3" Target="/xl/worksheets/sheet2.xml"/>' +
      '<Relationship Id="id4" Target="worksheets/sheet3.xml"/></Relationships>',
    'xl/sharedStrings.xml':'<sst><si><r><t>总</t></r><r><t>量</t></r></si></sst>',
    'xl/worksheets/sheet2.xml':'<worksheet><cols><col min="3" max="3" hidden="1"/></cols>' +
      '<sheetData><row><c r="B1" t="s"><v>0</v></c><c r="C1"><v>33</v></c>' +
      '<c r="D1" t="inlineStr"><is><t>结果</t></is></c></row><row hidden="1"><c r="B2"><v>77</v></c></row>' +
      '<row><c r="B3"><f>1+2</f><v>3</v></c><c r="D3"><f>B3*2</f></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet3.xml':'<sheetData><row><c><v>99</v></c></row></sheetData>'
  }));
  assert.equal(result.text,'[工作表 试算]\nB1=总量\tD1=结果\nB3=3\tD3=[未计算公式] =B3*2');
});

test('PPTX follows slide order and leaves external targets unvisited',async t => {
  const parse = await fixture(t);
  const result = await parse('汇报.pptx',office({
    'ppt/presentation.xml':'<p:presentation><p:sldId r:id="a"/><p:sldId r:id="b"/><p:sldId r:id="c"/><p:sldId r:id="d"/></p:presentation>',
    'ppt/_rels/presentation.xml.rels':'<Relationships><Relationship Id="a" Target="slides/slide2.xml"/>' +
      '<Relationship Id="b" Target="slides/slide1.xml"/>' +
      '<Relationship Id="c" Target="slides/slide3.xml" TargetMode="External"/>' +
      '<Relationship Id="d" Target="slides/slide4.xml"/></Relationships>',
    'ppt/slides/slide4.xml':'<p:sld show="0"><a:r><a:t>隐藏</a:t></a:r><a:r><a:t>不显示</a:t></a:r></p:sld>',
    'ppt/slides/slide1.xml':'<a:p><a:r><a:t>结论</a:t></a:r></a:p>',
    'ppt/slides/slide2.xml':'<a:p><a:r><a:t>项目介绍</a:t></a:r></a:p>'
  }));
  assert.equal(result.text,'[幻灯片 1]\n项目介绍\n\n[幻灯片 2]\n结论');
});

test('PDF returns text with page markers, clips early and reports image-only documents',async t => {
  const parse = await fixture(t);
  assert.equal((await parse('a.pdf',pdf('Report 2026'))).text,'[第 1 页]\nReport 2026');
  const clipped = await parse('b.pdf',pdf('Report with more text'),{maxChars:12});
  assert.equal(clipped.truncated,true);
  assert.equal(clipped.text,'[第 1 页]\nRepo');
  await assert.rejects(parse('blank.pdf',pdf('')),/OCR/);
});

test('Chinese PDF with a predefined GB1 CID font uses bundled CMaps without embedded ToUnicode',async () => {
  const report = await extractMaterialBytes('报告.pdf',pdf('文档读取验证',true));
  assert.equal(report.text,'[第 1 页]\n文档读取验证');
  assert.equal(report.truncated,false);
});

test('rejects missing, empty, unsupported, non-UTF8, malformed and oversized materials',async t => {
  const parse = await fixture(t);
  await assert.rejects(extractMaterial('relative.txt'),/本地附件/);
  await assert.rejects(parse('.env.local.json','{}'),/本地附件/);
  await assert.rejects(parse('app.exe','abc'),/不支持/);
  await assert.rejects(parse('empty.txt',''),/为空/);
  await assert.rejects(parse('spaces.txt',' \n '),/未提取/);
  await assert.rejects(parse('invalid.txt',Buffer.from([0xFF,0xFF])),/UTF-8/);
  await assert.rejects(parse('bad.xlsx','not an xlsx'),/损坏/);
  await assert.rejects(parse('unsupported.docx',office({'word/document.xml':'<!DOCTYPE a><a/>'})),/XML/);
  await assert.rejects(parse('too-big.md',Buffer.alloc(MAX_BYTES+1)),/16 MiB/);
  const expanded = office({'word/document.xml':'x'.repeat(12*1024*1024+1)});
  await assert.rejects(parse('expanded.docx',expanded),/解压/);
  assert.equal((await parse('next.md','next')).text,'next');
});

test('Excel numeric formats retain stored values and distinguish dates, times, durations, text and percentages',async t=>{
  const parse=await fixture(t);
  const workbook=mac=>office({
    'xl/workbook.xml':'<workbook><workbookPr date1904="'+Number(mac)+'"/><sheets><sheet name="Date" r:id="s"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="s" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml':'<styleSheet><numFmts><numFmt numFmtId="172" formatCode="yyyy年m月d日"/></numFmts>'+
      '<cellStyleXfs><xf numFmtId="22"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="20"/>'+
      '<xf numFmtId="46"/><xf numFmtId="10"/><xf numFmtId="172"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c r="A1" s="1"><v>1</v></c><c r="B1" s="1"><v>60</v></c>'+
      '<c r="C1" s="5"><v>61</v></c><c r="D1" s="2"><v>0.25</v></c><c r="E1" s="3"><v>1.5</v></c></row>'+
      '<row><c r="A2" s="4"><f>29/100</f><v>0.29</v></c><c r="B2" s="4"><v>1.25E-03</v></c>'+
      '<c r="C2" s="4" t="inlineStr"><is><t>0.25</t></is></c><c r="D2"><v>20</v></c></row></sheetData></worksheet>'
  });
  const old=await parse('dates.xlsx',workbook(false));
  assert.equal(old.text,'[工作表 Date]\nA1=1 [1900-01-01]\tB1=60\tC1=61 [1900-03-01]\tD1=0.25 [06:00:00]\tE1=1.5 [36:00:00]\n'+
    'A2=0.29 [29%]\tB2=1.25E-03 [0.125%]\tC2=0.25\tD2=20');
  const raw=old.text.replace(/ \[(?:[\d%:.\-]+)\]/g,'');
  const tight=await parse('compact.xlsx',workbook(false),{maxChars:raw.length});
  assert.equal(tight.text,raw);
  assert(!tight.truncated);
  const mac=await parse('mac.xlsx',workbook(true));
  assert(mac.text.includes('A1=1 [1904-01-02]\tB1=60 [1904-03-01]\tC1=61 [1904-03-02]'));
});

test('ignore ambiguous conditional styles and quoted or escaped literals',()=>{
  const {annotate,customKind}=require('../workbook-values.cjs');
  assert.equal(customKind('0 "days"'),undefined);
  assert.equal(customKind('0\\%'),undefined);
  assert.equal(customKind('[>=2]0;mm-dd-yy'),undefined);
  assert.equal(customKind('[h]:mm;@'),'duration');
  assert.equal(customKind('[$-409]dd\\-mmm\\-yy;@'),'date');
  assert.equal(customKind('yyyy年m月d日 h:mm AM/PM'),'datetime');
  assert.equal(annotate('45292.5','datetime'),'45292.5 [2024-01-01 12:00:00]');
  assert.equal(annotate('-.29','percent'),'-.29 [-29%]');
  assert.equal(annotate('60','date'),'60');
  assert.equal(annotate('0','date',true),'0 [1904-01-01]');
  assert.equal(annotate('5000000','date'),'5000000');
});

test('read BOM-marked Windows exports and flag uncertain Chinese text, never guess source file encodings',async()=>{
  const body='标题\t日期\r\n春天 🌵\t一月';
  for(const little of [true,false]){
    const bytes=Buffer.from('\ufeff'+body,'utf16le');
    const file=await extractMaterialBytes('data.tsv',little?bytes:bytes.swap16());
    assert.equal(file.encoding,little?'UTF-16LE':'UTF-16BE');
    assert.equal(file.text,body.replace('\r\n','\n'));
    assert(!file.estimatedEncoding);
  }
  const gb=Buffer.from('d6d0cec42c31320d0a','hex');
  const file=await extractMaterialBytes('data.csv',gb);
  assert.equal(file.text,'中文,12\n');
  assert.equal(file.encoding,'GB18030');
  assert.equal(file.estimatedEncoding,true);
  await assert.rejects(extractMaterialBytes('data.js',gb),/UTF-8/);
  await assert.rejects(extractMaterialBytes('bytes.tsv',Buffer.from([0xff,0xfe,0x10])),/UTF-8/);
  await assert.rejects(extractMaterialBytes('data.csv',Buffer.concat([gb,Buffer.from([0,2])])),/UTF-8/);
});
