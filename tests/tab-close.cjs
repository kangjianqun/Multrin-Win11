const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ts = require(process.env.MULTRIN_TYPESCRIPT || 'typescript');
const timers = [], messages = [], revoked = [], frames = [];
const store = { tabsStore: {
  tabs: [], containerWidth: 500, selectedTabId: null,
  resetRearrangeTabsTimer() {}, updateTabsBounds() {}, setTabsLefts() {}, animateProperty() {},
  removeTab(tab) { this.tabs = this.tabs.filter(item => item !== tab); },
} };
const modules = {
  mobx: { observable() {}, makeObservable() {}, computed() {} }, react: { createRef: () => ({ current: null }) },
  '~/renderer/desktop': { ipcRenderer: { send: (...args) => messages.push(args) } },
  '~/renderer/views/app/store': { default: store },
  '~/renderer/views/app/constants': { TABS_PADDING: 8, TAB_ANIMATION_DURATION: 0.2 },
  '../utils': {}, '~/renderer/constants': { colors: { teal: { 500: '#008080' } } },
};
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/renderer/views/app/models/tab.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true },
}).outputText, { exports: exportsObject, require: name => {
  assert(name in modules, name); return modules[name];
}, requestAnimationFrame: fn => frames.push(fn), setTimeout: fn => { timers.push(fn); return fn; },
  URL: { createObjectURL: () => 'blob:icon', revokeObjectURL: value => revoked.push(value) }, Blob: class {} });
