'use strict';

// Only the selected file is read. Office relationships are looked up in the
// same ZIP by name, never resolved as URLs or paths on the local machine.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Worker, parentPort, workerData } = require('node:worker_threads');
const { isUtf8 } = require('node:buffer');
const { crc32 } = require('node:zlib');
const {scanPDF,scanImage,FULL_PIXELS}=require('./ocr/recognize.cjs');

const OFFICE = ['docx','xlsx','pptx'];
const EXTENSIONS = Object.freeze([
  'txt','md','csv','tsv','json','jsonl','yaml','yml','xml','log','tex','rst','html','css',
  'js','ts','jsx','tsx','py','java','c','cpp','h','go','rs','sql','pdf', ...OFFICE
]);
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_CHARS = 400000;
const DEFAULT_CHARS = 24000;

class MaterialError extends Error {}
const invalid = message => { throw new MaterialError(message); };

// Limit both the bytes read and the shape of the opened file. Never resolve a
// link supplied in place of a selected attachment or read from a device.
async function readSelected(file) {
  const initial = await fsp.lstat(file, {bigint:true});
  if (!initial.isFile() || initial.nlink !== 1n || path.relative(file, await fsp.realpath(file)))
    invalid('只支持本地普通文件，请不要选择链接。');
  const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) |
    (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = await handle.stat({bigint:true});
    if (!stat.isFile() || stat.ino !== initial.ino || stat.dev !== initial.dev || stat.nlink !== 1n)
      invalid('附件已变更，请重新选择。');
    if (!stat.size) invalid('附件为空。');
    if (stat.size > BigInt(MAX_BYTES)) invalid('单个附件不能超过 16 MiB。');
    const data = Buffer.alloc(Number(stat.size));
    for (let offset = 0; offset < data.length;) {
      const {bytesRead} = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) invalid('附件已变更，请重新选择。');
      offset += bytesRead;
    }
    const after = await handle.stat({bigint:true});
    if (after.mtimeNs !== stat.mtimeNs || after.size !== stat.size)
      invalid('附件已变更，请重新选择。');
    return data;
  } finally { await handle.close(); }
}

function utf8(bytes) {
  if (bytes.includes(0) || !isUtf8(bytes)) invalid('请提供 UTF-8 文本，或选择支持的文档格式。');
  return bytes.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
}

// Windows spreadsheet exports may include a UTF-16 BOM. Do not infer
// endianness or apply a legacy decoder to source code or Office XML.
function plain(data,format,out){
  const bom=data.length>=2?data.readUInt16BE(0):0;
  const utf16=bom===0xfffe?'utf-16le':bom===0xfeff?'utf-16be':null;
  const legacy=!utf16&&['csv','tsv','txt'].includes(format)&&!data.includes(0)&&!isUtf8(data);
  if(!utf16&&!legacy){out.add(utf8(data));return;}
  const encoding=utf16||'gb18030';
  let text;
  try{text=new TextDecoder(encoding,{fatal:true}).decode(data);}catch{}
  if(!text||/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(text)||
     legacy&&!/\p{Script=Han}[\s\S]{0,256}\p{Script=Han}/u.test(text)){
    invalid('请提供 UTF-8 文本，或选择支持的文档格式。');
  }
  out.add(text.replace(/\r\n?/g,'\n'));
  return {encoding:encoding.toUpperCase(),...(legacy?{estimatedEncoding:true}:{})};
}

class Output {
  constructor(limit) {
    this.limit = limit;
    this.text = '';
    this.truncated = false;
  }
  add(value) {
    const space = this.limit - this.text.length;
    if (value.length > space) {
      this.truncated = true;
      this.text += value.slice(0,space).replace(/[\uD800-\uDBFF]$/,'');
    } else this.text += value;
  }
  section(title, content) {
    if (content.trim()) this.add((this.text ? '\n\n' : '') + '[' + title + ']\n' + content.trim());
  }
}

// CID fonts such as STSong-Light often omit the embedded Unicode map. Keep
// mapping local and allow only packed maps from the bundled PDF.js data set.
class LocalCMaps {
  constructor() {
    const bundled = path.join(__dirname,'cmaps');
    this.dir = fs.existsSync(bundled) ? bundled : path.join(__dirname,'node_modules','pdfjs-dist','cmaps');
  }
  async fetch({kind,filename}) {
    if (kind !== 'cMapUrl' || typeof filename !== 'string' || !/^[A-Za-z0-9_-]+\.bcmap$/.test(filename))
      throw new Error('Unsupported PDF resource');
    return new Uint8Array(await fsp.readFile(path.join(this.dir,filename)));
  }
}

