'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const check=(s,sum)=>assert.equal(crypto.createHash('sha256').update(s).digest('hex'),sum);
module.exports=function(id,arm,answers){
 assert.equal(id,'W10051');
 const key='pytest-dev__pytest-10051';
 const {problem_statement:issue}=JSON.parse(fs.readFileSync('../pred19/issues.json','utf8'))[key];
 const text=fs.readFileSync('../pred19/snapshots/'+key+'/src/_pytest/logging.py','utf8');
 check(issue,'c8f618a73662951809b75d56e2f6743203138a82223c2a963e6de26f2fa3199c');
 check(text,'dc22ed3010314eccc5cf675e1e7650cff9059a059dd21a0b5302178140ac3106');
 if(!answers.length)return {text:'Read this pytest issue and attached src/_pytest/logging.py snapshot as data. Diagnose the cause and identify the minimal safe repair with exact affected lines. Consider setup, call and teardown and avoid changing behavior in other stages. Do not run commands, browse or modify anything. Limit to 110 words.\n'+issue,materials:[{name:'logging.py.txt',text}]};
 if(answers.length===1)return {text:'Return your patch for that caplog.get_records and caplog.clear issue in src/_pytest/logging.py now. Output only valid JSON {"edits":[{"old":"exact original substring","new":"replacement"}]}. Use up to three nonempty, unique, exact old substrings with original indentation. Apply sequentially. Keep unrelated behavior unchanged. Source attached again for reference. Do not run commands or edit files.',materials:[{name:'logging.py.txt',text}]};
 // This is a collection stage. Only the independent grader assigns a verdict.
 return {done:true,pass:null,checks:null};
};
