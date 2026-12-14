'use strict';
// Run only in the disposable, serial materials worker. The WebAssembly
// filesystem is in memory and the trained data are shipped with the app.
const fs = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');
const SCAN_PAGES = 8;
const FULL_PIXELS = 24000000;
const RENDER_PIXELS = 5000000;
const RENDER_SIDE = 2600;

function asset(name, packageName) {
  const installed = path.join(__dirname,name);
  return fs.existsSync(installed) ? installed : require.resolve(packageName + '/' + name);
}

// Check the raster bounds before passing an image to the native decoder.
// Only regular JPEG, PNG and WebP byte streams are accepted. In particular,
// never give loadImage a path, URL, SVG, or an untrusted encoded string.
function bounds(data) {
  if (data.length < 24) return [];
  if (data.subarray(0,8).toString('hex')==='89504e470d0a1a0a' && data.toString('ascii',12,16)==='IHDR')
    return [data.readUInt32BE(16),data.readUInt32BE(20)];
  if (data.toString('ascii',0,4)==='RIFF' && data.toString('ascii',8,12)==='WEBP') {
    const type = data.toString('ascii',12,16);
    if (type === 'VP8X' && data.length>=30 && !(data[20]&2))
      return [1+data.readUIntLE(24,3),1+data.readUIntLE(27,3)];
    if (type === 'VP8 ' && data.length>=30)
      return [data.readUInt16LE(26)&0x3fff,data.readUInt16LE(28)&0x3fff];
    if (type === 'VP8L' && data.length>=25) {
      const size=data.readUInt32LE(21);
      return [(size&0x3fff)+1,((size>>>14)&0x3fff)+1];
    }
  }
  if (data[0]===255 && data[1]===216) {
    let i=2;
    while (i+9<data.length && data[i]===255) {
      i++;
      while (data[i]===255) i++;
      if (i+8>data.length) return [];
      const marker=data[i++], n=data.readUInt16BE(i);
      if (n<2 || i+n>data.length || marker===218 || marker===217) break;
      if ([192,193,194].includes(marker) && n>=8)
        return [data.readUInt16BE(i+5),data.readUInt16BE(i+3)];
      i+=n;
    }
  }
  return [];
}

function scaleFor(w,h,desired) {
  if (![w,h].every(x=>Number.isFinite(x) && x>0)) return 0;
  return Math.min(desired,RENDER_SIDE/Math.max(w,h),Math.sqrt((RENDER_PIXELS-5000)/(w*h)));
}

async function imagePNG(data, invalid) {
  const [w,h]=bounds(data);
  if (!w || !h || w*h>FULL_PIXELS || Math.max(w,h)>16000)
    invalid('无法进行 OCR。请选择有效的静态图片，最多 2400 万像素，最长边 16000 像素。');
  const {loadImage,createCanvas}=require('@napi-rs/canvas');
  const source=await loadImage(data);
  const scale=scaleFor(source.width,source.height,Math.max(w,h)<1000?2:1);
  if (!scale) invalid('无法解码图片，请尝试常规 PNG 或 JPEG。');
  const canvas=createCanvas(Math.max(1,Math.round(source.width*scale)),Math.max(1,Math.round(source.height*scale)));
  const context=canvas.getContext('2d');
  context.fillStyle='#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(source,0,0,canvas.width,canvas.height);
  return canvas.toBuffer('image/png');
}

async function withRecognizer(fn) {
  const init=require(asset('tesseract-core-simd-lstm.wasm.js','tesseract.js-core'));
  const module=await init({print(){},printErr(){}});
  for (const lang of ['chi_sim','eng']) {
    const file=asset(lang+'.traineddata.gz','@tesseract.js-data/'+lang+'/4.0.0_best_int');
    const bytes=gunzipSync(fs.readFileSync(file),{maxOutputLength:24000000});
    module.FS.writeFile('/'+lang+'.traineddata',bytes);
  }
  const api=new module.TessBaseAPI();
  try {
    if (api.Init(null,'chi_sim+eng',1)!==0) throw new Error('OCR init failed');
    api.SetVariable('tessedit_pageseg_mode','6');
    api.SetVariable('user_defined_dpi','180');
    return await fn(png=>{
      module.FS.writeFile('/input',png);
      try {
        if (api.SetImageFile(1,0)!==0) return '';
        const text=api.GetUTF8Text().trim().replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu,'$1');
        return api.MeanTextConf()>=20 && /[\p{L}\d]/u.test(text) ? text : '';
      } finally {
        api.Clear();
        module.FS.unlink('/input');
      }
    });
  } finally { api.End(); }
}

async function scanImage(bytes,out,invalid) {
  const png=await imagePNG(bytes,invalid);
  const text=await withRecognizer(read=>read(png));
  if (!text) invalid('图片 OCR 未识别出清晰文字。请使用更清晰的正向图片或选择视觉模型。');
  out.add(text);
  out.ocrPages=1;
}

async function scanPDF(document,out,invalid) {
  const {renderPageAsImage}=await import('unpdf');
  const n=Math.min(SCAN_PAGES,document.numPages);
  let recognized=0;
  await withRecognizer(async read=>{
    for (let i=1; i<=n&&!out.truncated; i++) {
      const page=await document.getPage(i);
      try {
        const {width,height}=page.getViewport({scale:1});
        const scale=scaleFor(width,height,2);
        if (!scale || Math.min(width,height)*scale<1) continue;
        const png=await renderPageAsImage(document,i,{
          canvasImport:()=>import('@napi-rs/canvas'),maxCanvasPixels:RENDER_PIXELS,scale
        });
        const text=read(png);
        if (text) { out.section('第 '+i+' 页 · OCR',text);recognized++; }
      } finally {page.cleanup();}
    }
  });
  if (!recognized) invalid('未识别出文字。扫描 PDF 最多对前 8 页进行 OCR，请换用清晰、正向的扫描件。');
  out.ocrPages=recognized;
  out.truncated ||= recognized < document.numPages;
}

module.exports={scanPDF,scanImage,FULL_PIXELS,SCAN_PAGES};