async function pdf(bytes, out) {
  // Input is always binary data. Render a bounded snapshot for OCR only when
  // the text pass yielded nothing. Scripts and external assets stay disabled.
  const { getDocumentProxy } = await import('unpdf');
  const document = await getDocumentProxy(bytes, {
    isEvalSupported:false, useWasm:false, disableFontFace:true, useWorkerFetch:false,
    cMapPacked:true, BinaryDataFactory:LocalCMaps, useSystemFonts:true,
    maxImageSize:FULL_PIXELS,enableXfa:false, disableRange:true, disableStream:true, disableAutoFetch:true, verbosity:0
  });
  try {
    const pages = Math.min(200, document.numPages);
    for (let i = 1; i <= pages && !out.truncated; i++) {
      const page = await document.getPage(i);
      const part = new Output(out.limit);
      try {
        const reader = page.streamTextContent().getReader();
        while (true) {
          const {value,done} = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (typeof item.str === 'string') part.add(item.str + (item.hasEOL ? '\n' : ''));
            if (part.truncated) break;
          }
          if (part.truncated) { await reader.cancel(new Error('Character limit reached')); break; }
        }
      } finally { page.cleanup(); }
      out.section('第 ' + i + ' 页',part.text);
      out.truncated ||= part.truncated;
    }
    if (!out.text) {
      if (document.numPages>pages) invalid('PDF 前 200 页没有文字。请拆分 PDF 再进行 OCR。');
      await scanPDF(document,out,invalid);
    }
    out.truncated ||= pages < document.numPages;
  } finally { await document.loadingTask.destroy(); }
}

// Bound expansion before opening a stream and while inflating. Ignore all
// unrelated parts, including VBA, embedded files, thumbnails and linked data.
async function office(bytes, format, out) {
  const {fromBufferPromise} = require('yauzl');
  const zip = await fromBufferPromise(bytes, {autoClose:false,strictFileNames:true});
  try {
    if (zip.entryCount > 4096) invalid('文档内文件过多，请拆分后重试。');
    const entries = new Map();
    for await (const item of zip.eachEntry()) {
      if (entries.has(item.fileName) || item.isEncrypted()) invalid('文档含重复或加密内容。');
      entries.set(item.fileName,item);
    }
    let left = 32 * 1024 * 1024;
    async function get(name) {
      const item = entries.get(name);
      if (!item) invalid('文档结构不完整，请重新导出该文件。');
      const size = item.uncompressedSize;
      if (!Number.isSafeInteger(size) || size < 0 || size > 12*1024*1024 || size > left)
        invalid('文档解压后内容过大，请拆分为较小的文件。');
      left -= size;
      const stream = await zip.openReadStreamPromise(item);
      const data = Buffer.alloc(size);
      let offset = 0;
      for await (const chunk of stream) {
        if (chunk.length > size-offset) invalid('文档内容长度异常。');
        offset += chunk.copy(data,offset);
      }
      if (offset !== size || crc32(data) !== item.crc32) invalid('文档内容校验失败。');
      return utf8(data);
    }
    if (format === 'docx') {
      return paragraphs(await get('word/document.xml'),out);
    }
    const excel = format === 'xlsx';
    const root = excel ? 'xl' : 'ppt';
    const base = excel ? 'workbook.xml' : 'presentation.xml';
    const allowed = excel ? /^xl\/worksheets\/sheet\d+\.xml$/ : /^ppt\/slides\/slide\d+\.xml$/;
    const links = new Map();
    parse(await get(root+'/_rels/'+base+'.rels'), { open(tag,a) {
      if (tag !== 'Relationship' || a.TargetMode === 'External' || !a.Target) return;
      const target = a.Target.startsWith('/') ? a.Target.slice(1) : root+'/'+a.Target;
      if (allowed.test(target)) links.set(a.Id, target);
    }});
    const order = [];
    let mac=false;
    parse(await get(root+'/'+base), { open(tag,a) {
      if(excel&&tag==='workbookPr')mac=a.date1904==='1'||a.date1904==='true';
      if (tag !== (excel ? 'sheet':'sldId')) return;
      if (excel && a.state && a.state !== 'visible') return;
      const target = links.get(a['r:id']);
      if (target) order.push({target,title:a.name});
    }});
    const styles=excel&&entries.has('xl/styles.xml')?
      require('./workbook-values.cjs').styles(await get('xl/styles.xml'),parse):[];
    // Decorations are optional. If including them would drop a cell, use
    // the unabridged raw representation under the same extraction cap.
    const annotated=styles.some(Boolean)?new Output(out.limit):null;
    const shared = [];
    if (excel && entries.has('xl/sharedStrings.xml')) {
      let cell = '', inText = false, phonetic = false;
      parse(await get('xl/sharedStrings.xml'), {
        open(tag) {
          if (tag === 'si') cell = '';
          if (tag === 'rPh') phonetic = true;
          if (tag === 't') inText = true;
        },
        text(value) { if (inText && !phonetic) cell += value; },
        close(tag) {
          if (tag === 'rPh') phonetic = false;
          if (tag === 't') inText = false;
          if (tag === 'si') shared.push(cell);
        }
      });
    }
    for (const [i,item] of order.entries()) {
      if (out.truncated) break;
      const part = new Output(out.limit);
      const xml = await get(item.target);
      const shown=annotated&&!annotated.truncated?new Output(out.limit):null;
      if (excel) worksheet(xml,part,shared,styles,mac,shown);
      else paragraphs(xml,part);
      out.section(excel ? '工作表 '+(item.title || i+1) : '幻灯片 '+(i+1),part.text);
      out.truncated ||= part.truncated;
      if(shown){
        annotated.section('工作表 '+(item.title || i+1),shown.text);
        annotated.truncated ||= shown.truncated;
      }
    }
    if(annotated&&!annotated.truncated&&!out.truncated)out.text=annotated.text;
  } finally { zip.close(); }
}

