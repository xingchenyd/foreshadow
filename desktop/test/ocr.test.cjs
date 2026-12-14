'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createCanvas} = require('@napi-rs/canvas');
const {extractMaterialBytes} = require('../materials.cjs');
const {parseFile,prepareTurn} = require('../deliverables.cjs');

function fixture() {
  const canvas=createCanvas(1280,284);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';
  ctx.font='bold 62px Arial, "DejaVu Sans", sans-serif';
  ctx.fillText('LAB REPORT 2026',80,105);
  ctx.font='54px Arial, "DejaVu Sans", sans-serif';
  ctx.fillText('TOTAL 120',80,215);
  return canvas;
}

// One raster-only PDF. It contains no searchable text, shares a single
// JPEG between pages, and never needs a generator or PDF on the host.
function scannedPDF(canvas,count=1) {
  const jpeg=canvas.toBuffer('image/jpeg');
  const parts=['%PDF-1.4\n'];
  const offsets=['0000000000 65535 f '];
  const offset=()=>parts.reduce((sum,s)=>sum+s.length,0);
  function add(...body){
    const id=offsets.length;
    offsets.push(String(offset()).padStart(10,'0')+' 00000 n ');
    parts.push(id+' 0 obj\n',...body,'\nendobj\n');
  }
  add('<< /Type /Catalog /Pages 2 0 R >>');
  const kids=Array.from({length:count},(_,i)=>String(i+5)+' 0 R').join(' ');
  add('<< /Type /Pages /Count '+count+' /Kids ['+kids+'] >>');
  add('<< /Type /XObject /Subtype /Image /Width 1280 /Height 284 /ColorSpace /DeviceRGB /BitsPerComponent 8 '+
    '/Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n',jpeg,'\nendstream');
  const paint='q 640 0 0 142 0 0 cm /Scan Do Q';
  add('<< /Length '+paint.length+' >>\nstream\n'+paint+'\nendstream');
  for (let i=0;i<count;i++)add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 142] /Contents 4 0 R '+
    '/Resources << /XObject << /Scan 3 0 R >> >> >>');
  const xref=offset();
  parts.push('xref\n0 '+offsets.length+'\n'+offsets.join('\n')+'\ntrailer\n<< /Size '+offsets.length+
    ' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
  return Buffer.concat(parts.map(p=>typeof p==='string'?Buffer.from(p,'ascii'):p));
}

test('image OCR opt-in retains visual mode and sends extracted text alone to a text API',async()=>{
  const canvas=fixture();
  for(const ext of ['png','jpeg','webp']) {
    const bytes=canvas.toBuffer('image/'+ext);
    const name='report.'+ext;
    const vision=await parseFile({name,bytes});
    assert.match(vision.image,/^data:image\//);
    assert.equal(vision.text,undefined);
    const local=await parseFile({name,bytes,ocr:true});
    assert.equal(local.ocr,true);
    assert.equal(local.ocrPages,1);
    assert.equal(local.image,undefined);
    assert.match(local.text,/2026/);
    assert.match(local.text,/120/);
    const turn=prepareTurn([local],'','api');
    assert.deepEqual(turn.pictures,[]);
    assert.equal(turn.attachments[0].ocr,true);
    assert.match(turn.instructions,/2026/);
    assert.doesNotMatch(turn.instructions,/data:image/);
  }
});

test('image-only PDF uses the local OCR worker with page markers and a bounded excerpt',async()=>{
  const bytes=scannedPDF(fixture(),2);
  const result=await parseFile({name:'scanned.pdf',bytes});
  assert.equal(result.ocrPages,2);
  assert.equal(result.truncated,false);
  assert.match(result.text,/第 1 页 · OCR[\s\S]*2026[\s\S]*第 2 页 · OCR[\s\S]*120/);
  const clipped=await extractMaterialBytes('scan.pdf',bytes,{maxChars:20});
  assert.equal(clipped.ocrPages,1);
  assert.equal(clipped.text.length,20);
  assert.equal(clipped.truncated,true);
});

test('unexpected input and overlarge raster dimensions fail before native decoding',async()=>{
  const png=fixture().toBuffer('image/png');
  png.writeUInt32BE(16001,16);
  await assert.rejects(parseFile({name:'oversized.png',bytes:png,ocr:true}),/OCR/);
  await assert.rejects(parseFile({name:'url.png',bytes:Buffer.from('https://example.invalid/'),ocr:true}),/图片/);
  await assert.rejects(parseFile({name:'file.webp',bytes:Buffer.alloc(6*1024*1024),ocr:true}),/图片/);
});
