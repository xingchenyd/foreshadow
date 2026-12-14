'use strict';
const { zipSync, strToU8 } = require('fflate');
const { xml } = require('./markdown.cjs');
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
const part = 'application/vnd.openxmlformats-officedocument.';
const declare = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function relations(entries) {
  return '<Relationships xmlns="' + pkg + '">' +
    entries.map(([type, target], i) => '<Relationship Id="rId' + (i + 1) + '" Type="' +
      (type === 'metadata/core-properties' ? pkg : office) + '/' + type + '" Target="' + target + '"/>').join('') +
    '</Relationships>';
}

function archive(title, root, content, files) {
  const overrides = Object.entries(content).map(([name, type]) =>
    '<Override PartName="/' + name + '" ContentType="' + part + type + '+xml"/>').join('');
  const parts = {
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      overrides + '</Types>',
    '_rels/.rels':relations([['officeDocument',root],['metadata/core-properties','docProps/core.xml']]),
    'docProps/core.xml':'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + xml(title) + '</dc:title></cp:coreProperties>',
    ...files
  };
  const input = {};
  let size = 0;
  for (const [name, value] of Object.entries(parts)) {
    input[name] = strToU8(declare + value);
    size += input[name].length;
    if (size > 24000000) throw new Error('导出文件过大，请分段导出。');
  }
  return Buffer.from(zipSync(input, { level:5 }));
}
module.exports = { archive, relations, office };