function parse(xml, handlers) {
  const { SaxesParser } = require('saxes');
  const parser = new SaxesParser();
  let depth = 0;
  const local = name => name.slice(name.indexOf(':') + 1);
  parser.on('doctype',() => invalid('文档含不支持的 XML 文档类型声明。'));
  parser.on('opentag',tag => {
    if (++depth > 192) invalid('文档嵌套层级过深。');
    handlers.open(local(tag.name),tag.attributes);
  });
  parser.on('closetag',tag => { depth--; handlers.close?.(local(tag.name)); });
  if (handlers.text) {
    parser.on('text',handlers.text);
    parser.on('cdata',handlers.text);
  }
  parser.write(xml).close();
}

function paragraphs(xml,out) {
  let text = false, deleted = 0, inCell = 0, separator = '', hidden = false, skipSlide = false;
  parse(xml,{
    open(tag,a) {
      if (tag === 'sld' && ['0','false'].includes(a.show)) skipSlide = true;
      if (skipSlide) return;
      if (tag === 'vanish' && !['0','false','off'].includes(a['w:val'])) hidden = true;
      if (tag === 'del') deleted++;
      if (deleted || hidden) return;
      if (tag === 'tc') inCell++;
      if (tag === 't') text = true;
      if (tag === 'tab') out.add('\t');
      if (tag === 'br' || tag === 'cr') out.add('\n');
    },
    text(value) {
      if (!text || deleted || hidden || out.truncated) return;
      out.add(separator + value);
      separator = '';
    },
    close(tag) {
      if (skipSlide) return;
      if (tag === 'del') deleted--;
      if (tag === 'r') hidden = false;
      if (deleted || hidden) return;
      if (tag === 't') text = false;
      if (tag === 'p') separator = inCell ? ' ' : '\n';
      if (tag === 'tc') { inCell--; separator = '\t'; }
      if (tag === 'tr') separator = '\n';
    }
  });
}

// Preserve source coordinates and data types. Cached formula values are used
// as supplied by the workbook. Formulas are never evaluated by the agent.
function worksheet(xml,out,shared,styles,mac,shown) {
  const {annotate}=require('./workbook-values.cjs');
  const hiddenCols = new Uint8Array(16385);
  let cell, field, hidden = false, first = true, column = 0;
  parse(xml,{
    open(tag,a) {
      if (tag === 'col' && (a.hidden === '1' || a.hidden === 'true')) {
        if (+a.min >= 1 && +a.max <= 16384) hiddenCols.fill(1,+a.min,+a.max+1);
      }
      if (tag === 'row') { hidden = a.hidden === '1' || a.hidden === 'true'; first = true; column = 0; }
      if (hidden || out.truncated) return;
      if (tag === 'c') {
        const letters = /^([A-Z]{1,3})\d+$/.exec(a.r)?.[1];
        column = letters ? 0 : column+1;
        if (letters) for (const ch of letters) column = column*26 + ch.charCodeAt(0) - 64;
        if (!hiddenCols[column]) cell = {ref:a.r||'',type:a.t,style:styles[Number(a.s||0)],v:'',t:'',f:''};
      }
      if (cell && ['v','t','f'].includes(tag)) field = tag;
    },
    text(value) { if (cell && field) cell[field] += value; },
    close(tag) {
      if (tag === field) field = '';
      if (tag !== 'c' || !cell) return;
      const {ref,type,style,t,v,f} = cell;
      cell = null;
      let value = v;
      if (type === 's' && v) value = shared[Number(v)] ?? '';
      if (type === 'inlineStr') value = t;
      if (type === 'b' && v) value = v === '1' ? 'TRUE' : 'FALSE';
      if (!value && f) value = '[未计算公式] =' + f;
      if (!value) return;
      const sep = first ? (out.text ? '\n':'') : '\t';
      const prefix=sep+(ref?ref+'=':'');
      out.add(prefix+value);
      if(shown&&!shown.truncated)shown.add(prefix+(!type||type==='n'?annotate(value,style,mac):value));
      first = false;
    }
  });
}

