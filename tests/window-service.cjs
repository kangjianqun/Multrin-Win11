const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/main/window-drivers/service-client.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},
}).outputText,{exports:exportsObject,Buffer,setTimeout,clearTimeout,require(name){
  if(name==='../../shared/window/protocol') return {WINDOW_PROTOCOL_VERSION:1};
  if(name==='../../shared/window/service-protocol') return {};
  return require(name);
}});
function fixture(timeout=1000){
  const child=new EventEmitter(), sent=[];let killed=0;
  child.stdout=new EventEmitter();child.stderr=new EventEmitter();
  child.stdin=new EventEmitter();child.stdin.write=(line,done)=>{sent.push(JSON.parse(line));done();};child.kill=()=>{killed++;};
  const client=new exportsObject.WindowServiceClient(child,timeout);
  return {child,client,sent,killed:()=>killed,reply(index,result,extra={}){
    const {session,seq,version}=sent[index];
    child.stdout.emit('data',Buffer.from(JSON.stringify({session,seq,version,result,...extra})+'\n'));
  }};
}
(async()=>{
  let f=fixture();const first=f.client.request({type:'hello'}), second=f.client.request({type:'hello'});
  f.reply(1,{ok:2});f.reply(0,{ok:1});assert.equal((await first).ok,1);assert.equal((await second).ok,2);
  assert.equal(f.sent[0].session,f.sent[1].session);assert(f.sent[1].seq>f.sent[0].seq);
  f.reply(0,{ok:'duplicate'});f.client.close();assert.equal(f.killed(),1);
  console.log('PASS isolated service matches reordered and duplicate replies by session and sequence');
  f=fixture();let event;f.client.on('window-event',value=>{event=value;});
  const pending=f.client.request({type:'hello'});
  const frame=JSON.stringify({version:1,session:f.sent[0].session,seq:f.sent[0].seq,result:{title:'窗口测试'}})+'\n';
  const bytes=Buffer.from(frame), split=bytes.indexOf(Buffer.from('窗'))+1;
  f.child.stdout.emit('data',bytes.subarray(0,split));f.child.stdout.emit('data',bytes.subarray(split));
  assert.equal((await pending).title,'窗口测试');
  f.child.stdout.emit('data',Buffer.from('{"version":1,"event":3,"handle":"123","pid":456}\n'));
  assert.equal(event.handle,'123');f.client.close();
  console.log('PASS service transport handles split Unicode frames and independent native events');
  f=fixture();const invalid=f.client.request({type:'hello'});f.reply(0,{},{session:'other'});
  await assert.rejects(invalid,/会话/);assert.equal(f.killed(),1);
  f=fixture(5);await assert.rejects(f.client.request({type:'hello'}),/超时/);assert.equal(f.killed(),1);
  await assert.rejects(f.client.request({type:'hello'}),/已关闭/);
  console.log('PASS mismatched sessions and timeouts terminate only the helper and reject outstanding work');
  f=fixture();const queued=Array.from({length:32},()=>f.client.request({type:'hello'}).catch(error=>error));
  await assert.rejects(f.client.request({type:'hello'}),/过多/);
  f.child.stdout.emit('data',Buffer.alloc(262145,65));await Promise.all(queued);assert.equal(f.killed(),1);
  console.log('PASS service queues and response buffers are bounded under stalls or malformed output');
})().catch(error=>{console.error(error);process.exitCode=1;});
