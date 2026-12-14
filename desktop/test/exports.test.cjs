'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path').posix;
const { unzipSync, strFromU8 } = require('fflate');
const { SaxesParser } = require('saxes');
const { exportDocument } = require('../exports.cjs');
const { extractMaterialBytes } = require('../materials.cjs');

const report = [
  '# 预约记录 & Schedule', '检查预约时段的 **容量**，保留 \x60room_id\x60。',
  '## 一周记录', '- 教师审批', '1. 学生申请', '> 试运行',
  '| 实验室 | 备注 | 人数 |','|---|---|---:|','| 科研中心 | A \\| B | 42 |',
  '## 一周记录', '第二组', '实验室 | 人数','- | -','教学中心 | 35'
].join('\n');

function readPackage(data) {
  assert.ok(Buffer.isBuffer(data));
  const parts = Object.fromEntries(Object.entries(unzipSync(data)).map(([key,v]) => [key,strFromU8(v)]));
  for (const [key, text] of Object.entries(parts)) {
    const reader = new SaxesParser({ xmlns:true });
    reader.on('opentag', tag => {
      if (tag.local !== 'Relationship') return;
      assert.notEqual(tag.attributes.TargetMode?.value, 'External');
      const target = path.join(path.dirname(path.dirname(key)),tag.attributes.Target.value);
      assert.ok(parts[target], 'missing relationship ' + key + ' → ' + target);
    });
    reader.write(text).close();
  }
  assert.ok(parts['[Content_Types].xml']);
  return parts;
}

for (const format of ['docx','pptx','xlsx']) {
  test('Office ' + format + ' uses internal relationships only and can be read back as an attachment', async () => {
    const data = await exportDocument(format, '\x60\x60\x60markdown\n' + report + '\n\x60\x60\x60','工作项目');
    const files = readPackage(data);
    const roundTrip = await extractMaterialBytes('sample.' + format, data);
    assert.match(roundTrip.text,/科研中心/);
    assert.match(roundTrip.text,/教学中心/);
    assert.match(roundTrip.text,/A \| B/);
    assert.doesNotMatch(roundTrip.text,/\*\*/);
    if (format === 'docx') {
      assert.match(files['word/document.xml'], /<w:pStyle w:val="Title"/);
      assert.match(files['word/document.xml'], /<w:pStyle w:val="Heading1"/);
      assert.match(files['word/document.xml'], /<w:tblHeader\/>/);
      assert.match(files['word/footer1.xml'],/PAGE/);
    } else if (format === 'pptx') {
      assert.match(files['ppt/slides/slide1.xml'], /预约记录 &amp; Schedule/);
      assert.match(files['ppt/slides/slide2.xml'], /<a:tbl>/);
      assert.match(files['ppt/slides/slide3.xml'], /<a:tbl>/);
    } else {
      assert.match(files['xl/workbook.xml'], /name="一周记录 2"/);
      assert.match(files['xl/worksheets/sheet1.xml'], /<v>42<\/v>/);
      assert.match(files['xl/worksheets/sheet1.xml'], /state="frozen"/);
    }
  });
}

test('Excel treats formulas as literal inline strings, preserves identifiers and parses multiline quoted CSV', async () => {
  const csv = ['id,item,code,note','001,"A, B",=SUM(A1:A3),"first\nsecond"',
    '002,"x""y",@SUM(1),-5.2','003,+42,-A1,01234567890123456789'].join('\r\n');
  const files = readPackage(await exportDocument('xlsx',csv,'Sales / Q1'));
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.doesNotMatch(sheet,/<f[ >/]/);
  assert.match(sheet,/first\nsecond/);
  assert.match(sheet,/>001<\/t>/);
  assert.match(sheet,/=SUM\(A1:A3\)/);
  assert.match(sheet,/A, B/);
  assert.match(sheet,/>-5.2<\/v>/);
  assert.match(sheet,/>01234567890123456789<\/t>/);
  assert.match(sheet,/x&quot;y/);
  assert.match(files['xl/workbook.xml'],/name="Sales   Q1"/);
});

test('Excel reads a fenced TSV response and addresses columns beyond Z', async () => {
  const row = Array.from({length:28},(_,i) => 'Field' + i).join('\t');
  const files = readPackage(await exportDocument('xlsx','Data\n\x60\x60\x60tsv\n'+row+'\n'+row+'\n\x60\x60\x60'));
  assert.match(files['xl/worksheets/sheet1.xml'],/r="AB2"/);
});

test('Slides split prose and data across pages and repeat the table header', async () => {
  const lines = ['## 进度','分页示例'.repeat(360), '最后一段', '| 名称 | 人数 |', '| --- | --- |'];
  for (let i = 1; i <= 40; i++) lines.push('| 第' + i + '组 | ' + i + ' |');
  const files = readPackage(await exportDocument('pptx',lines.join('\n')));
  const pages = Object.entries(files).filter(([key]) => /^ppt\/slides\/slide\d+\.xml$/.test(key)).map(([,v]) => v);
  assert.ok(pages.length > 5);
  assert.ok(pages.every(p => p.includes('进度')));
  const tables = pages.filter(p => p.includes('<a:tbl>'));
  assert.ok(tables.length > 1);
  assert.ok(tables.every(p => p.includes('人数')));
  assert.match(tables.at(-1),/第40组/);
  assert.match(pages.join(''),/最后一段/);
});

test('File-like input stays literal and invalid or over-limit data fails clearly', async () => {
  const data = await exportDocument('docx','<w:bad/>\x00\n[资料](https://example.test/item)\n\x60\x60\x60js\n2 ** 3\n\x60\x60\x60');
  const body = readPackage(data)['word/document.xml'];
  assert.match(body,/&lt;w:bad\/&gt;/);
  assert.match(body,/2 \*\* 3/);
  assert.doesNotMatch(body,/\x00/);
  await assert.rejects(exportDocument('pptx',' '),/正文/);
  await assert.rejects(exportDocument('xlsx','这是一段文字'),/表格/);
  await assert.rejects(exportDocument('xlsx','ID,备注\n12,"未结束'),/引号/);
  await assert.rejects(exportDocument('xlsx','ID,备注\n12,' + 'x'.repeat(32768)),/单元格/);
  await assert.rejects(exportDocument('docx','a'.repeat(240001)),/过长/);
  await assert.rejects(exportDocument('pptx','# ' + '字'.repeat(4000)),/标题/);
  await assert.rejects(exportDocument('exe','text'),/不支持/);
});