async function extract({file,format,limit,bytes,imageOCR}) {
  const data = bytes ? Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength) : await readSelected(file);
  const size = data.length;
  const out = new Output(limit);
  let encoding;
  if (imageOCR) await scanImage(data,out,invalid);
  else if (format === 'pdf') await pdf(data,out);
  else if (OFFICE.includes(format)) await office(data,format,out);
  else encoding=plain(data,format,out);
  if (!out.text.trim()) invalid('附件中未提取到可读文字，请检查材料内容。');
  return {name:path.basename(file), format, size, text:out.text, truncated:out.truncated,...encoding,
    ...(out.ocrPages?{ocr:true,ocrPages:out.ocrPages}:{})};
}

// Parse one file at a time in a bounded worker, separate from Electron's main
// event loop. Neither parser exceptions nor absolute paths go to the renderer.
if (parentPort && workerData?.kind === 'foreshadow-material') {
  extract(workerData).then(
    result => parentPort.postMessage({result}),
    error => {
      let message = '无法读取附件，请确认文件未损坏、未加密，且格式与扩展名相符。';
      if (error instanceof MaterialError) message = error.message;
      if (error?.name === 'PasswordException') message = '请先解密 PDF 再添加。';
      parentPort.postMessage({message});
    }
  );
}

let queue = Promise.resolve();
async function extractMaterial(file, {maxChars=DEFAULT_CHARS,ocr=false} = {}) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.includes('\0') ||
      /^[/\\]{2}/.test(file) || /:/.test(file.slice(path.parse(file).root.length)))
    invalid('请选择可用的本地附件。');
  return enqueue(file,maxChars,undefined,ocr);
}

// A browser File has no trusted filesystem path. Transfer just the selected
// bytes, never a Buffer's potentially larger allocation or unrelated contents.
async function extractMaterialBytes(name, bytes, {maxChars=DEFAULT_CHARS,ocr=false} = {}) {
  if (typeof name !== 'string' || !name || name.length>255 || /[\\/\x00-\x1F:]/.test(name))
    invalid('请选择有效的附件名称。');
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) invalid('附件为空。');
  if (bytes.byteLength > MAX_BYTES) invalid('单个附件不能超过 16 MiB。');
  return enqueue(name,maxChars,new Uint8Array(bytes),ocr);
}

function enqueue(file,maxChars,bytes,ocr) {
  if (/(?:^|[/\\])(?:\.env|\.git|\.aws|\.ssh|\.npmrc|\.gnupg|id_rsa|id_ed25519)(?:\.|[/\\]|$)/i.test(file))
    invalid('请选择可用的本地附件。');
  const format = path.extname(file).slice(1).toLowerCase();
  const imageOCR=ocr===true && ['png','jpg','jpeg','webp'].includes(format);
  if (!EXTENSIONS.includes(format)&&!imageOCR) invalid('暂不支持此文件格式，请转为 PDF 或 UTF-8 文本。');
  if (!Number.isInteger(maxChars) || maxChars < 1) invalid('请检查附件字符限制。');
  const run = queue.then(() => new Promise((resolve,reject) => {
    const worker = new Worker(__filename,{
      workerData:{kind:'foreshadow-material',file,format,bytes,imageOCR,limit:Math.min(maxChars,MAX_CHARS)},
      transferList:bytes ? [bytes.buffer] : [],
      resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:24}
    });
    const timer = setTimeout(() => finish('解析附件超时，请拆分后重试。'),format==='pdf'?60000:imageOCR?25000:15000);
    let finished = false;
    function finish(message,result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate().catch(()=>{});
      if (result) resolve(result);
      else reject(new MaterialError(message));
    }
    worker.once('message',({message,result}) => finish(message,result));
    worker.once('error',() => finish('附件解析失败，请尝试导出较小的文件。'));
    worker.once('exit',() => finish('附件解析意外中断。'));
  }));
  queue = run.then(()=>{},()=>{});
  return run;
}

module.exports = { extractMaterial, extractMaterialBytes, EXTENSIONS, MAX_BYTES, MAX_CHARS };