const a = new exportsObject.Tab(1, 'A'), b = new exportsObject.Tab(2, 'B'), c = new exportsObject.Tab(3, 'C');
store.tabsStore.tabs = [a, b, c]; messages.length = 0;
a.select(false);
assert.equal(store.tabsStore.selectedTabId, 1);
assert.equal(messages.length, 0, 'host highlight synchronization must not echo activation');
a.select();
assert.equal(messages.filter(item => item[0] === 'select-window').length, 1);
c.select(false); messages.length = 0;
console.log('PASS native activation updates highlight without sending an activation request back');
b.isHidden = true;
assert.equal(a.nextTab, c); assert.equal(c.previousTab, a);
b.select();
assert.equal(messages.length, 0, 'hidden tab cannot send activation requests');
b.isHidden = false;
console.log('PASS navigation and selection skip individually hidden tabs');
b.close(false);
assert.equal(messages.filter(x => x[0] === 'detach-window').length, 0);
assert.equal(a.nextTab, c); assert.equal(c.previousTab, a);
console.log('PASS host removal is one-way and navigation skips closing tabs');
a.favicon = 'blob:icon'; a.close(); a.close();
assert.equal(messages.filter(x => x[0] === 'detach-window').length, 1);
assert.equal(timers.length, 2);
for (const fn of timers) fn();
assert.deepEqual(revoked, ['blob:icon']); assert.deepEqual(store.tabsStore.tabs, [c]);
console.log('PASS repeated close is idempotent and icon object URLs are released');
c.inputVisible = true;
assert.doesNotThrow(() => frames.shift()());
let focusedInput = 0;
c.inputRef.current = { focus() { focusedInput++; }, select() {} };
c.inputVisible = true; c.isHidden = true; frames.shift()();
assert.equal(focusedInput, 0);
c.isHidden = false; c.inputVisible = true; frames.shift()();
assert.equal(focusedInput, 1); assert.equal(c.inputRef.current.value, 'C');
console.log('PASS deferred title editing tolerates missing inputs and skips tabs hidden before focus');
const selectedBeforeRestore = store.tabsStore.selectedTabId;
messages.length = 0;
new exportsObject.Tab(99, 'Restored', undefined, false);
assert.equal(store.tabsStore.selectedTabId, selectedBeforeRestore);
assert.equal(messages.length, 0);
console.log('PASS recreating a failed-close tab does not activate it or override the current selection');
// Native child hosting is the only attachment path.
(async()=>{
  const hooks=new (require('events').EventEmitter)(),nativeExports={},driverExports={};
  const instances=new Map(),surfaces=new Set(),trace=[],tracked=[],forgotten=[];
  let visibilityResponds=true,collectGate=null,rows=[],failCapture=false;
  class NativeWindow {
    constructor(id){this.id=id;this.processId=100+id;this.visible=true;this.owner=0;this.shell=0x40000;instances.set(id,this);}
    getBounds(){return{x:20,y:30,width:400,height:300};}getMonitor(){return{getScaleFactor:()=>1};}
    getTitle(){return'probe';}isWindow(){return true;}isVisible(){return this.visible;}
    setOwner(){throw Error('independent-window fallback must not be used');}
    setOpacity(){throw Error('transparent parking must not be used');}
  }
  const addon={getWindowShellStyle:id=>instances.get(id).shell,getProcessStamp:()=> 'stamp',
    getWindowOwner:id=>instances.get(id).owner,getWindowBounds:id=>instances.get(id).getBounds(),showHostedWindowAsync(){},
    captureChildWindow(){throw Error('capture must run in the independent executor');},
    isWindow:id=>instances.has(id)||surfaces.has(id),initWindow:id=>({processId:surfaces.has(id)?2000:instances.get(id).processId}),
  };
  const host={id:123,identity:{process_id:2000,stamp:'host'},async createSurface(entry,token,toolbar,sizing){
    assert(sizing);const surface=9000+entry.id;surfaces.add(surface);return surface;
  },async destroySurface(entry){trace.push({type:'destroy',entry});surfaces.delete(entry.embedding.surface);}};
  const transport={async run(command){
    trace.push(command);const target=instances.get(command.entry.id);
    if(command.type==='capture-child') {
      if(failCapture)throw Error('preflight rejected');
      return{style:0x16cf0000,exStyle:target.shell,sizing:{fixed:false,width:384,height:261,minWidth:100,minHeight:100,maxWidth:0,maxHeight:0}};
    }
    if(command.type==='attach-child'){target.owner=command.entry.embedding.surface;target.visible=false;return true;}
    if(command.type==='collect'){if(collectGate)await collectGate;return rows;}
    if(command.type==='release'){target.owner=command.entry.owner;target.shell=command.entry.shellStyle;target.visible=true;return true;}
    if(command.type==='activate'||command.type==='layout-child')return true;
    if(command.type==='visibility'){if(!visibilityResponds)throw Error('Window visibility timed out');target.visible=command.visible;return{visible:command.visible};}
    throw Error(command.type);
  }};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/main/window-drivers/native.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports:driverExports,require(name){
    if(name==='node-window-manager')return{Window:NativeWindow,addon};if(name==='crypto')return require('crypto');
    if(name==='~/renderer/views/app/constants/design')return{TOOLBAR_HEIGHT:34};throw Error(name);
  }});
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/main/process-window.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports:nativeExports,console,process:{platform:'win32'},require(name){
    if(name==='./window-drivers/native')return driverExports;
    if(name==='~/renderer/views/app/constants/design')return{TOOLBAR_HEIGHT:34};
    if(name==='.')return{iohook:hooks,windowExecutor:transport,windowRecovery:{
      track(entry){tracked.push(entry);},ensureReady:async()=>{},forget(id){forgotten.push(id);},log(){},
    }};throw Error(name);
  }});
  function create(id){const parent={getHandle:()=>123,ensureNativeHost:async()=>host,isMinimized:()=>false};
    const window=new nativeExports.ProcessWindow(id,parent);parent.selectedContainer={windows:[window]};return window;}
  const settle=()=>new Promise(setImmediate);
  let window=create(1);await window.detach(true);assert(instances.get(1).visible);assert.equal(instances.get(1).owner,0);
  assert.equal(trace.length,0);console.log('PASS cancelling an unhosted candidate leaves its geometry, visibility and owner untouched');
  await window.attachToHost();assert(window.isEmbedded);assert.equal(instances.get(1).owner,9001);
  assert.deepEqual(trace.slice(0,2).map(item=>item.type),['capture-child','attach-child']);
  assert(tracked.some(entry=>entry.id===1&&entry.embedding.sizing));
  console.log('PASS every attachment uses a DPI-matched native child surface and captures sizing off the GUI thread');
  window.show();await settle();assert(instances.get(1).visible);
  window.parkForSwitch();await settle();assert(!instances.get(1).visible);
  window.show();await settle();assert(instances.get(1).visible);
  console.log('PASS normal switching uses real child visibility and never transparent parking or owner rewriting');
  const released=window.detach(false);let finished=false;released.then(()=>{finished=true;});await settle();assert(!finished);
  hooks.emit('mouseup');await released;assert(instances.get(1).visible);assert.equal(instances.get(1).owner,0);
  const sequence=trace.filter(item=>item.entry.id===1).map(item=>item.type);
  assert(sequence.indexOf('release')<sequence.indexOf('destroy'));assert(forgotten.includes(1));
  console.log('PASS drag-out release waits for mouseup and detaches software before destroying its native surface');
  failCapture=true;window=create(2);await assert.rejects(window.attachToHost(),/preflight/);await window.detach(true);
  assert.equal(instances.get(2).owner,0);assert(instances.get(2).visible);assert(!surfaces.has(9002));
  failCapture=false;console.log('PASS failed native preflight preserves the original software and never falls back to independent hosting');
  window=create(3);await window.attachToHost();await window.setBossVisibility(false,true);assert(!instances.get(3).visible);
  await window.setBossVisibility(true);assert(instances.get(3).visible);
  visibilityResponds=false;await assert.rejects(window.setBossVisibility(false),/timed out/);visibilityResponds=true;
  console.log('PASS boss visibility is asynchronous, preserves native ownership and reports execution timeouts');
  const racing=create(4);await racing.attachToHost();let finish;
  collectGate=new Promise(resolve=>{finish=resolve;});const hiding=racing.setBossVisibility(false,true);await settle();
  const releasing=racing.releaseForExit(),late=racing.setBossVisibility(false,true);finish();await Promise.all([hiding,releasing,late]);collectGate=null;
  const raced=trace.filter(item=>item.entry.id===4).map(item=>item.type),lastRelease=raced.indexOf('release');
  assert(!raced.slice(lastRelease+1).includes('visibility'));assert(instances.get(4).visible);
  console.log('PASS serialized child transactions prevent a late hide after native release');
  rows=[{id:80,processId:180,stamp:'dialog',restoreVisible:true,auxiliary:true}];
  await window.setBossVisibility(false,true);const request=trace.filter(item=>item.type==='visibility'&&item.entry.id===3).pop();
  assert.equal(request.family[0].id,80);await window.setBossVisibility(true);await window.releaseForExit();
  console.log('PASS repeated hiding refreshes newly created software dialogs before restoring or releasing');
})().catch(error=>{console.error(error);process.exitCode=1;});
