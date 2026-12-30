const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const ts=require(process.env.MULTRIN_TYPESCRIPT||'typescript');
const files=new Map(),children=[];let fail='',writes=0;
const io={mkdirSync(){},appendFileSync(){},readdirSync:()=>[],unlinkSync:file=>files.delete(file),
  existsSync:file=>file==='/helper.cjs'||file==='/native.cjs'||files.has(file),
  writeFileSync(file,value){writes++;if(fail==='write')throw Error('write failed');files.set(file,value);},
  renameSync(from,to){if(fail==='rename')throw Error('rename failed');files.set(to,files.get(from));files.delete(from);},
};
const exported={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/main/window-recovery.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,{exports:exported,process:{pid:123,execPath:process.execPath,env:{}},setTimeout,require(name){
  if(name==='fs')return io;if(name==='path')return path;
  if(name==='child_process')return {spawn(){const child=new EventEmitter();child.unref=()=>{};child.kills=0;child.kill=()=>{child.kills++;};children.push(child);return child;}};
  throw Error(name);
}});
const journal=new exported.WindowRecovery('/journal','/helper.cjs','/native.cjs','parent');
const entry={id:4,processId:100,stamp:'created',owner:0,host:99,shellStyle:0x40000,bounds:{x:1,y:2,width:300,height:200}};
const snapshot=()=>JSON.parse(files.get(journal.manifest));
journal.track(entry);entry.bounds.x=999;
assert.equal(journal.windows.get(4).bounds.x,1);assert.equal(snapshot().windows[0].bounds.x,1);
fail='write';assert.throws(()=>journal.track({...entry,id:8}),/write failed/);
assert.equal(journal.windows.size,1);assert.equal(snapshot().windows.length,1);assert.equal(children.length,1);
console.log('PASS recovery registration commits memory only after the manifest is persisted');
fail='rename';assert.throws(()=>journal.track({...entry,shellStyle:0x80}),/rename failed/);
assert.equal(journal.windows.get(4).shellStyle,0x40000);assert.equal(snapshot().windows[0].shellStyle,0x40000);
console.log('PASS a failed manifest replacement preserves the previous recovery identity and state');
fail='';journal.track({...entry,id:12,root:4,auxiliary:true});
fail='rename';assert.throws(()=>journal.forget(4),/rename failed/);
assert.equal(journal.windows.size,2);assert.equal(snapshot().windows.length,2);assert.equal(children[0].kills,0);
fail='';journal.forget(4);assert.equal(journal.windows.size,0);assert.equal(snapshot().windows.length,0);assert.equal(children[0].kills,1);
const before=writes;journal.forget(4);assert.equal(writes,before);
console.log('PASS failed removal retains the root, dialog records and watchdog until a successful retry');
for(const id of [0,-1,NaN,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>journal.track({...entry,id}),/recovery/);
assert.equal(journal.windows.size,0);
console.log('PASS invalid window handles are rejected before changing recovery state');
