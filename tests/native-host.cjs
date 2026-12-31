const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const ts=require('typescript');
const exported={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/main/native-host.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,{exports:exported,require,Buffer,setTimeout,clearTimeout,console});
const state={bounds:{x:1,y:2,width:900,height:700},contentBounds:{x:9,y:10,width:884,height:684},
  dpi:96,visible:true,minimized:false,maximized:false,focused:true};
function fixture(timeout=500) {
  const child=new EventEmitter(),frames=[];
  child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();
  child.kills=0;child.ends=0;child.kill=()=>child.kills++;child.unref=()=>{};
  child.stdin.end=()=>child.ends++;child.stdin.write=(data,callback)=>{frames.push(JSON.parse(data));callback?.();};
  const client=new exported.NativeHost(child,{executable:'/host.exe',parent:{id:'1',process_id:100,stamp:'parent'},token:7,
    bounds:state.bounds,title:'Multrin',icon:'',recovery:{executable:'/electron',script:'/recover.cjs',module:'/module.cjs',manifest:'/manifest.json'}},timeout,()=>{child.recoveries=(child.recoveries||0)+1;});
  const reply=(frame,result,error)=>child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:frame.session,seq:frame.seq,result,error})+'\n'));
  reply(frames[0],{identity:{id:'8',process_id:200,stamp:'native'},state});
  return{client,child,frames,reply};
}
(async()=>{
  let f=fixture();await f.client.ready;assert.equal(f.client.id,8);
  const a=f.client.request({type:'state'}),b=f.client.request({type:'state'});
  f.reply(f.frames[2],{order:2});f.reply(f.frames[1],{order:1});
  assert.equal((await a).order,1);assert.equal((await b).order,2);
  f.client.end();assert.equal(f.child.kills,0);assert.equal(f.child.ends,1);
  console.log('PASS native host replies are matched by sequence and normal UI shutdown uses EOF instead of terminating the parent of software windows');
  f=fixture();await f.client.ready;
  const pending=f.client.request({type:'state'});
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:'wrong',seq:2,result:state})+'\n'));
  await assert.rejects(pending,/会话/);assert.equal(f.child.kills,0);assert.equal(f.child.ends,1);
  console.log('PASS invalid native host sessions reject pending requests without killing the live native window process');
  f=fixture(20);await f.client.ready;
  await assert.rejects(f.client.request({type:'state'}),/超时/);
  assert.equal(f.child.kills,0);assert.equal(f.child.ends,1);
  assert.equal(f.child.recoveries,1);
  console.log('PASS native host request timeouts seal communication and preserve the independent recovery process');
  f=fixture();await f.client.ready;
  let observed;
  f.client.on('state',value=>{observed=value;});
  const data=Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'state',state:{...state,focused:false}})+'\n');
  f.child.stdout.emit('data',data.subarray(0,11));f.child.stdout.emit('data',data.subarray(11));
  assert.equal(observed.focused,false);
  f.client.end();
  for(const id of ['0','-1','1.5','9007199254740993','nan'])assert.throws(()=>exported.nativeHandle(id));
  console.log('PASS native host state events handle fragmented frames and reject unsafe HWND values');
  f=fixture();await f.client.ready;let focused;
  f.client.on('focus-requested',surface=>{focused=surface;});
  let diagnostic;
  f.client.on('diagnostic',message=>{diagnostic=message;});
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'diagnostic',message:'embedded activation active=true'})+'\n'));
  assert.equal(diagnostic,'embedded activation active=true');
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'focus-requested',surface:'44',token:123})+'\n'));
  assert.equal(focused.id,44);assert.equal(focused.token,123);
  let cursor;
  f.client.on('cursor-refresh-requested',surface=>{cursor=surface;});
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'cursor-refresh-requested',surface:'44',token:123,request:7})+'\n'));
  assert.equal(cursor.id,44);assert.equal(cursor.token,123);assert.equal(cursor.request,7);
  const acknowledged=f.client.completeCursor(cursor,false),frame=f.frames.at(-1);
  assert.equal(frame.type,'cursor-refreshed');assert.equal(frame.request,7);assert.equal(frame.accepted,false);
  f.reply(frame,true);await acknowledged;
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'focus-requested',surface:'44',token:0})+'\n'));
  assert.equal(f.child.ends,1);assert.equal(f.child.kills,0);
  console.log('PASS native focus events preserve surface identity and reject invalid session tokens without ending software');
  f=fixture();await f.client.ready;
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'cursor-refresh-requested',surface:'44',token:0})+'\n'));
  assert.equal(f.child.ends,1);assert.equal(f.child.kills,0);
  console.log('PASS cursor refresh events reject stale or invalid surface identity without terminating hosted software');
  f=fixture();await f.client.ready;
  f.child.stdout.emit('data',Buffer.from(JSON.stringify({version:1,session:f.frames[0].session,event:'cursor-refresh-requested',surface:'44',token:123})+'\n'));
  assert.equal(f.child.ends,1);assert.equal(f.child.kills,0);
  console.log('PASS cursor refresh acknowledgements retain request identity and missing request IDs are rejected');
})().catch(error=>{console.error(error);process.exitCode=1;});
