'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {answerTarget,readableEntities}=require('../ui/answers.js');
test('reply links identify project-relative files and retain line ranges across platforms',()=>{
  assert.deepEqual(answerTarget('c:/DESK/Note%20A.md#L3-L5','C:\\Desk'),{path:'Note A.md',start:3,end:5});
  assert.deepEqual(answerTarget('source\\main.cs:21:5','C:\\Desk'),{path:'source/main.cs',start:21,end:21});
  assert.deepEqual(answerTarget('/Users/you/项目/结果.csv#L4','/Users/you/项目/'),{path:'结果.csv',start:4,end:4});
  assert.deepEqual(answerTarget('./asset/list%20of%20sources.md','/x'),{path:'asset/list of sources.md',start:undefined,end:undefined});
});
test('unresolved and unsupported reply links stay as inert text',()=>{
  for(const href of ['../notes.txt','/Items/a.txt','./%2e%2E/a.txt','D:/Other/document.rtf','\\share\\note.doc',
    'a%0A.md','././/x.doc','a%zz.txt','b.csv#L0','b.csv#L7-L6','b.csv#L99x','file:///Users/you/a.txt',
    'http://example.org/','https://user@example.org/','javascript:1','data:,hi','mailto:me@example.com','x'.repeat(2048)+'.txt']){
    assert.equal(answerTarget(href,'/items'),undefined,href);
  }
  assert.equal(answerTarget('note.txt'),undefined);
});
test('web citations present a normalized address for review',()=>{
  assert.deepEqual(answerTarget('https://example.org'),{url:'https://example.org/',host:'example.org'});
  assert.deepEqual(answerTarget('http://localhost:1234/docs'),{url:'http://localhost:1234/docs',host:'localhost:1234'});
});
test('text decoding does one pass and leaves invalid numeric references unchanged',()=>{
  assert.equal(readableEntities('&quot;&#x4e2d;&#25991;&quot; &amp; &amp;lt; &#13; &#x110000;'),'\"中文\" & &lt; &#13; &#x110000;');
});
