const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const { EventEmitter } = require('node:events');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
function load(file, modules = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, { exports, require(name) { assert(name in modules, name); return modules[name]; }, console, Uint8Array });
  return exports;
}
const protocol = load('src/shared/desktop.ts');
for (const value of [null, {}, { action:'unknown' }, {action:'select-tab',id:0}, {action:'hide-tab',id:1,nextId:NaN},
  {action:'set-attaching',value:'true'}, {action:'set-title',value:' '}, {action:'set-title',value:'a'.repeat(201)},
  {action:'set-child-embedding',value:1}, {action:'window',operation:'destroy'}, {action:'set-boss-key',value:'a'.repeat(129)}]) assert.equal(protocol.isDesktopCommand(value),false);
console.log('PASS desktop command boundary rejects unsupported operations and malformed values');
const ipc = new EventEmitter(), invocations = [];
ipc.invoke = async (...args) => { invocations.push(args); return {ok:true}; };
let api;
load('src/preload/index.ts', {electron:{ipcRenderer:ipc, contextBridge:{exposeInMainWorld(name,value){ assert.equal(name,'multrin'); api=value; }}}, '../shared/desktop':protocol});
(async () => {
  assert.deepEqual(Object.keys(api).sort(),['request','subscribe']);
  await api.request({action:'window',operation:'minimize'});
  assert.equal(invocations[0][0],protocol.DESKTOP_REQUEST);
  await assert.rejects(api.request({action:'arbitrary-ipc'}));
  assert.equal(invocations.length,1);
  console.log('PASS isolated preload exposes only validated requests and subscriptions');
  const received = [], dispose = api.subscribe(event=>received.push(event));
  const raw = {sender:'privileged-object'}, payload={channel:'next-tab',args:[]};
  ipc.emit(protocol.DESKTOP_EVENT,raw,payload); ipc.emit(protocol.DESKTOP_EVENT,raw,{channel:1,args:[]});
  assert.equal(received.length,1); assert.equal(received[0],payload); assert(!received.includes(raw));
  dispose(); assert.equal(ipc.listenerCount(protocol.DESKTOP_EVENT),0);
  console.log('PASS renderer events omit Electron objects and clean up native subscriptions');

  const calls=[], menus=[], nativeIpc=new EventEmitter(); let handler;
  nativeIpc.handle=(_channel,fn)=>{handler=fn;}; nativeIpc.removeHandler=()=>{handler=null;};
  const sender=id=>({id,isDestroyed:()=>false});
  const main=sender(1), menu=sender(2), settings=new EventEmitter();
  Object.assign(settings,{isLoaded:false,object:{dark:true,bossKey:'F8'}});
  const host={id:10,webContents:main,containers:[{id:50}],isDestroyed:()=>false,isAttachingEnabled:false,
    menu:{webContents:menu,isDestroyed:()=>false,toggle:()=>calls.push('toggle')},getTitle:()=>'Multrin',
    setTitle:title=>calls.push(['title',title]),close:()=>calls.push('close'),minimize:()=>calls.push('minimize'),
    beginMove:()=>{calls.push('move');return true;}};
  const {registerDesktopIpc}=load('src/main/desktop-ipc.ts',{
    electron:{ipcMain:nativeIpc,Menu:{buildFromTemplate:items=>({popup:()=>menus.push(items)})}},
    '../shared/desktop':protocol,'./renderer-events':{emitRendererEvent:(target,...args)=>calls.push([target,...args])},
  });
  const stop=registerDesktopIpc({hosts:()=>[host],settings,visibility:()=>({request:async()=>calls.push('hide')})});
  const request=(command,sender=main)=>handler({sender},command);
  await assert.rejects(request({action:'bootstrap'},sender(999)));
  await assert.rejects(handler({sender:main,senderFrame:{}},{action:'bootstrap'}));
  await assert.rejects(request({action:'set-attaching',value:'yes'}));
  console.log('PASS main IPC verifies the exact sender and independently validates payloads');
  const region={right:190,top:0,width:56,height:34};
  await assert.rejects(request({action:'set-drag-region',region},menu));
  await assert.rejects(request({action:'set-drag-region',region:{...region,width:-1}}));
  host.setDragRegion=value=>calls.push(['drag-region',value]);
  await request({action:'set-drag-region',region});assert.equal(calls.at(-1)[0],'drag-region');
  console.log('PASS native drag geometry is validated and accepted only from the owning main view');
  await assert.rejects(request({action:'move-window'},menu));
  await assert.rejects(request({action:'move-window'}));
  console.log('PASS obsolete asynchronous move commands are rejected; dragging uses native caption messages');
  let settled=false; const boot=request({action:'bootstrap'}).then(value=>{settled=true;return value;});
  await Promise.resolve(); assert.equal(settled,false);
  settings.isLoaded=true; settings.emit('load');
  const initial=await boot; assert.equal(initial.hostId,10); assert.equal(initial.settings.bossKey,'F8');
  assert.equal(initial.attachingEnabled,false);
  console.log('PASS asynchronous initialization waits for settings and returns the owning host');
  nativeIpc.on('select-window',(_event,id)=>calls.push(['select',id]));
  assert.equal((await request({action:'select-tab',id:999})).ok,false);
  host.cancelPendingTab=id=>id===51;
  assert.equal((await request({action:'detach-tab',id:51})).ok,true);
  assert.equal((await request({action:'detach-tab',id:52})).ok,false);
  await assert.rejects(request({action:'select-tab',id:50},menu));
  await request({action:'select-tab',id:50}); assert(calls.some(call=>call[0]==='select'&&call[1]===50));
  await assert.rejects(request({action:'begin-recording'}));
  nativeIpc.on('begin-boss-key-recording',event=>{event.returnValue={ok:true};});
  assert.equal((await request({action:'begin-recording'},menu)).ok,true);
  console.log('PASS tab ownership and recording roles are enforced across host and menu');
  await request({action:'tab-menu',id:50}); menus[0][0].click();
  assert.equal(calls.at(-1)[0],main); assert.equal(calls.at(-1)[1],'tab-menu-action');
  await request({action:'window',operation:'minimize'},menu); assert(calls.includes('minimize'));
  await request({action:'hide-to-tray'}); assert(calls.includes('hide'));
  await assert.rejects(request({action:'set-child-embedding',value:false},menu));
  stop(); assert.equal(handler,null);
  console.log('PASS native menus and window controls target their host and dispose the IPC handler');

  const {InputMonitor}=load('src/main/input-monitor.ts',{'node:events':{EventEmitter}});
  const inputNative=new EventEmitter(); let starts=0,stops=0;
  inputNative.start=()=>starts++;inputNative.stop=()=>stops++;
  const input=new InputMonitor(inputNative), drag=[],keys=[],releases=[];
  input.on('mousedrag',event=>drag.push(event));input.on('keyup',event=>keys.push(event));input.start();input.start();
  input.on('mouseup',event=>releases.push(event));
  inputNative.emit('mousemove',{x:-200,y:90});inputNative.emit('mousedown',{button:2});inputNative.emit('mousemove',{});
  assert.equal(drag.length,0);
  inputNative.emit('mousedown',{button:1});const position={x:-200,y:90};inputNative.emit('mousemove',position);
  assert.equal(drag.length,1);assert.equal(drag[0].x,-200);assert.equal(position.type,undefined);
  const release={button:1,type:5};inputNative.emit('mouseup',release);inputNative.emit('mousemove',{});assert.equal(drag.length,1);
  assert.equal(releases[0].type,'mouseup');assert.equal(releases[0].nativeType,5);assert.equal(release.type,5);
  const key={keycode:30};inputNative.emit('keyup',key);assert.equal(keys[0],key);
  input.stop();input.stop();assert.equal(starts,1);assert.equal(stops,1);assert.equal(inputNative.eventNames().length,0);
  input.start();inputNative.emit('mousemove',{});assert.equal(drag.length,1);input.stop();
  console.log('PASS input adapter synthesizes only left-button drags, preserves physical data and cleans up');
})().catch(error=>{console.error(error);process.exitCode=1;});
