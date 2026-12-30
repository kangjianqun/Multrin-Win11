const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'multrin-host-recovery-'));
const file=id=>path.join(directory,`${id}.json`);
const read=id=>JSON.parse(fs.readFileSync(file(id),'utf8'));
const entries=[
  {id:4,processId:100,stamp:'p100',host:99,owner:0,shellStyle:0,bounds:{x:1,y:2,width:400,height:300},
    embedding:{surface:44,token:7,style:0x16cf0000,exStyle:0,isolated:true,hostProcessId:900,hostStamp:'p900'}},
  {id:20,processId:200,stamp:'p200',host:199,owner:0,shellStyle:0,bounds:{x:1,y:2,width:400,height:300}},
];
for(const [id,pid,owner,visible] of [[4,100,44,false],[8,100,99,true],[12,100,8,false],[16,777,99,true],[20,200,199,false],[99,900,0,true]])
  fs.writeFileSync(file(id),JSON.stringify({id,pid,owner,visible,token:id===4?7:0}));
const modulePath=path.join(directory,'adapter.cjs');
fs.writeFileSync(modulePath,`
const fs=require('node:fs'),path=require('node:path');
const file=id=>path.join(__dirname,id+'.json');const read=id=>JSON.parse(fs.readFileSync(file(id),'utf8'));
const set=(id,value)=>fs.writeFileSync(file(id),JSON.stringify({...read(id),...value}));
exports.addon={isWindow:id=>fs.existsSync(file(id)),initWindow:id=>({processId:read(id).pid}),getProcessStamp:pid=>'p'+pid,
 getWindowOwner:id=>read(id).owner,setWindowOwner(id,owner){set(id,{owner});},
 getWindows:()=>[4,8,12,16,20,99],getWindowBounds:()=>({x:1,y:2,width:400,height:300}),getWindowShellStyle:()=>0,
 isWindowVisible:id=>read(id).visible,showHostedWindowAsync(id,visible){set(id,{visible});return true;},
 sealChildSurface:()=>0,getChildWindowToken:id=>read(id).token,
 restoreChildWindow(entry){set(entry.id,{owner:0,visible:true,token:0});return true;},
 inspectChildWindow:id=>({style:0x16cf0000,parent:read(id).owner}),
 setWindowOpacity(){throw Error('Owned popup opacity must remain untouched');},
 toggleWindowTransparency(){throw Error('Owned popup transparency must remain untouched');},
};
`);
const manifest=path.join(directory,'session.json');fs.writeFileSync(manifest,JSON.stringify({windows:entries}));
function run(){return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[path.resolve('scripts/window-recovery.cjs'),'--recover-native-host',manifest,'99',modulePath,'777'],{stdio:['ignore','ignore','pipe']});
  let error='';child.stderr.on('data',data=>{error+=data;});child.once('error',reject);
  child.once('exit',code=>code===0?resolve():reject(Error(error||'Recovery failed: '+code)));
});}
(async()=>{
  await Promise.all([run(),run()]);
  assert.equal(read(4).owner,0);assert.equal(read(4).token,0);assert.equal(read(4).visible,true);
  assert.equal(read(8).owner,0);assert.equal(read(8).visible,true);
  assert.equal(read(12).owner,8);assert.equal(read(12).visible,false);
  console.log('PASS independent-host recovery releases owned dialogs without altering hidden visibility, opacity or transparency');
  assert.equal(read(16).owner,99);assert.equal(read(20).owner,199);assert.equal(read(20).visible,false);
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest,'utf8')).windows,entries);
  console.log('PASS native recovery scopes owner-chain discovery to its host and leaves UI windows, other hosts and the live journal untouched');
  assert(!fs.existsSync(manifest+'.host-99.lock'));assert(!fs.existsSync(manifest+'.host-99.snapshot'));
  console.log('PASS concurrent native-host recovery supervisors serialize through a process-identity lock and complete without duplicate ownership changes');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(directory,{recursive:true,force:true}));
